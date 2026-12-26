import { agentPromptFor, TEAM_PERSONAS } from '../src/agent-tools/agent-tool-catalog';
import { loadPlateauMdas, searchPlateauMda } from '../src/agent-tools/mda-search';
import { searchTrackedProjects } from '../src/agent-tools/project-search';
import { FULL_ANSWER_NOTE, FULL_ANSWER_RULE } from '../src/agent-tools/full-answers';
import { normalizePlateauSearchQuery } from '../src/agent-tools/plateau-locations';
import { revenueFigures } from '../src/agent-tools/recorded-totals';
import { CachedSpeech } from '../src/voice-local/tts';
import { SentenceSplitter, type LlmEvent } from '../src/voice-local/llm';
import { knowledgeGuidance, VoiceSession } from '../src/voice-local/voice-session';
import { callSystemPrompt } from '../src/voice-local/call-setup';

/** The old rule, in any of the words it was given in. */
const MORE_LATER = /three (?:items )?at a time|two or three at a time|first three|ask whether to continue|top 3|\bTop \d+:|offer to share more|like to hear more|most important thing/i;

/**
 * Owner, 23 Dec 2026: "it should pull up all the responses instead of saying
 * one and then asking if the caller wants more details." The project search
 * handed over three of 48 and told the assistant to offer more, which a second
 * search could not give.
 */

describe('projects are read newest first, three and then "which local government?" (owner, 23 Dec 2026)', () => {
  const years = (r: any) => r.top.map((p: any) => p.year ?? 0);
  const newestFirst = (ys: number[]) => ys.every((y, i) => i === 0 || ys[i - 1] >= y);

  it('the rule the agent follows says so', () => {
    expect(FULL_ANSWER_RULE).toMatch(/projects?.*newest first/i);
    expect(FULL_ANSWER_NOTE).toMatch(/projects?.*newest/i);
  });
});

it.each([
  ['Work runs from D. B. Zang Junction through Gyel. Next is Bukuru.', ['Work runs from D. B. Zang Junction through Gyel.', 'Next is Bukuru.']],
  ['The route goes through F. S. Atahiru Drive in Rantya. It is complete.', ['The route goes through F. S. Atahiru Drive in Rantya.', 'It is complete.']],
  ['The address ends with dot N G. Is there anything else?', ['The address ends with dot N G.', 'Is there anything else?']],
])('initials in a road\'s name are not the end of a sentence: %s', (text, pieces) => {
  const s = new SentenceSplitter();
  const out = [...text].flatMap((c) => s.push(c));
  expect([...out, s.flush()].filter(Boolean)).toEqual(pieces);
});

describe('one rule for how much to say', () => {
  const org = { name: 'citizen contact line', slug: 'plaschema', timezone: 'Africa/Lagos', welcomeMessage: null, aiPersonaPrompt: null } as any;
  const local = (o: any) => callSystemPrompt(o, TEAM_PERSONAS.nanpan as any, {} as any, new Date('2026-12-23T09:00:00Z'));
  it.each([
    ['the agency script', () => agentPromptFor(org)],
    ['the phone line', () => local(org)],
    ['a search result', () => knowledgeGuidance({ ok: true, speak: 'Five events', data: { found: true } })],
  ])('%s says all at once, and never a few and then more', (_name, text) => {
    expect(text()).toMatch(/COMPLETE ANSWERS/);
    expect(text()).not.toMatch(MORE_LATER);
  });
});

/** A line whose clock can be moved on, playing whatever is spoken as `ms` of sound. */
async function line(ms: number, llm: () => AsyncGenerator<LlmEvent> = async function* () {}) {
  let offset = 0;
  let stt: any = null;
  let closed = false;
  let sent = 0;
  const s = new VoiceSession(
    {
      sendAudio: (f: Buffer) => void (sent += f.some((b) => b !== 0) ? 1 : 0),
      close: () => (closed = true),
      stt: async (ev: any) => ((stt = ev), { send: () => undefined, close: () => undefined }),
      assistantVoice: new CachedSpeech({ name: 't', synthesize: async () => Buffer.alloc(ms * 16, 1) } as any, null),
      governorVoice: null,
      now: () => Date.now() + offset,
      llm,
      tools: [],
      runTool: async () => ({ ok: true }),
      log: () => undefined,
    } as any,
    { systemPrompt: 'test', opening: 'Hello.', personal: [] },
  );
  await s.start();
  return { s, forward: (by: number) => (offset += by), closed: () => closed, sent: () => sent, stt: () => stt };
}

it('a caller quietly listening to a long answer is not hung up on', async () => {
  const l = await line(8_000);
  await new Promise((r) => setTimeout(r, 300));
  l.forward(200_000); // over three minutes since the caller last spoke, and the assistant is still speaking
  await new Promise((r) => setTimeout(r, 1_500));
  expect(l.sent()).toBeGreaterThan(20);
  expect(l.closed()).toBe(false);
  await l.s.finish('completed');
}, 15_000);

describe('totals the records hold (a call of 23 Dec 2026 was told there was no information)', () => {

  it('no State total is given for one place, or for a question that is not about a total', () => {
    for (const q of ['how many kilometres of roads in Mangu', 'road projects in Jos South', 'completed roads', 'schools renovated in Bokkos'])
      expect(searchTrackedProjects(q)?.summary ?? '').not.toMatch(/1,089\.786|400\+? /);
  });

  it('a job seeker is not answered with totals', () => {
    for (const q of ['how do I apply for a teaching job', 'is teachers recruitment open', 'I am a teacher and I have not been paid']) expect(searchTrackedProjects(q)?.summary ?? '').not.toMatch(/989/);
  });
});

describe('what the State has collected (calls of 23 Dec 2026)', () => {

  it.each(['how do I pay my tax', 'where is the internal revenue service', 'who is the chairman of PSIRS', 'how much is IGR in the 2027 budget', 'how do I get a tax clearance certificate', 'how much is road tax', 'phone number of the internal revenue service'])(
    '"%s" is not answered with them',
    (q) => expect(revenueFigures(q)).toBeNull(),
  );
});

describe('the rural roads project, as recognition writes it', () => {
  it('a ram, and a wheelchair ramp, are not', () => {
    for (const q of ['price of a ram in the market', 'ram for sallah', 'wheelchair ramp at the hospital']) expect(normalizePlateauSearchQuery(q)).not.toMatch(/RAAMP/);
  });
});
