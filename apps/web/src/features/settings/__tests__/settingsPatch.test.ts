import { DEFAULT_FACULTY_DEFAULTS, DEFAULT_NOTIFY_PREFS, type SettingsResponse } from '@nextwave/shared';
import { applySettingsPatch, revertSettingsPatch } from '../settingsPatch';

const base: SettingsResponse = {
  notifyPrefs: { ...DEFAULT_NOTIFY_PREFS },
  quietEnabled: true,
  quietStart: '22:00',
  quietEnd: '07:00',
  facultyDefaults: { ...DEFAULT_FACULTY_DEFAULTS },
};

describe('settings patches', () => {
  it('two quick toggles both survive (each patch carries one key)', () => {
    const a = applySettingsPatch(base, { notifyPrefs: { chat: false } });
    const b = applySettingsPatch(a, { notifyPrefs: { announcements: false } });
    expect(b.notifyPrefs.chat).toBe(false);
    expect(b.notifyPrefs.announcements).toBe(false);
    expect(b.notifyPrefs.lowAttendance).toBe(true);
    expect(base.notifyPrefs.chat).toBe(true); // input not mutated
  });

  it('a patch leaves the other groups alone', () => {
    const next = applySettingsPatch(base, { quietStart: '23:30' });
    expect(next.quietStart).toBe('23:30');
    expect(next.quietEnd).toBe('07:00');
    expect(next.notifyPrefs).toEqual(base.notifyPrefs);
    expect(next.facultyDefaults).toEqual(base.facultyDefaults);
  });

  it('rollback of a failed toggle keeps a later toggle that is still in flight', () => {
    const first = { notifyPrefs: { chat: false } };
    const afterFirst = applySettingsPatch(base, first);
    const afterSecond = applySettingsPatch(afterFirst, { notifyPrefs: { announcements: false } });
    const rolledBack = revertSettingsPatch(afterSecond, base, first);
    expect(rolledBack.notifyPrefs.chat).toBe(true);
    expect(rolledBack.notifyPrefs.announcements).toBe(false);
  });

  it('rollback restores flat keys and faculty defaults', () => {
    const patch = { quietEnd: '06:00', facultyDefaults: { notePresets: ['Only one'] } };
    const applied = applySettingsPatch(base, patch);
    expect(applied.facultyDefaults.notePresets).toEqual(['Only one']);
    expect(revertSettingsPatch(applied, base, patch)).toEqual(base);
  });
});
