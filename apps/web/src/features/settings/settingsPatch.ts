import type { SettingsResponse, SettingsUpdate } from '@nextwave/shared';

/**
 * Settings are saved one changed key at a time (PUT /me/settings merges partial objects).
 * Sending the whole `notifyPrefs` object made two quick toggles overwrite each other: the
 * second request carried the first toggle's old value.
 */
export type SettingsPatch = SettingsUpdate;

const NESTED = ['notifyPrefs', 'facultyDefaults'] as const;
const FLAT = ['quietEnabled', 'quietStart', 'quietEnd'] as const;

/** The settings as they will be once the server has merged `patch` (optimistic cache value). */
export function applySettingsPatch(cur: SettingsResponse, patch: SettingsPatch): SettingsResponse {
  const next: SettingsResponse = {
    ...cur,
    notifyPrefs: { ...cur.notifyPrefs, ...definedOnly(patch.notifyPrefs) },
    facultyDefaults: { ...cur.facultyDefaults, ...definedOnly(patch.facultyDefaults) },
  };
  if (patch.quietEnabled !== undefined) next.quietEnabled = patch.quietEnabled;
  if (patch.quietStart !== undefined) next.quietStart = patch.quietStart;
  if (patch.quietEnd !== undefined) next.quietEnd = patch.quietEnd;
  return next;
}

/**
 * Undo a failed save: put back only the keys that patch touched, taken from `before` (the
 * settings when it was applied). Other keys keep their current value, so a second toggle
 * made in the meantime is not thrown away with the failed one.
 */
export function revertSettingsPatch(cur: SettingsResponse, before: SettingsResponse, patch: SettingsPatch): SettingsResponse {
  const next = { ...cur, notifyPrefs: { ...cur.notifyPrefs }, facultyDefaults: { ...cur.facultyDefaults } };
  for (const group of NESTED) {
    const target = next[group] as Record<string, unknown>;
    const source = before[group] as Record<string, unknown>;
    for (const key of Object.keys(definedOnly(patch[group]))) target[key] = source[key];
  }
  for (const key of FLAT) if (patch[key] !== undefined) (next as Record<string, unknown>)[key] = before[key];
  return next;
}

function definedOnly<T extends object>(o: T | undefined): Partial<T> {
  return Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;
}
