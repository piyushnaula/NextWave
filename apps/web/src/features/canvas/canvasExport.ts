import { exportToBlob, exportToSvg } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

export type ExportKind = 'png' | 'svg' | 'pdf';

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** File-safe name from the meeting title: "DBMS · Normalization" → "dbms-normalization". */
export const fileBase = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'canvas';

/**
 * Exports what is on the board now (erased items excluded). PDF goes through the browser's print
 * dialog ("Save as PDF") so we do not ship a PDF library for one button.
 * Returns false when the board is empty.
 */
export async function exportBoard(
  api: ExcalidrawImperativeAPI,
  kind: ExportKind,
  title: string,
): Promise<boolean> {
  return exportElements(
    api.getSceneElements(),
    kind,
    title,
    { ...api.getAppState() },
    api.getFiles(),
  );
}

type Elements = Parameters<typeof exportToSvg>[0]['elements'];

/** Same as `exportBoard` for a plain element list (the after-class pack's final board). */
export async function exportElements(
  list: readonly unknown[],
  kind: ExportKind,
  title: string,
  baseState: Record<string, unknown> = {},
  files: Parameters<typeof exportToSvg>[0]['files'] = {},
): Promise<boolean> {
  const elements = (list as Elements).filter(
    (e: { isDeleted: boolean }) => !e.isDeleted,
  ) as Elements;
  if (!elements.length) return false;
  const appState = {
    ...baseState,
    exportBackground: true,
    viewBackgroundColor: '#fffefb',
    exportWithDarkMode: false,
  };
  const base = fileBase(title);
  if (kind === 'png') {
    download(
      await exportToBlob({ elements, appState, files, mimeType: 'image/png', exportPadding: 24 }),
      `${base}.png`,
    );
    return true;
  }
  const svg = await exportToSvg({ elements, appState, files, exportPadding: 24 });
  if (kind === 'svg') {
    download(new Blob([svg.outerHTML], { type: 'image/svg+xml' }), `${base}.svg`);
    return true;
  }
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(
    '<!doctype html><title></title><style>@page{margin:12mm}body{margin:0}svg{width:100%;height:auto}</style><body></body>',
  );
  doc.close();
  doc.title = title;
  doc.body.appendChild(doc.importNode(svg, true));
  frame.contentWindow!.focus();
  frame.contentWindow!.print();
  setTimeout(() => frame.remove(), 60_000);
  return true;
}
