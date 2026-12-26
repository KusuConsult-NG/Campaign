import {
  loadPlateauLgaLeadership,
  loadPlateauLocations,
  lookupLgaLeadership,
  normalizePlateauSearchQuery,
  resolvePlateauLocation,
} from '../src/agent-tools/plateau-locations';
import { loadTrackedProjects, searchTrackedProjects } from '../src/agent-tools/project-search';
import { loadPlateauMdas, searchPlateauMda } from '../src/agent-tools/mda-search';
import { prefetchMatchesToolQuery } from '../src/voice-local/voice-session';


describe('Smart 2023-present government project search', () => {

  it('normalizes phone-ASR mishearings (Pigda/DG of Pidgin/Datang/Pampa) before knowledge lookup', () => {
    expect(normalizePlateauSearchQuery('Who is the DG of Pigda?')).toBe('Who is the DG of PICTDA?');
    expect(normalizePlateauSearchQuery('Who is the DG of Pidgin?')).toBe('Who is the DG of PICTDA?');
    expect(normalizePlateauSearchQuery('Who is Datang in government?')).toBe('Who is Datong in government?');
    expect(normalizePlateauSearchQuery('Projects in Pampa')).toBe("Projects in Qua'an Pan");
  });

  it('matches overlapping in-flight prefetch queries so slow vector searches are reused rather than duplicated', () => {
    expect(prefetchMatchesToolQuery('What events are happening in December in Plateau State?', 'December events Plateau State')).toBe(true);
    expect(prefetchMatchesToolQuery('How do I get a building permit in Jos?', 'building permit JMDB Jos')).toBe(true);
    expect(prefetchMatchesToolQuery('Who is the Commissioner for Health?', 'December Tourism Month events')).toBe(false);
  });
});

describe('Market questions name the market the state built', () => {

  it.each([
    'What is the price of maize in Bukuru market?',
    'Is Terminus market open on Sunday?',
    'When is Mangu market day?',
    'I want to buy shop in Kugiya market',
    'Jos Main Market Authority phone number',
    'Where is Kugiya market?',
    'Who is the chairman of Jos Main Market Authority?',
    'Which market sells cheap rice?',
    'The market in my area is dirty',
  ])('%s is not a project question', (q) => {
    expect(searchTrackedProjects(q)).toBeNull();
  });
});

describe('Several local governments named in one question', () => {
  // 24 Dec 2026: "projects in Langtang North" was taken as its town, Langtang, and left out its two roads.
  it('each of the 17 asked for alone, and beside any other, is answered whole, with every project of its own (more than 15 are summed up)', () => {
    const lgas = loadPlateauLocations().lgas.map((l) => l.name);
    for (const a of lgas) {
      const r = searchTrackedProjects(`Which projects are in ${a}?`)!;
      expect(r.summary).toMatch(new RegExp(`^Found \\d+ tracked government projects in ${a} LGA`));
      const own = Number(/^Found (\d+)/.exec(r.summary)![1]) > 15 ? [] : loadTrackedProjects().filter((p) => p.lgas.length === 1 && p.lgas[0] === a);
      for (const p of own) {
        expect(r.summary).toContain(p.title.replace(/\s+/g, ' ').trim().slice(0, 30));
      }
      for (const b of lgas.filter((x) => x !== a)) {
        const both = searchTrackedProjects(`projects in ${a} and ${b}`)!.summary;
        expect(both).toContain(`in ${a} LGA`);
        expect(both).toContain(`in ${b} LGA`);
      }
    }
  });
  it('newest first for each of the 17: a word of the area\'s own name is not a project asked for by name', () => {
    for (const { name } of loadPlateauLocations().lgas) {
      const own = searchTrackedProjects(`Which projects are in ${name}?`)!.top.filter((p) => !p.isStatewide && p.lgas.length <= 4).map((p) => p.year ?? 0);
      expect({ name, years: own }).toEqual({ name, years: [...own].sort((a, b) => b - a) });
    }
  });
});

describe('"Interventions" asks for projects when it says of what kind', () => {
  it('leaves what the project records do not cover to the documents', () => {
    expect(searchTrackedProjects('civil service reform interventions by the state government')).toBeNull();
  });
});
