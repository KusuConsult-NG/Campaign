import { outgoingCalls } from '../src/telephony/outgoing-calls';
import { campaignNumber } from '../src/outreach/outreach-dispatcher.service';
import { chunk, parseCsv, rowsFromText } from '../../web/src/lib/outreach-import';

/**
 * Campaign scale (26 Dec 2026): a 200,000-number campaign could only ring one citizen at a
 * time, once a minute. These hold the new limits: several at once up to OUTGOING_MAX_AT_ONCE,
 * a line always left for callers, callbacks first, and the default unchanged.
 */
describe('outgoing calls: several at once', () => {
  const saved = { ...process.env };
  const outreach = { campaignId: 'c', recipientId: 'r', systemPrompt: 's', opening: 'o', languageQuestion: 'q', firstMessage: 'f' };
  const ask = (n: number, kind: 'outreach' | 'callback' = 'outreach') =>
    Array.from({ length: n }, (_, i) =>
      outgoingCalls.request({ organizationId: 'org', to: `+23480300000${String(i).padStart(2, '0')}`, from: '+2348000000000', outreach: kind === 'outreach' ? outreach : null }),
    );

  beforeEach(() => {
    process.env.LOCAL_VOICE_PIPELINE = '1';
    delete process.env.OUTGOING_MAX_AT_ONCE;
    delete process.env.OUTGOING_RESERVE_LINES;
    outgoingCalls.reset();
    outgoingCalls.next(10, 0); // the bridge checks in
  });
  afterAll(() => {
    process.env = saved;
    outgoingCalls.reset();
  });

  it('by default still rings one citizen at a time and keeps a line free', () => {
    ask(3);
    expect(outgoingCalls.next(10, 0)).not.toBeNull();
    expect(outgoingCalls.next(10, 0)).toBeNull();
    outgoingCalls.reset();
    outgoingCalls.next(10, 0);
    ask(1);
    expect(outgoingCalls.next(5, 4)).toBeNull(); // 4 live of 5: the last line is for a caller
  });

  it('rings up to OUTGOING_MAX_AT_ONCE, one per question from the bridge', () => {
    process.env.OUTGOING_MAX_AT_ONCE = '3';
    ask(5);
    expect(outgoingCalls.next(10, 0)).not.toBeNull();
    expect(outgoingCalls.next(10, 0)).not.toBeNull();
    expect(outgoingCalls.next(10, 0)).not.toBeNull();
    expect(outgoingCalls.next(10, 0)).toBeNull();
    expect(outgoingCalls.activeOutreach()).toBe(3);
    expect(outgoingCalls.waitingOutreach()).toBe(2);
  });

  it('counts calls still ringing against the bridge ceiling, and keeps the reserved lines', () => {
    process.env.OUTGOING_MAX_AT_ONCE = '10';
    process.env.OUTGOING_RESERVE_LINES = '1';
    ask(10);
    // Ceiling 5, two citizens calling in: 5 - 2 - 1 reserved leaves room for 2 ringing.
    expect(outgoingCalls.next(5, 2)).not.toBeNull();
    expect(outgoingCalls.next(5, 2)).not.toBeNull();
    expect(outgoingCalls.next(5, 2)).toBeNull();
  });

  it('a callback goes before campaign calls, and campaign calls do not count as a callback in progress', () => {
    process.env.OUTGOING_MAX_AT_ONCE = '5';
    ask(3);
    expect(outgoingCalls.busy({ excludeOutreach: true })).toBe(false);
    const [callback] = ask(1, 'callback');
    expect(outgoingCalls.busy({ excludeOutreach: true })).toBe(true);
    expect(`local-${outgoingCalls.next(10, 0)?.uuid}`).toBe(callback.callId);
  });
});

describe('campaign numbers from an imported list', () => {
  it.each([
    ['08031234567', '+2348031234567'],
    ['8031234567', '+2348031234567'], // Excel dropped the 0
    ['+234 803 123 4567', '+2348031234567'],
    ['2348031234567', '+2348031234567'],
    ['0703-123-4567', '+2347031234567'],
  ])('%s is rung as %s', (raw, expected) => {
    expect(campaignNumber(raw)).toBe(expected);
  });

  it.each(['+447700900123', '12345', '2.34803E+12', '', 'not a number', '+23480312345'])('%s is refused, never rung', (raw) => {
    expect(campaignNumber(raw)).toBeNull();
  });
});

describe('reading a number list in the browser', () => {
  it('reads a CSV with a header, quotes and extra columns', () => {
    const rows = rowsFromText('\uFEFFName,Phone Number,State,LGA\r\n"Musa, Ibrahim",08031234567,Plateau,Jos North\nAda Obi,8097654321,Enugu,\n,,,\n');
    expect(rows).toEqual([
      { phoneNumber: '08031234567', fullName: 'Musa, Ibrahim', state: 'Plateau', lga: 'Jos North', preferredLanguage: undefined },
      { phoneNumber: '8097654321', fullName: 'Ada Obi', state: 'Enugu', lga: undefined, preferredLanguage: undefined },
    ]);
  });

  it('reads semicolon CSVs and pasted lists without a header', () => {
    expect(rowsFromText('phone;name\n08031234567;Musa').map((r) => r.phoneNumber)).toEqual(['08031234567']);
    expect(rowsFromText('08031234567\n+2348098765432, 07031234567\nhello').map((r) => r.phoneNumber)).toEqual([
      '08031234567',
      '+2348098765432',
      '07031234567',
    ]);
  });

  it('handles doubled quotes and splits large lists into parts', () => {
    expect(parseCsv('a,"say ""hi"""\n')).toEqual([['a', 'say "hi"']]);
    const parts = chunk(Array.from({ length: 12_001 }, (_, i) => i), 5000);
    expect(parts.map((p) => p.length)).toEqual([5000, 5000, 2001]);
  });
});
