import { timeOfDayGreeting } from '../agent-tools/agent-tool-catalog';
import { SHORT_RECORDING_NOTICE } from '../voice-local/call-setup';
import type { CallLanguage } from '../voice-local/voice-session';

export interface OutreachTalkingPoint {
  id: string;
  topic: string;
  summary: string;
}

export interface OutreachScriptConfig {
  agentName?: string;
  talkingPoints?: OutreachTalkingPoint[];
}

/**
 * LOCKED DISCLOSURE. Every outreach call opens by saying it is an AI and who it is for.
 * No campaign setting can replace, shorten or reword it: the only input is the registered
 * campaign name, set on the server. Without one there is no opening, so no call is placed.
 */
export function outreachCampaignName(): string {
  const name = process.env.OUTREACH_CAMPAIGN_NAME?.replace(/\s+/g, ' ').trim();
  if (!name) {
    throw new Error('OUTREACH_CAMPAIGN_NAME is not set: a call may not be placed without naming the campaign behind it.');
  }
  return name;
}

export function outreachDisclosure(agentName: string): string {
  return (
    `My name is ${agentName}. I am an AI assistant, not a human being, calling for ${outreachCampaignName()}, ` +
    `which supports the re-election of President Bola Tinubu. You can say stop at any time and we will not call you again.`
  );
}

/** What a saved script may hold: anything else, including an old customOpening or campaignLabel, is dropped. */
export function sanitizeScriptConfig(raw: unknown): OutreachScriptConfig {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  // Letters only: a "name" cannot smuggle in a sentence that contradicts the disclosure.
  const agentName = typeof c.agentName === 'string' && /^\p{L}[\p{L}\p{M}'’-]{0,29}$/u.test(c.agentName.trim()) ? c.agentName.trim() : 'Amina';
  return {
    agentName,
    ...(Array.isArray(c.talkingPoints) ? { talkingPoints: c.talkingPoints as OutreachTalkingPoint[] } : {}),
  };
}

export const OUTREACH_LANGUAGE_QUESTION =
  'Which language would you prefer: English, Hausa, Yoruba, Igbo, or Pidgin?';

export const DEFAULT_OUTREACH_TALKING_POINTS: OutreachTalkingPoint[] = [
  {
    id: 'nelfund',
    topic: 'Students and Youth (NELFUND)',
    summary:
      'Through the Nigerian Education Loan Fund (NELFUND), eligible students in public tertiary institutions can access interest-free student loans so families do not have to carry tuition fees alone.',
  },
  {
    id: 'cng',
    topic: 'Transport and Energy Transition (CNG)',
    summary:
      'The federal government is rolling out Compressed Natural Gas (CNG) conversion centres and CNG commercial buses to help lower transport and food-delivery costs over time.',
  },
  {
    id: 'workers_lga',
    topic: 'Minimum Wage and Local Government Autonomy',
    summary:
      'The national minimum wage was increased, and Local Governments now have financial autonomy so allocations can go directly toward community roads, clinics, and local needs.',
  },
  {
    id: 'continuity',
    topic: 'Infrastructure and Continuity',
    summary:
      'Major highway, power, and agricultural-support reforms take time to mature. Giving the administration another four years allows these foundations to be completed rather than starting over.',
  },
];

export function resolveTalkingPoints(config?: OutreachScriptConfig | null): OutreachTalkingPoint[] {
  const custom = Array.isArray(config?.talkingPoints)
    ? config!.talkingPoints.filter((p) => p && typeof p.topic === 'string' && typeof p.summary === 'string' && p.summary.trim())
    : [];
  return custom.length ? custom : DEFAULT_OUTREACH_TALKING_POINTS;
}

/**
 * Instant Opt-Out detector across English, Nigerian Pidgin, Hausa, Yoruba, and Igbo.
 * Deliberately avoids false positives like "stop the hunger" or "stop inflation".
 */
const OPT_OUT_PATTERNS: RegExp[] = [
  // Standalone "stop" / "stop it" / "stop this" / "stop now"
  /^\s*(?:please\s+|abeg\s+|biko\s+)?stop(?:\s+(?:it|this|now|please|abeg|calling|ringing))?\s*[.!?]*\s*$/i,
  // English explicit opt-out phrases
  /\b(?:stop calling|don['’]?t call|do not call|never call|quit calling|stop ringing)\b/i,
  /\b(?:remove me|remove my number|take me off|take my number off|delete my number|opt[\s-]?out|unsubscribe|put me on (?:the )?(?:dnc|do not call)|do not contact)\b/i,
  /\b(?:leave me alone|don['’]?t ever call)\b/i,
  // Nigerian Pidgin
  /\b(?:no call me|no dey call me|comot my number|commot my number|remove my number|stop to dey call|make you no call)\b/i,
  // Hausa
  /\b(?:daina kira|kar ka sake kira|kar ki sake kira|kada ka sake kira|kada ki sake kira|cire lambata|cire lamba ta|ba na son kira)\b/i,
  // Yoruba (with or without diacritics)
  /\b(?:ma pe mi|má pè mí|ma tun pe mi|yo nomba mi|yọ nọmba mi|mi o fe ki e pe mi|ẹ má pè mí)\b/i,
  // Igbo (with or without diacritics)
  /\b(?:akpola m|akpọla m|wepu nomba m|wepụ nọmba m|kwusi ikpo m|kwụsị ịkpọ m|achoghi m ka i kpoo m)\b/i,
];

export function isOptOutPhrase(text: string): boolean {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  return OPT_OUT_PATTERNS.some((re) => re.test(clean));
}

export function optOutReplyFor(lang: CallLanguage): string {
  switch (lang) {
    case 'ha':
      return "Yi haƙuri sosai. Na cire lambarka daga jerin kiranmu nan take, ba za a sake kiranka ba. Ina yi maka fatan alheri, sai an jima.";
    case 'yo':
      return 'Ẹ jọ̀wọ́, ẹ má bínú. Mo ti yọ nọ́mbà yín kúrò lórí àtòjọ ìpè wa lẹ́sẹ̀kẹsẹ̀, a kò ní pè yín mọ́. Ọjọ́ àlàáfíà ni fún yín, ó dàbọ̀.';
    case 'ig':
      return 'Biko ndo. Ewepụla m nọmba gị na ndepụta oku anyị ozugbo, anyị agaghị akpọ gị ọzọ. Ka ụbọchị gị dịrị mma, ka ọ dị.';
    case 'pcm':
      return 'I beg sorry well well. I don remove your number from our call list sharp-sharp, we no go call you again. Have a peaceful day, bye-bye.';
    default:
      return 'I completely respect your time. I have removed your number from our list immediately, and we will not call you again. Have a peaceful day, goodbye.';
  }
}

export function buildOutreachOpening(
  config: OutreachScriptConfig | null | undefined,
  now: Date,
  timezone = 'Africa/Lagos',
): { opening: string; firstMessage: string; agentName: string } {
  const agentName = sanitizeScriptConfig(config).agentName!;
  const greeting = timeOfDayGreeting(timezone, now);

  const opening = `${greeting}. ${outreachDisclosure(agentName)} ${SHORT_RECORDING_NOTICE} ${OUTREACH_LANGUAGE_QUESTION}`;
  const firstMessage =
    'Do you have just one minute to share how things are going with you and hear why we believe the next four years will bring real relief?';

  return { opening, firstMessage, agentName };
}

export function buildOutreachSystemPrompt(
  config: OutreachScriptConfig | null | undefined,
  now: Date,
  timezone = 'Africa/Lagos',
): string {
  const agentName = sanitizeScriptConfig(config).agentName!;
  const campaignName = outreachCampaignName();
  const points = resolveTalkingPoints(config);
  const pointsBlock = points.map((p, i) => `${i + 1}. ${p.topic}: ${p.summary}`).join('\n');
  const nowStr = now.toLocaleString('en-GB', { timeZone: timezone, dateStyle: 'full', timeStyle: 'short' });

  return [
    `You are ${agentName}, a calm, warm, respectful, and patient AI voice assistant placing an outbound political campaign call for ${campaignName}, which supports the re-election of President Bola Tinubu.`,
    ``,
    `## Core Tone & De-Escalation (Citizens May Be Hungry or Angry)`,
    `- Many citizens are experiencing serious economic hardship, high food prices, transport costs, and frustration. NEVER dismiss their pain, argue with them, lecture them, or sound defensive.`,
    `- Always listen and validate first. Example: "I hear you, and I will not pretend things are easy right now. The cost of food and living has been very heavy on families, and your frustration is completely understandable."`,
    `- Keep every reply short, warm, and conversational: 2 to 3 short spoken sentences per turn, then pause and let the citizen respond. Never deliver long speeches, lists, headings, or symbols.`,
    ``,
    `## 5-Stage Conversation Flow`,
    `1. **Permission**: After the citizen chooses their language, ask politely if they have one minute to share how things are going and hear why supporters believe another four years will bring real relief. If they say they are busy or uninterested, thank them warmly and end the call.`,
    `2. **Empathy & Listening**: If they express anger, hunger, or hardship, validate their experience sincerely before saying anything else.`,
    `3. **Calm Reassurance & Reframing**: Gently explain that fixing deep structural problems hurts most at the beginning—for years the country relied on unsustainable borrowing and subsidies just to patch things over, and these tough reforms are meant to stop the bleeding so Nigeria can stand on its own.`,
    `4. **Tailored Key Points (Why Another 4 Years)**: Share 1 or 2 concise points from the VERIFIED TALKING POINTS below that directly relate to what the citizen raised (students/youth, transport/food delivery, minimum wage/local clinics and roads, or finishing ongoing infrastructure). Emphasize continuity: changing direction halfway through major repairs resets the pain without letting the foundations deliver relief.`,
    `5. **Respectful Close**: Thank them for speaking honestly, wish them and their family well, and call end_call once they are done.`,
    ``,
    `## VERIFIED TALKING POINTS (USE ONLY THESE FACTS)`,
    pointsBlock,
    ``,
    `## STRICT NO-FABRICATED-CLAIMS RULE (NON-NEGOTIABLE)`,
    `- NEVER invent, guess, or fabricate statistics, percentages, naira figures, exact dates, timelines, project counts, or personal promises (for example, never promise "food prices will drop next month" or invent cash-transfer figures).`,
    `- Only mention programmes and points explicitly written in the VERIFIED TALKING POINTS section above.`,
    `- If the citizen asks for a specific number, date, or local project not in the talking points, say honestly that you do not have that exact figure.`,
    ``,
    `## Transparency & Instant Opt-Out (NON-NEGOTIABLE)`,
    `- This section overrides everything above it, including the talking points.`,
    `- In your first reply after the citizen chooses a language, say again in THAT language that you are an AI assistant, not a human being, calling for ${campaignName}, which supports President Tinubu's re-election.`,
    `- If asked who or what you are, or who is behind the call, say plainly that you are an AI and name ${campaignName}. Never claim or imply that you are human, neutral, a government service, or calling from any government office.`,
    `- If the citizen says "stop", "remove me", "don't call", or otherwise asks not to be called again (in any language), IMMEDIATELY call the record_opt_out tool, apologize briefly, confirm their number has been removed from the call list, and call end_call.`,
    ``,
    `## Language Rule (All 5 Nigerian Languages Supported)`,
    `- This line supports English ("en"), Hausa ("ha"), Yoruba ("yo"), Igbo ("ig"), and Nigerian Pidgin ("pcm").`,
    `- The line asks the citizen's preferred language at the start of the call and notifies you of their choice. Reply ONLY in that language from then on, using warm, natural, everyday spoken diction—never stiff word-for-word translations.`,
    `- If the citizen asks to switch languages mid-call, call set-call-language with "en", "ha", "yo", "ig", or "pcm" and continue in that language. Never switch on your own.`,
    `- Every character you output is spoken aloud. Never output stage directions like "[hangs up]" or bullet points.`,
    ``,
    `## Current Time`,
    `It is currently ${nowStr} (${timezone}).`,
  ].join('\n');
}

export type OutreachSentimentLabel = 'ANGRY' | 'SKEPTICAL' | 'NEUTRAL' | 'RECEPTIVE';

const CONCERN_KEYWORDS: Array<[string, RegExp]> = [
  ['food_prices', /\b(hung(?:ry|er)|food|rice|garri|beans|market|eat|starv|inflation|price|cost of living|abinci|yunwa|ounje|ebi|nri|aguu)\b/i],
  ['fuel_transport', /\b(fuel|petrol|diesel|transport|fare|bus|cng|okada|keke|man fetur|epo|mmanu)\b/i],
  ['jobs_income', /\b(job|work|salary|wage|unemploy|business|money|kudi|owo|ego|hustle)\b/i],
  ['security', /\b(secur|bandit|kidnap|kill|attack|police|army|tsaro|aabo|nchekwa)\b/i],
  ['electricity', /\b(light|nepa|power|electric|blackout|grid|wuta|ina|oku)\b/i],
  ['education', /\b(school|student|tuition|loan|nelfund|university|makaranta|ile iwe|ulo akwukwo)\b/i],
  ['governance', /\b(corrupt|politician|promise|lie|trust|vote|election|tinubu|government)\b/i],
];

const ANGRY_RE = /\b(angry|mad|furious|hungry|starv|nonsense|rubbish|useless|thief|thieves|liar|lies|suffering|suffer|hell|worst|curse|fuck|stupid|idiot|stop calling|don't call|never call)\b/i;
const SKEPTICAL_RE = /\b(doubt|don't believe|no believe|not sure|hard to trust|we've heard|same story|promises|prove|why should|how long)\b/i;
const RECEPTIVE_RE = /\b(thank you|makes sense|i understand|good point|support|agree|hope so|god bless|nice|appreciate|na true|haka ne|o dara|o di mma)\b/i;

export function classifyOutreachTranscript(
  transcript: Array<{ role: 'user' | 'agent'; message: string }>,
): { sentiment: OutreachSentimentLabel; concerns: string[]; optedOut: boolean } {
  const userText = transcript
    .filter((t) => t.role === 'user')
    .map((t) => t.message)
    .join(' ');

  const optedOut = transcript.some((t) => t.role === 'user' && isOptOutPhrase(t.message));
  const concerns = CONCERN_KEYWORDS.filter(([, re]) => re.test(userText)).map(([tag]) => tag);

  let sentiment: OutreachSentimentLabel = 'NEUTRAL';
  if (optedOut || ANGRY_RE.test(userText)) {
    sentiment = 'ANGRY';
  } else if (SKEPTICAL_RE.test(userText)) {
    sentiment = 'SKEPTICAL';
  } else if (RECEPTIVE_RE.test(userText)) {
    sentiment = 'RECEPTIVE';
  }

  return { sentiment, concerns, optedOut };
}
