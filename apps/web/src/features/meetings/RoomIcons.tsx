import type { ReactNode } from 'react';

/** Stroke icons for the meeting room controls. Inline SVG, so no icon library is needed. */
const PATHS = {
  mic: (
    <>
      <rect x="9" y="2.5" width="6" height="11.5" rx="3" />
      <path d="M5 10.5v.5a7 7 0 0 0 14 0v-.5M12 18v3.5M8.5 21.5h7" />
    </>
  ),
  micOff: (
    <>
      <path d="M15 9.5V5.5a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 4.6 2.5" />
      <path d="M19 10.5v.5a7 7 0 0 1-1.1 3.8M5 10.5v.5a7 7 0 0 0 11 5.7M12 18v3.5M8.5 21.5h7M3 3l18 18" />
    </>
  ),
  cam: (
    <>
      <rect x="2.5" y="6" width="13" height="12" rx="2.5" />
      <path d="M15.5 10.5l6-3.5v10l-6-3.5" />
    </>
  ),
  camOff: (
    <>
      <path d="M8 6h5a2.5 2.5 0 0 1 2.5 2.5V12M15.5 15.5A2.5 2.5 0 0 1 13 18H5a2.5 2.5 0 0 1-2.5-2.5v-7A2.5 2.5 0 0 1 4.5 6" />
      <path d="M15.5 10.5l6-3.5v10l-3.2-1.9M3 3l18 18" />
    </>
  ),
  screen: (
    <>
      <rect x="2.5" y="4" width="19" height="13" rx="2" />
      <path d="M8.5 21h7M12 17v4M12 13.5V8M9.5 10.5L12 8l2.5 2.5" />
    </>
  ),
  screenOff: (
    <>
      <rect x="2.5" y="4" width="19" height="13" rx="2" />
      <path d="M8.5 21h7M12 17v4M9.5 8l5 5M14.5 8l-5 5" />
    </>
  ),
  canvas: <path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3zM14.5 7.5l2 2M13 20h7" />,
  muteAll: (
    <>
      <path d="M11 5L6.5 9H3v6h3.5L11 19V5z" />
      <path d="M16 9.5l5 5M21 9.5l-5 5" />
    </>
  ),
  unmuteAll: (
    <>
      <path d="M11 5L6.5 9H3v6h3.5L11 19V5z" />
      <path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" />
    </>
  ),
  attendance: (
    <>
      <rect x="5" y="4" width="14" height="17.5" rx="2" />
      <path d="M9 2.5h6v3.5H9zM9 13.5l2.2 2.2L15.5 11" />
    </>
  ),
  endCall: (
    <path d="M2.5 14.5c5.2-5 13.8-5 19 0l-2.6 2.6-3.4-1.6v-2.8a11 11 0 0 0-7 0v2.8l-3.4 1.6z" />
  ),
  hand: (
    <path d="M7.5 12V5.5a1.5 1.5 0 0 1 3 0V11M10.5 10V4a1.5 1.5 0 0 1 3 0v6.5M13.5 10.5V5.5a1.5 1.5 0 0 1 3 0V12M16.5 12V8.5a1.5 1.5 0 0 1 3 0V14a7.5 7.5 0 0 1-7.5 7.5h-.6a6 6 0 0 1-4.8-2.4L3.4 15.6a1.5 1.5 0 0 1 2.4-1.8L7.5 16" />
  ),
  chat: <path d="M20.5 12a8.5 8.5 0 0 1-12.4 7.6L3.5 21l1.4-4.4A8.5 8.5 0 1 1 20.5 12z" />,
  leave: <path d="M9.5 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4.5M16 16.5l4.5-4.5L16 7.5M20.5 12H9" />,
  people: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20.5a6.5 6.5 0 0 1 13 0M15.5 4.6a3.5 3.5 0 0 1 0 6.8M17.5 14.3a6.5 6.5 0 0 1 4 6.2" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  activity: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  send: <path d="M21 3L10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5 21 3z" />,
} satisfies Record<string, ReactNode>;

export type RoomIconName = keyof typeof PATHS;

export function RoomIcon({ name, size = 18 }: { name: RoomIconName; size?: number }) {
  return (
    <svg
      className="room-ico"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

/**
 * Content of a room control button: icon plus label. On phones the label is visually hidden
 * (CSS `.ctl-label`) and the button keeps it as its accessible name, so screen readers still
 * hear "Mic off", "Share screen" and so on.
 */
export function Ctl({ icon, label }: { icon: RoomIconName; label: string }) {
  return (
    <>
      <RoomIcon name={icon} />
      <span className="ctl-label">{label}</span>
    </>
  );
}
