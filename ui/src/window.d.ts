// What this page and the reader's window know of each other. The files search is shown in a frame of the reader's
// window (frame.ts), same origin, and the two call a few functions of one another by name.
interface Window {
  /** Tauri's connection to the program; a frame takes the reader's (frame.ts) */
  __TAURI_INTERNALS__?: { invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown> };

  // the reader's own (reader/src), called from this page
  /** opens a file of the search in a tab of the reader (57-search-pane.js) */
  okFileTab?: (file: { path: string; name: string; q: string; pfx: 0 | 1; near: number | '' }, ev?: MouseEvent | KeyboardEvent) => void;
  /** opens a file of the disk as a book of the reader (33-desktop.js) */
  __deskOpenPath?: (path: string) => unknown;
  /** opens the reader's settings at a section (39-settings.js) */
  openSettings?: (section: string[]) => void;

  // this page's own, called by the reader
  /** starts the OCR of the scanned files (the reader's settings ← קבצים סרוקים, in a hidden frame: 61-files-ocr.ts) */
  __okRunOcr?: () => void;
  /** how far the OCR is: the file in turn of how many, and its page; `note` = the last word of a run that ended
      (or had nothing to do), which the reader tells the user */
  __okOcrState?: () => { running: boolean; n: number; total: number; file: string; page: string; note: string };
  /** stops the OCR after the page in hand */
  __okOcrStop?: () => void;
  /** searches for words (the reader's search panel) */
  okFilesSearch?: (q: string) => void;
}

/** PDF.js, where its viewer looks for it (preview.ts puts it there once it is loaded) */
declare var pdfjsLib: typeof import('pdfjs-dist') | undefined;
