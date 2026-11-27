import { matchScore, NAV } from '../AppShell';

/** The sidebar entry the shell highlights for `path` (most specific match wins). */
const activeFor = (path: string) =>
  NAV.FACULTY.map((i) => ({ label: i.label, score: matchScore(i, path) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)[0]?.label;

describe('faculty sidebar highlight', () => {
  it('a session review screen is under Review, not Sessions', () => {
    expect(activeFor('/faculty/attendance/8ca270b4-32a3-4b45-83f8-263ad1631c37/review')).toBe('Review');
    expect(activeFor('/faculty/review')).toBe('Review');
  });

  it('the summary page and the list stay under Sessions; the new page under Take attendance', () => {
    expect(activeFor('/faculty/attendance/8ca270b4-32a3-4b45-83f8-263ad1631c37')).toBe('Sessions');
    expect(activeFor('/faculty/sessions')).toBe('Sessions');
    expect(activeFor('/faculty/attendance/new')).toBe('Take attendance');
    expect(activeFor('/faculty')).toBe('Home');
  });
});
