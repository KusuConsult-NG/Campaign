/** A made-up events document, long enough to be stored in several chunks. Not a record of real events. */
const filler = 'This entry is sample text for the tests, so that the document is long enough to be cut into parts when it is stored.';
const event = (when: string, name: string, where: string) => `- **${when} — ${name}**: ${where}. Organised by the sample events team. ${filler}`;

export const LINEUP_TITLE = 'December Tourism Month 2026 — Plateau State Events Lineup';
export const LINEUP = [
  `# ${LINEUP_TITLE}`,
  'Also known as: ONE PLATEAU FEST, December events, Christmas in Jos, festive season activities, end of year events.',
  '',
  'Sample events for December Tourism Month.',
  '',
  '## Events',
  event('12 November 2026', '2nd Plateau Youth Tourism Roundtable', 'Sample Hall One'),
  event('5 December 2026', 'PRTV Christmas Tree Lighting', 'Sample Studio'),
  event('10 to 12 December 2026', 'Plateau Cultural Carnival', 'Sample Square'),
  event('18 to 31 December 2026', 'Jos Family Christmas Festival', 'Sample Park'),
  event('19 December 2026', 'Jos Food Festival', 'Sample Market, Jos'),
  event('20 December 2026', 'Plateau Unity Lunch', 'Sample Hall Two'),
  event('21 December 2026', 'ONE Movie Fest', 'Sample Cinema'),
  event('22 to 27 December 2026', 'Urban Fest', 'Azi Nyako Youth Centre'),
  event('31 December 2026 to 1 January 2027', 'New Year Crossover and fireworks', 'Sample Bridge'),
  event('March 2027', 'PLAFEST', 'Sample Stadium'),
].join('\n');
