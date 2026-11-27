import { CaptureUpdateAction, Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { withUsableIndex } from '@nextwave/shared';
import { useEffect, useMemo, useRef, useState } from 'react';

/**
 * Read-only board for the after-class pack: shows exactly the elements visible at the current
 * replay step. Lazy-loaded (Excalidraw only downloads when a recap is opened).
 */
export default function RecapReplay({
  elements,
  visible,
}: {
  elements: Record<string, unknown>[];
  visible: ReadonlySet<string>;
}) {
  // State, not a ref: Excalidraw hands the API over after mount, and framing must run then.
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const fitted = useRef(false);
  const shown = useMemo(
    () =>
      elements
        .filter((e) => visible.has(String(e.id)))
        // A malformed z-order key makes Excalidraw throw on load; null lets it regenerate one.
        .map((e) => withUsableIndex(structuredClone(e))),
    [elements, visible],
  );

  useEffect(() => {
    const a = api;
    if (!a) return;
    a.updateScene({ elements: shown as never, captureUpdate: CaptureUpdateAction.NEVER });
    // Frame the whole final board once, so the camera does not jump while it plays.
    if (!fitted.current && elements.length) {
      // After Excalidraw has measured its container (on the first frame it is still 0 × 0).
      const t = setTimeout(() => {
        fitted.current = true;
        a.scrollToContent(elements as never, { fitToContent: true, animate: false });
      }, 120);
      return () => clearTimeout(t);
    }
  }, [api, shown, elements]);

  return (
    <div className="cv-board cv-replay" style={{ height: '100%', width: '100%' }}>
      <Excalidraw
        excalidrawAPI={setApi}
        initialData={{ elements: shown as never, appState: { viewBackgroundColor: '#fffefb' } }}
        viewModeEnabled
        zenModeEnabled
        UIOptions={{
          canvasActions: {
            loadScene: false,
            saveToActiveFile: false,
            export: false,
            saveAsImage: false,
            clearCanvas: false,
            changeViewBackgroundColor: false,
            toggleTheme: false,
          },
        }}
      />
    </div>
  );
}
