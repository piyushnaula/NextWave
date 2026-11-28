import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** Accessible modal: focus trap-lite (focus first control, restore on close), Esc to close, dim overlay. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  width = 480,
  labelledBy,
  dismissible = true,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  width?: number;
  labelledBy?: string;
  /**
   * false = Escape and a click on the backdrop do nothing; the dialog closes only through its
   * own buttons. For content that cannot be shown again (a one-time temporary password).
   */
  dismissible?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Latest onClose without making it an effect dependency. Callers often pass an inline
  // arrow; if the effect re-ran on every parent render (the meeting room ticks each second),
  // its cleanup/setup would move focus out of the dialog and close any open <select> menu.
  const onCloseRef = useRef(onClose);
  // Same for `dismissible`: read at key press time, so toggling it never re-runs the effect.
  const dismissibleRef = useRef(dismissible);
  useEffect(() => {
    onCloseRef.current = onClose;
    dismissibleRef.current = dismissible;
  });
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => ref.current?.querySelector<HTMLElement>('input,textarea,select,button,[href]')?.focus(), 0);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && dismissibleRef.current && onCloseRef.current();
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div
      onMouseDown={(e) => e.target === e.currentTarget && dismissible && onClose()}
      style={{ position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(21,22,28,.55)', display: 'grid', placeItems: 'center', padding: 16 }}
    >
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={labelledBy} className="dlg modal" style={{ width: '100%', maxWidth: width, padding: 24, maxHeight: '90vh', overflow: 'auto' }}>
        {title && (
          <h2 id={labelledBy} style={{ fontSize: 'var(--fs-dialog-title)', marginBottom: 12 }}>
            {title}
          </h2>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Promise-based confirm for destructive actions (06-ui-decisions #29). */
interface ConfirmOpts {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
}
type ConfirmFn = (opts: ConfirmOpts) => Promise<boolean>;

interface Toast {
  id: number;
  text: ReactNode;
  tone: 'ok' | 'bad' | 'info';
}
interface OverlayCtx {
  confirm: ConfirmFn;
  toast: (text: ReactNode, tone?: Toast['tone']) => void;
}
const Ctx = createContext<OverlayCtx | null>(null);

export function OverlayProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const idRef = useRef(0);

  const confirm = useCallback<ConfirmFn>((opts) => new Promise((resolve) => setPending({ ...opts, resolve })), []);
  const toast = useCallback((text: ReactNode, tone: Toast['tone'] = 'ok') => {
    const id = ++idRef.current;
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);
  const close = (v: boolean) => {
    pending?.resolve(v);
    setPending(null);
  };

  return (
    <Ctx.Provider value={{ confirm, toast }}>
      {children}
      <Dialog open={!!pending} onClose={() => close(false)} title={pending?.title} labelledBy="confirm-title" width={440}>
        {pending?.body && <div style={{ color: 'var(--ink-2)', marginBottom: 20 }}>{pending.body}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-g" onClick={() => close(false)}>
            Cancel
          </button>
          <button type="button" className={`btn ${pending?.danger ? 'btn-d' : 'btn-p'}`} onClick={() => close(true)}>
            {pending?.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </Dialog>
      {createPortal(
        <div aria-live="polite" style={{ position: 'fixed', left: '50%', bottom: 20, transform: 'translateX(-50%)', zIndex: 60, display: 'flex', flexDirection: 'column', gap: 8, width: 'min(92vw, 460px)' }}>
          {toasts.map((t) => (
            <div
              key={t.id}
              className="toast"
              role="status"
              style={{
                border: '2px solid var(--ink)',
                borderRadius: 14,
                boxShadow: 'var(--shadow)',
                padding: '12px 16px',
                fontWeight: 600,
                fontSize: '0.875rem',
                background: t.tone === 'bad' ? 'var(--danger-bg)' : t.tone === 'info' ? '#fff' : 'var(--lime)',
                color: t.tone === 'bad' ? 'var(--danger)' : 'var(--ink)',
              }}
            >
              {t.text}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </Ctx.Provider>
  );
}

export function useOverlay(): OverlayCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useOverlay outside OverlayProvider');
  return c;
}
