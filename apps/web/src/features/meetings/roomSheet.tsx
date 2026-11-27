import { KeyboardEvent, RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { RoomIcon, RoomIconName } from './RoomIcons';

/**
 * Phones: a side panel of the meeting room or canvas (People / Chat, host tools) becomes a
 * full-screen sheet opened from a header button, so the stage or board gets the screen instead
 * of sharing it. Focus moves into the sheet on open and back to the button on close; Esc closes.
 * The panel element takes `className="… room-sheet"` and `{...sheet.sheetProps}`; CSS (≤ 760px)
 * hides it until `data-open` and pins it full screen when open. Wider screens ignore all of this.
 */
export function useRoomSheet(isPhone: boolean) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!isPhone) return;
    if (open) firstRef.current?.focus();
    else if (wasOpen.current) btnRef.current?.focus();
    wasOpen.current = open;
  }, [open, isPhone]);
  const close = useCallback(() => setOpen(false), []);
  const sheetProps = isPhone
    ? {
        role: 'dialog' as const,
        'aria-modal': true,
        'data-open': open ? '' : undefined,
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            close();
          }
        },
      }
    : {};
  return { open, setOpen, close, btnRef, firstRef, sheetProps };
}

export type RoomSheet = ReturnType<typeof useRoomSheet>;

/** Header button that opens the sheet. `text` shows a visible label next to the icon. */
export function SheetButton({
  sheet,
  icon,
  label,
  text,
  badge,
}: {
  sheet: RoomSheet;
  icon: RoomIconName;
  label: string;
  text?: string;
  badge?: number;
}) {
  return (
    <button
      ref={sheet.btnRef}
      type="button"
      className={`room-sheet-btn${text ? ' with-text' : ''}`}
      aria-label={badge ? `${label} (${badge} raised hand${badge === 1 ? '' : 's'})` : label}
      title={label}
      aria-expanded={sheet.open}
      onClick={() => sheet.setOpen(true)}
    >
      <RoomIcon name={icon} size={18} />
      {text && <span>{text}</span>}
      {!!badge && <span className="room-sheet-badge">{badge}</span>}
    </button>
  );
}

export function SheetClose({
  onClose,
  btnRef,
}: {
  onClose: () => void;
  btnRef?: RefObject<HTMLButtonElement>;
}) {
  return (
    <button
      ref={btnRef}
      type="button"
      className="room-sheet-close"
      aria-label="Close panel"
      onClick={onClose}
    >
      <RoomIcon name="close" size={18} />
    </button>
  );
}
