/// <reference types="vite/client" />
/** Compile-time flag from VITE_DEMO=1: shows "Preview as" demo shortcuts. */
declare const __DEMO__: boolean;

interface Window {
  /** Base URL Excalidraw loads its fonts from (set in main.tsx). */
  EXCALIDRAW_ASSET_PATH?: string | string[];
}
