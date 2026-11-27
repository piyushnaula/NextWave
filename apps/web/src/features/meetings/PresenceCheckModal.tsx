import type { PresencePrompt } from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMe } from '../../app/auth';
import { emitAck } from '../../lib/socket';
import { useCountdown } from './attendanceApi';

const RING = 2 * Math.PI * 56;

/** A short beep + title flash so a student in another tab notices (best effort, no permission needed). */
function nudge() {
  try {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx) {
      const ctx = new Ctx();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.value = 0.08;
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.25);
      o.onended = () => void ctx.close();
    }
    navigator.vibrate?.(200);
  } catch {
    /* sound is a nicety; the modal is what matters */
  }
}

/** PresenceCheck — "Are you here?" with a server deadline; not dismissible while waiting. */
export function PresenceCheckModal({
  prompt,
  onClose,
}: {
  prompt: PresencePrompt;
  onClose: () => void;
}) {
  const me = useMe();
  const [state, setState] = useState<'wait' | 'sending' | 'done' | 'missed'>(
    prompt.answered ? 'done' : 'wait',
  );
  const [took, setTook] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const left = useCountdown(prompt.deadlineAt, prompt.serverNow);
  const total = Math.max(
    1,
    Math.round(
      (new Date(prompt.deadlineAt).getTime() - new Date(prompt.startedAt).getTime()) / 1000,
    ),
  );
  const button = useRef<HTMLButtonElement>(null);

  const waiting = state === 'wait' || state === 'sending';
  useEffect(() => {
    button.current?.focus();
    if (document.hidden) nudge();
  }, [prompt.checkId]);

  // Flash the tab title only while waiting and while the tab is in the background.
  useEffect(() => {
    if (!waiting) return;
    const title = document.title;
    let on = false;
    let t: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (t) clearInterval(t);
      t = null;
      document.title = title;
    };
    const sync = () => {
      if (!document.hidden) return stop();
      t ??= setInterval(() => (document.title = (on = !on) ? '● Are you here?' : title), 1000);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      stop();
    };
  }, [waiting, prompt.checkId]);

  useEffect(() => {
    if (state === 'wait' && left === 0) setState('missed');
  }, [left, state]);

  const here = () => {
    setState('sending');
    setError(null);
    emitAck<{ latencyMs: number }>(Ev.meetingPresenceOk, {
      meetingId: prompt.meetingId,
      checkId: prompt.checkId,
    })
      .then((r) => {
        setTook(Math.max(1, Math.round(r.latencyMs / 1000)));
        setState('done');
      })
      .catch((e: Error & { code?: string }) => {
        if (e.code === 'CHECK_CLOSED') return setState('missed');
        setError(e.message);
        setState('wait');
      });
  };

  return createPortal(
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        background: 'rgba(21,22,28,.55)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pc-title"
        className="dlg modal"
        style={{ width: '100%', maxWidth: 440, padding: 28, textAlign: 'center' }}
      >
        {(state === 'wait' || state === 'sending') && (
          <>
            <div className="label">Presence check · from your teacher</div>
            <h2 id="pc-title" style={{ fontSize: 'var(--fs-dialog-title)', fontWeight: 600, marginTop: 6 }}>
              Are you <span className="hl">here?</span>
            </h2>
            <div
              style={{ position: 'relative', width: 132, height: 132, margin: '18px auto' }}
              aria-live="polite"
            >
              <svg
                width="132"
                height="132"
                viewBox="0 0 132 132"
                aria-hidden="true"
                style={{ transform: 'rotate(-90deg)' }}
              >
                <circle
                  cx="66"
                  cy="66"
                  r="56"
                  fill="none"
                  stroke="rgba(21,22,28,.12)"
                  strokeWidth="10"
                />
                <circle
                  cx="66"
                  cy="66"
                  r="56"
                  fill="none"
                  stroke="var(--ink)"
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={RING}
                  strokeDashoffset={RING * (1 - left / total)}
                  style={{ transition: 'stroke-dashoffset 1s linear' }}
                />
              </svg>
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'grid',
                  placeItems: 'center',
                  alignContent: 'center',
                }}
              >
                <span className="num" style={{ fontSize: '2.25rem' }}>
                  {left}
                </span>
                <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                  seconds
                </span>
              </div>
            </div>
            <button
              ref={button}
              type="button"
              className="btn btn-m"
              disabled={state === 'sending'}
              onClick={here}
              style={{ width: '100%', height: 58, fontSize: '1.125rem' }}
            >
              I’m here
            </button>
            {error && (
              <p className="callout bad" role="alert" style={{ marginTop: 10, fontSize: 'var(--fs-sm)' }}>
                {error}
              </p>
            )}
            <p className="muted" style={{ fontSize: 'var(--fs-sm)', marginTop: 12 }}>
              Being in the call is not enough — this shows you are at your screen. If you miss it,
              your teacher decides.
            </p>
          </>
        )}
        {state === 'done' && (
          <>
            <div
              style={{
                width: 84,
                height: 84,
                margin: '0 auto',
                borderRadius: 18,
                border: '2px solid var(--ink)',
                background: 'var(--lime)',
                display: 'grid',
                placeItems: 'center',
                fontSize: '2.5rem',
              }}
              aria-hidden="true"
            >
              ✓
            </div>
            <h2 id="pc-title" style={{ fontSize: 'var(--fs-dialog-title)', fontWeight: 600, marginTop: 14 }}>
              Thanks, {me.name.replace(/^(dr|prof|mr|ms|mrs)\.?\s+/i, '').split(/\s+/)[0]}.
            </h2>
            <p className="muted" style={{ marginTop: 6 }}>
              {took != null
                ? `Answered in ${took} s. Back to class.`
                : 'You already answered. Back to class.'}
            </p>
            <button type="button" className="btn" style={{ marginTop: 16 }} onClick={onClose}>
              Close
            </button>
          </>
        )}
        {state === 'missed' && (
          <>
            <h2 id="pc-title" style={{ fontSize: 'var(--fs-dialog-title)', fontWeight: 600 }}>
              Time is up.
            </h2>
            <p className="muted" style={{ marginTop: 6 }}>
              You are marked “needs review”. Your teacher will decide, or you can appeal later.
            </p>
            <button type="button" className="btn" style={{ marginTop: 16 }} onClick={onClose}>
              Close
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
