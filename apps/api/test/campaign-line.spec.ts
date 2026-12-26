/**
 * The campaign's incoming line, a whole call against the real app and database.
 * Only the paid providers (recognition, model, speech) are stand-ins.
 */
import { createSpitchHausaTranscriber, deepgramUrl } from '../src/voice-local/stt';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { prisma, WITHIN_48_HOURS } from '@ace/database';
import { createTestApp } from './support/create-test-app';
import { createTenant, dropTenant, type TestTenant } from './support/tenant';
import { agentPromptFor, firstMessageFor, welcomeBackMessageFor } from '../src/agent-tools/agent-tool-catalog';
import { CAMPAIGN_LINE_WORDS, campaignLinePrompt } from '../src/campaign-line/campaign-line';
import { CallbackDispatcherService, autoDialMode, ringsItself } from '../src/telephony/callback-dispatcher.service';
import { outgoingCalls } from '../src/telephony/outgoing-calls';
import * as compliance from '../src/outreach/outreach-compliance';
import { FRAME_BYTES, FrameReader, KIND, encodeFrame, uuidToPayload } from '../src/voice-local/audiosocket';
import type { ChatMessage, LlmEvent } from '../src/voice-local/llm';
import { LocalVoiceService } from '../src/voice-local/local-voice.service';
import type { SttEvents } from '../src/voice-local/stt';
import type { SpeechEngine } from '../src/voice-local/tts';
import { campaignLineTools } from '../src/voice-local/voice-tools';

const SECRET = 'campaign-line-test-secret-0123456789';
const NAME = 'Test Campaign Organisation';
const GOVERNMENT = /plateau|filato|governor|gwamnati|ministry of|commissioner|full name|local government area/i;
const saved = { ...process.env };

let app: INestApplication;
let voice: LocalVoiceService;
let tenant: TestTenant;
let port = 0;
let storage = '';
let events: SttEvents | null = null;
let received = 0;
let said: string[] = [];
let modelCalls: ChatMessage[][] = [];
let toolsOffered: string[] = [];
let dbCallback = false;

const engine: SpeechEngine = {
  name: 'azure',
  synthesize: async (text: string) => {
    said.push(text);
    return Buffer.alloc(text.split(/\s+/).length * 40 * 16, 1);
  },
} as SpeechEngine;

function model(messages: ChatMessage[]): LlmEvent[] {
  modelCalls.push(messages.map((m) => ({ ...m })) as ChatMessage[]);
  const last = messages[messages.length - 1];
  const text = String(last.content ?? '');
  if (last.role === 'user' && /call me back/i.test(text)) {
    dbCallback = true;
    return [{ type: 'tool_calls', calls: [{ id: 'c1', type: 'function', function: { name: 'request-callback', arguments: '{"reason":"Wants to discuss food prices with the campaign"}' } }] }];
  }
  if (last.role === 'tool') return [{ type: 'text', delta: 'Your call back is booked. Is there anything else?' }];
  return [{ type: 'text', delta: 'I am sorry, food prices have been very hard on families. Would you like a call back?' }];
}

function phone(uuid: string) {
  const sock = net.connect(port, '127.0.0.1');
  const reader = new FrameReader();
  const state = { played: 0, closed: false };
  sock.on('data', (c) => {
    for (const f of reader.push(c)) if (f.kind === KIND.AUDIO) state.played++;
  });
  sock.on('close', () => (state.closed = true));
  sock.on('error', () => undefined);
  sock.on('connect', () => sock.write(encodeFrame(KIND.UUID, uuidToPayload(uuid))));
  const t = setInterval(() => !state.closed && sock.writable && sock.write(encodeFrame(KIND.AUDIO, Buffer.alloc(FRAME_BYTES))), 20);
  return { state, stop: () => (clearInterval(t), sock.destroy()) };
}

const until = async (what: string, cond: () => boolean | Promise<boolean>, ms = 12_000) => {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}. Said: ${JSON.stringify(said)}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};

/** The opening has reached its question. Clips already heard on an earlier call come from disk, so `said` cannot tell. */
const asked = () =>
  until('the opening to reach its question', () => {
    const s: any = [...(voice as any).live].at(-1);
    return !!events && !!s && s.playedFrames > 0 && s.openingQuestionFrame === -1;
  }, 20_000);
/** Everything the agent said on the call under way, from its transcript. */
const agentSaid = () => ([...(voice as any).live].at(-1)?.transcript ?? []).filter((t: any) => t.role === 'agent').map((t: any) => t.message).join(' ');

async function ring(from: string) {
  const res = await request(app.getHttpServer()).post('/api/voice-local/register').type('form').send({ secret: SECRET, from, to: '+2347000000001' });
  expect(res.text).toMatch(/^ok [0-9a-f-]{36}$/);
  const uuid = res.text.split(' ')[1];
  return { uuid, ...phone(uuid) };
}

beforeAll(async () => {
  storage = fs.mkdtempSync(path.join(os.tmpdir(), 'campaign-line-'));
  Object.assign(process.env, {
    STORAGE_DIR: storage,
    LOCAL_VOICE_PIPELINE: '1',
    LOCAL_VOICE_SECRET: SECRET,
    LOCAL_VOICE_REQUIRE_VOICE: '0',
    DEEPGRAM_API_KEY: 'not-used',
    OPENAI_API_KEY: 'sk-not-used',
    CAMPAIGN_LINE_NAME: NAME,
  });
  delete process.env.OUTREACH_CAMPAIGN_NAME;
  delete process.env.OUTREACH_AUTO_DIAL;
  app = await createTestApp();
  tenant = await createTenant(app, 'campaign-line');
  process.env.LOCAL_VOICE_ORGANIZATION_SLUG = (await prisma.organization.findUnique({ where: { id: tenant.orgId } }))!.slug;
  voice = app.get(LocalVoiceService);
  (voice as any).clipCheck = async (t: string) => ({ ok: true, heard: t, extras: [] });
  voice.stt = async (e) => {
    events = e;
    return { send: () => void received++, close: () => undefined };
  };
  voice.llm = async function* (messages: ChatMessage[], tools: any) {
    toolsOffered = tools.map((t: any) => t.function.name);
    for (const e of model(messages)) yield e;
  } as any;
  voice.warmLlm = async () => undefined;
  voice.assistantEngine = () => engine;
  voice.governorEngine = () => engine;
  port = await voice.listen(0);
}, 60_000);

beforeEach(() => {
  events = null;
  received = 0;
  said = [];
  modelCalls = [];
});

afterAll(async () => {
  if (tenant) {
    await prisma.callLog.deleteMany({ where: { organizationId: tenant.orgId } }).catch(() => undefined);
    await prisma.doNotCallEntry.deleteMany({ where: { organizationId: tenant.orgId } }).catch(() => undefined);
    await dropTenant(tenant.orgId);
  }
  await app?.close();
  process.env = saved;
  fs.rmSync(storage, { recursive: true, force: true });
});

describe('the campaign incoming line', () => {
  it('answers, discloses, listens, books a call back and records the call', async () => {
    const call = await ring('+2348031110901');
    try {
      await until('the language question', () => said.some((s) => /Which language/.test(s)) && !!events);
      const opening = said.join(' ');
      expect(opening).toContain('an AI assistant, not a human being');
      expect(opening).toContain(NAME);
      expect(opening).toContain('not a government office');
      expect(opening).not.toMatch(GOVERNMENT);
      await until('audio both ways', () => call.state.played > 20 && received > 0);

      events!.onFinal('English', true);
      await until('the welcome', () => said.some((s) => /What would you like to ask/.test(s)));
      events!.onFinal('We are hungry, food is too expensive', true);
      await until('an answer', () => said.some((s) => /hard on families/.test(s)));
      events!.onFinal('Yes please, call me back', true);
      await until('the booking', async () => (await prisma.callbackRequest.count({ where: { organizationId: tenant.orgId } })) === 1);
      expect(dbCallback).toBe(true);

      expect(String(modelCalls[0][0].content)).toContain(`phone line of ${NAME}`);
      expect(JSON.stringify(modelCalls)).not.toMatch(/search-knowledge|State's records/);
      expect(toolsOffered.sort()).toEqual(['end_call', 'record_opt_out', 'request-callback', 'set-call-language']);
      expect(said.join(' ')).not.toMatch(GOVERNMENT);
    } finally {
      call.stop();
    }
    await until('the call log', async () => {
      const log = await prisma.callLog.findFirst({ where: { callSid: `local-${call.uuid}` } });
      return log?.direction === 'INBOUND';
    });
  }, 60_000);

  it('in Hausa, tells the model to disclose again and never plays the government greeting', async () => {
    const call = await ring('+2348031110902');
    try {
      await asked();
      events!.onFinal('Hausa', true);
      await until('the model is asked', () => modelCalls.length > 0);
      const sent = JSON.stringify(modelCalls[0]);
      expect(sent).toContain('Say now, in Hausa');
      expect(sent).toContain('not a government office');
      expect(agentSaid()).not.toMatch(GOVERNMENT);
      expect(said.join(' ')).not.toMatch(GOVERNMENT);
    } finally {
      call.stop();
    }
  }, 60_000);

  it('puts a caller who says stop on the do-not-call list and ends the call', async () => {
    const call = await ring('+2348031110903');
    try {
      await asked();
      events!.onFinal('English', true);
      await until('the welcome', () => /What would you like to ask/.test(agentSaid()));
      events!.onFinal('Remove my number', true);
      await until('the do-not-call entry', async () => (await prisma.doNotCallEntry.count({ where: { organizationId: tenant.orgId, phoneNumber: '+2348031110903' } })) === 1);
      await until('the line to hang up', () => call.state.closed, 20_000);
    } finally {
      call.stop();
    }
  }, 60_000);

  // ── The call back they asked for ──────────────────────────────────────────

  const dispatcher = () => app.get(CallbackDispatcherService);
  const daytime = (allowed = true) => jest.spyOn(compliance, 'checkQuietHours').mockReturnValue({ allowed } as any);
  async function booking(phoneNumber: string, opts: { rang?: boolean; reason?: string } = {}) {
    const contact = await prisma.contact.create({ data: { organizationId: tenant.orgId, fullName: 'Test Caller', phoneNumber } as any });
    if (opts.rang !== false) {
      await prisma.callLog.create({ data: { organizationId: tenant.orgId, callSid: `in-${phoneNumber}`, fromNumber: phoneNumber, toNumber: '+2347000000001', direction: 'INBOUND', status: 'COMPLETED' } as any });
    }
    return prisma.callbackRequest.create({
      data: { organizationId: tenant.orgId, contactId: contact.id, phoneNumber, reason: opts.reason ?? 'Asked about student loans', promisedText: WITHIN_48_HOURS, dueAt: new Date(Date.now() + 30 * 24 * 3_600_000) },
    });
  }
  const line = () =>
    prisma.telephonyConfig.create({ data: { organizationId: tenant.orgId, provider: 'SIP_TRUNK', phoneNumber: '+2347000000001', isDefault: true } as any });

  it('rings back somebody who asked, discloses, and honours stop', async () => {
    daytime();
    await line();
    outgoingCalls.reset();
    const row = await booking('+2348031110910');
    outgoingCalls.next(5, 0); // the bridge is asking for calls
    expect(await dispatcher().placeOne(row.id)).toBe('placed');
    const rung = outgoingCalls.next(5, 0)!;
    expect(rung.to).toBe('+2348031110910');
    const call = phone(rung.uuid);
    try {
      await asked();
      const opening = agentSaid();
      expect(opening).toContain('an AI assistant, not a human being');
      expect(opening).toContain(NAME);
      expect(opening).toContain('asked for a call back');
      expect(opening).toContain('You can say stop');
      expect(opening).not.toMatch(GOVERNMENT);
      events!.onFinal('Remove my number', true);
      await until('the cancelled booking', async () => (await prisma.callbackRequest.findUnique({ where: { id: row.id } }))?.status === 'CANCELLED');
      expect(await prisma.doNotCallEntry.count({ where: { organizationId: tenant.orgId, phoneNumber: '+2348031110910' } })).toBe(1);
      await until('the line to hang up', () => call.state.closed, 20_000);
    } finally {
      call.stop();
    }
  }, 60_000);

  it('never rings a number that did not call in, one that opted out, or anybody at night', async () => {
    const dial = jest.spyOn((dispatcher() as any).telephony, 'initiateOutboundCall');
    const status = async (id: string) => (await prisma.callbackRequest.findUnique({ where: { id } }))!.status;

    daytime();
    const stranger = await booking('+2348031110911', { rang: false });
    expect(await dispatcher().placeOne(stranger.id, { update: 'An update typed by staff' })).toBe('skipped');
    expect(await status(stranger.id)).toBe('FAILED');

    const optedOut = await booking('+2348031110912');
    await prisma.doNotCallEntry.create({ data: { organizationId: tenant.orgId, phoneNumber: '+2348031110912', source: 'voice_opt_out' } as any });
    expect(await dispatcher().placeOne(optedOut.id)).toBe('skipped');
    expect(await status(optedOut.id)).toBe('CANCELLED');

    daytime(false);
    const night = await booking('+2348031110913');
    expect(await dispatcher().placeOne(night.id)).toBe('skipped');
    expect(await status(night.id)).toBe('PENDING');
    expect(dial).not.toHaveBeenCalled();
    dial.mockRestore();

    await expect((dispatcher() as any).telephony.initiateOutboundCall(tenant.orgId, '+2348031110914')).rejects.toThrow(/only calls back people who rang it/);
  });

  it('rings nobody by itself until numbers, or everybody, are named; and leaves a person to people', () => {
    const row = { promisedText: WITHIN_48_HOURS, updateNote: null, phoneNumber: '+2348031110915', attempts: 0, networkFailures: 0, reason: 'Loans' };
    process.env.CALLBACK_AUTO_DIAL = '1';
    try {
      process.env.CALLBACK_AUTO_DIAL_ONLY = '';
      expect([autoDialMode(), ringsItself(row)]).toEqual(['off', false]);
      process.env.CALLBACK_AUTO_DIAL_ONLY = '+2348031110999';
      expect([autoDialMode(), ringsItself(row)]).toEqual(['trial', false]);
      process.env.CALLBACK_AUTO_DIAL_ONLY = 'all';
      expect([autoDialMode(), ringsItself(row)]).toEqual(['on', true]);
      expect(ringsItself({ ...row, reason: 'Wants a person: food prices' })).toBe(false);
    } finally {
      delete process.env.CALLBACK_AUTO_DIAL;
      delete process.env.CALLBACK_AUTO_DIAL_ONLY;
    }
  });

  it('gives the backup voice agent the same script and opening', () => {
    const org = { name: 'x', slug: 'plateau-state', timezone: 'Africa/Lagos', welcomeMessage: 'Welcome to the Plateau State line', aiPersonaPrompt: 'Plateau' };
    for (const text of [agentPromptFor(org), firstMessageFor(org), welcomeBackMessageFor(org, {} as any)]) {
      expect(text).toContain(NAME);
      expect(text).toMatch(/AI assistant/);
      expect(text).not.toMatch(/plateau/i);
    }
  });

  it('tells speech recognition to expect the campaign\'s words, not the inherited contact centre\'s', async () => {
    const terms = new URL(deepgramUrl('en')).searchParams.getAll('keyterm');
    expect(terms).toEqual([...CAMPAIGN_LINE_WORDS]);
    let hausa = '';
    const fetchImpl = (async (_u: string, init: any) => ((hausa = init.body.get('special_words')), new Response(JSON.stringify({ text: 'Sannu' })))) as any;
    const loud = Buffer.alloc(16_000);
    for (let k = 0; k < loud.length; k += 2) loud.writeInt16LE(k % 4 ? 6000 : -6000, k);
    await createSpitchHausaTranscriber({ key: 'k', fetchImpl })(loud);
    expect(hausa).toContain('Tinubu');
    expect(`${terms} ${hausa}`).not.toMatch(/Plateau|Filato|Mutfwang|Jos/);
  });

  it('offers no opt-out for a hidden number, which could not be recorded', () => {
    expect(campaignLineTools().map((t) => t.function.name)).not.toContain('record_opt_out');
    expect(campaignLinePrompt(NAME)).not.toContain('record_opt_out');
  });
});
