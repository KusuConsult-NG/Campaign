/**
 * An opening and a persona for the contact-centre tests. The live ones came from
 * the State's own files, which this project does not hold.
 */
export const STATE_WELCOME_MESSAGE =
  '<governor>{greeting}, and welcome to our citizen contact line. Our virtual assistant will help you now.</governor> <break time="1.0s" /> ' +
  "I'm {name}, the virtual assistant with the Ministry of Information. To help us resolve your issue and follow up with you, this call is being recorded " +
  'and your personal details will be logged into our citizen support system. May I have your full name and where you are calling from?';

export const STATE_PERSONA_PROMPT =
  'You are {{representative_name}}, the official AI virtual assistant of the citizen contact line.\n' +
  'Follow the Standard Operating Script (Phases 1 to 10) in the system prompt, ONE question at a time.\n' +
  'NEVER use the <governor> voice tag in your replies.\n' +
  'When asked if you are an AI, answer honestly.';
