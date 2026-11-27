export type MediaKind = 'camera' | 'microphone' | 'screen';

const LABEL: Record<MediaKind, string> = { camera: 'camera', microphone: 'microphone', screen: 'screen sharing' };

/**
 * Turns a getUserMedia / getDisplayMedia / LiveKit publish failure into what the person should
 * do next. Returns null when nothing went wrong from their point of view (they closed the
 * screen picker). Browsers report OS-level blocks and site-level blocks with the same error
 * name, so the message text decides between "allow it for this site" and "allow it in Windows".
 */
export function mediaErrorMessage(err: unknown, kind: MediaKind, secure = typeof window === 'undefined' || window.isSecureContext): string | null {
  const e = (err ?? {}) as { name?: string; message?: string };
  const name = e.name ?? '';
  const msg = (e.message ?? '').toLowerCase();
  const label = LABEL[kind];

  if (!secure) return 'Camera, microphone and screen sharing only work on https:// or http://localhost. Open NextWave from that address.';
  if (/insufficient permissions|not allowed to publish|cannot publish|permission denied for track/.test(msg))
    return `The host has not allowed your ${label} in this meeting.`;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    const bySystem = msg.includes('by system');
    if (kind === 'screen')
      return bySystem
        ? 'Your computer is blocking screen recording for the browser. Windows: Settings › Privacy & security › Screen recording (or the browser’s screen capture). macOS: System Settings › Privacy & Security › Screen Recording.'
        : null; // the person closed the picker
    return bySystem
      ? `Your computer is blocking the ${label} for the browser. Windows: Settings › Privacy & security › ${kind === 'camera' ? 'Camera' : 'Microphone'} › allow desktop apps.`
      : `The ${label} is blocked for this site. Click the ${label} icon in the address bar, choose Allow, then try again.`;
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError')
    return kind === 'screen' ? 'Nothing to share was found.' : `No ${label} found. Plug one in or check it is turned on.`;
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError')
    return kind === 'screen'
      ? 'The screen could not be captured. Try sharing a single window or tab.'
      : `The ${label} is busy: another app (Zoom, Teams, Camera) or browser tab is using it. Close that and try again.`;
  return `Could not use the ${label}${e.message ? `: ${e.message}` : '.'}`;
}
