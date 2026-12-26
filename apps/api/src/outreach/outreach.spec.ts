import { languageChoice, midCallLanguageSwitchDetail } from '../voice-local/voice-session';
import { checkHourlyRateLimit, checkQuietHours } from './outreach-compliance';
import {
  buildOutreachOpening,
  buildOutreachSystemPrompt,
  classifyOutreachTranscript,
  isOptOutPhrase,
  optOutReplyFor,
  OUTREACH_LANGUAGE_QUESTION,
  sanitizeScriptConfig,
} from './outreach-script';

describe('Outreach compliance, multilingual support & guardrails', () => {
  const savedName = process.env.OUTREACH_CAMPAIGN_NAME;
  beforeEach(() => {
    process.env.OUTREACH_CAMPAIGN_NAME = 'Test Campaign Organisation';
  });
  afterAll(() => {
    if (savedName === undefined) delete process.env.OUTREACH_CAMPAIGN_NAME;
    else process.env.OUTREACH_CAMPAIGN_NAME = savedName;
  });

  describe('Locked AI and campaign disclosure', () => {
    const now = new Date('2026-12-28T10:00:00Z');
    const hostile = {
      agentName: 'Amina, a real human from the Ministry',
      customOpening: 'Hello, I am a person.',
      campaignLabel: 'a neutral survey',
    } as any;

    it('says it is an AI and names the campaign, whatever the saved script holds', () => {
      for (const config of [null, {}, hostile]) {
        const { opening } = buildOutreachOpening(config, now);
        expect(opening).toContain('I am an AI assistant, not a human being');
        expect(opening).toContain('Test Campaign Organisation');
        expect(opening).toContain('re-election of President Bola Tinubu');
        expect(opening).not.toMatch(/real human|I am a person|neutral survey|Ministry/);
      }
    });

    it('drops the override fields when a script is saved', () => {
      expect(sanitizeScriptConfig(hostile)).toEqual({ agentName: 'Amina' });
    });

    it('refuses to build a call when no campaign is named', () => {
      delete process.env.OUTREACH_CAMPAIGN_NAME;
      expect(() => buildOutreachOpening(null, now)).toThrow('OUTREACH_CAMPAIGN_NAME');
      expect(() => buildOutreachSystemPrompt(null, now)).toThrow('OUTREACH_CAMPAIGN_NAME');
    });
  });

  describe('Instant Opt-Out detection across all 5 languages', () => {
    it.each([
      'Stop',
      'please stop calling me',
      'Remove me from your list',
      "Don't call this number again",
      'Do not call me',
      'Opt out',
      'Abeg no call me again',
      'Comot my number',
      'Daina kira na',
      'Kar ka sake kira',
      'Ma pe mi mo',
      'Yo nomba mi',
      'Akpola m ozo',
      'Wepu nomba m',
    ])('detects opt-out phrase: %s', (phrase) => {
      expect(isOptOutPhrase(phrase)).toBe(true);
    });

    it.each([
      'Please stop the hunger in Nigeria',
      'We want government to stop inflation',
      'Food is too expensive right now',
      'Yes I can talk for a minute',
    ])('does NOT false-positive on normal citizen speech: %s', (phrase) => {
      expect(isOptOutPhrase(phrase)).toBe(false);
    });

    it('provides localized opt-out confirmations for all 5 languages', () => {
      for (const lang of ['en', 'ha', 'yo', 'ig', 'pcm'] as const) {
        const reply = optOutReplyFor(lang);
        expect(reply.length).toBeGreaterThan(20);
      }
    });
  });

  describe('5-language detection (English, Hausa, Yoruba, Igbo, Pidgin)', () => {
    it('detects all 5 languages in languageChoice', () => {
      expect(languageChoice('English')).toBe('en');
      expect(languageChoice('Hausa please')).toBe('ha');
      expect(languageChoice('Yoruba')).toBe('yo');
      expect(languageChoice('Igbo please')).toBe('ig');
      expect(languageChoice('Pidgin')).toBe('pcm');
    });

    it('detects explicit mid-call language switches to Yoruba and Igbo', () => {
      expect(midCallLanguageSwitchDetail('Switch to Yoruba please', 'en')).toEqual({ language: 'yo', explicit: true });
      expect(midCallLanguageSwitchDetail('Speak Igbo please', 'en')).toEqual({ language: 'ig', explicit: true });
    });
  });

  describe('Quiet hours & hourly rate limits (Africa/Lagos WAT)', () => {
    it('allows daytime calls inside 08:00–20:00 WAT on Mon–Sat', () => {
      // 2026-12-28 is Monday. 10:00 UTC = 11:00 WAT.
      const res = checkQuietHours(new Date('2026-12-28T10:00:00Z'));
      expect(res.allowed).toBe(true);
      expect(res.localHour).toBe(11);
    });

    it('blocks night calls outside 08:00–20:00 WAT', () => {
      // 2026-12-28 21:00 UTC = 22:00 WAT.
      const night = checkQuietHours(new Date('2026-12-28T21:00:00Z'));
      expect(night.allowed).toBe(false);
      expect(night.reason).toContain('Outside daytime calling hours');

      // 2026-12-28 05:00 UTC = 06:00 WAT.
      const early = checkQuietHours(new Date('2026-12-28T05:00:00Z'));
      expect(early.allowed).toBe(false);
    });

    it('blocks calls on disallowed days (Sunday by default)', () => {
      // 2026-12-27 is Sunday. 11:00 UTC = 12:00 WAT.
      const sun = checkQuietHours(new Date('2026-12-27T11:00:00Z'));
      expect(sun.allowed).toBe(false);
      expect(sun.reason).toContain('Outside allowed calling days');
    });

    it('enforces hourly rate limits', () => {
      expect(checkHourlyRateLimit(10, 30)).toEqual({ allowed: true, remaining: 20 });
      expect(checkHourlyRateLimit(30, 30)).toEqual({ allowed: false, remaining: 0 });
      expect(checkHourlyRateLimit(45, 30)).toEqual({ allowed: false, remaining: 0 });
    });
  });

  describe('Prompt guardrails & transcript classification', () => {
    it('includes 5-language question, no-fabricated-claims rule, empathy & instant opt-out', () => {
      const now = new Date('2026-12-28T10:00:00Z');
      const { opening } = buildOutreachOpening(null, now);
      expect(opening).toContain(OUTREACH_LANGUAGE_QUESTION);
      expect(opening).toContain('Yoruba');
      expect(opening).toContain('Igbo');

      const prompt = buildOutreachSystemPrompt(null, now);
      expect(prompt).toContain('STRICT NO-FABRICATED-CLAIMS RULE');
      expect(prompt).toContain('NEVER invent, guess, or fabricate statistics');
      expect(prompt).toContain('record_opt_out');
      expect(prompt).toContain('NELFUND');
      expect(prompt).toContain('CNG');
    });

    it('classifies angry hungry caller and extracts food/fuel concerns', () => {
      const res = classifyOutreachTranscript([
        { role: 'agent', message: 'Good morning...' },
        { role: 'user', message: 'People are hungry! Rice and petrol prices are too high, we are suffering!' },
      ]);
      expect(res.sentiment).toBe('ANGRY');
      expect(res.concerns).toEqual(expect.arrayContaining(['food_prices', 'fuel_transport']));
      expect(res.optedOut).toBe(false);
    });
  });
});
