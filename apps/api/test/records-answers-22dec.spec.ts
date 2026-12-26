/**
 * The calls of 22 Dec 2026, 11:00 to 15:00: the same question was answered on one call and "I don't have that
 * information" on the next. Every question here was asked by a caller, as recognition wrote it.
 */
import { searchTrackedProjects } from '../src/agent-tools/project-search';
import { loadPlateauMdas, searchPlateauMda } from '../src/agent-tools/mda-search';
import { normalizePlateauSearchQuery, plateauLgaFact } from '../src/agent-tools/plateau-locations';

describe('Local Government names as phone recognition writes them', () => {

  it.each([
    ['projects in Jos East local government', 'projects in Jos East local government'],
    ['a village just south of Mangu', 'a village just south of Mangu'],
    ['the price of a mango', 'the price of a mango'],
    ['I just want the road projects', 'I just want the road projects'],
  ])('left alone: %s', (said, same) => expect(normalizePlateauSearchQuery(said)).toBe(same));
});

describe('projects of one agency', () => {
  const agencies = (q: string) => [...new Set((searchTrackedProjects(q, { limit: 200 })?.top ?? []).map((p) => p.agency))];

  it.each(['Who heads the Roads Maintenance Agency?', 'Who is the general manager of the road maintenance agency?', 'where is the office of the Plateau Specialist Hospital'])(
    'who runs an agency, or where it is, is not a question about its projects: %s',
    (q) => expect(searchTrackedProjects(q)).toBeNull(),
  );
});

describe('a question that only mentions Plateau State is not about the Ministry of Justice', () => {
  it.each(['who is the first lady of Plateau State', 'what is the current Plateau State government budget', 'How many hotels are in Plateau State'])('%s', (q) =>
    expect(searchPlateauMda(q)).toBeNull(),
  );
  it('no office answers to a name every office shares', () => {
    const shared = loadPlateauMdas().flatMap((m) => m.aliases.filter((a) => /^(plateau|plateau state|jos|state|government|ministry|agency|board)$/.test(a)).map((a) => `${m.acronym}: ${a}`));
    expect(shared).toEqual([]);
  });
});

describe('the 17 Local Government Areas', () => {
  it.each(['Who is the chairman of Shendam local government?', 'how many projects are in Mangu local government', 'how many wards are in Jos North local government', 'where is the local government office', 'how many local government chairmen are women'])(
    'not that question: %s',
    (q) => expect(plateauLgaFact(q)).toBeNull(),
  );
});
