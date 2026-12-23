// What the editor's page (ui/write.html, ui/src/write) and the reader's window know of each other. The editor is a
// page of its own shown in a frame of the reader's window, one frame a document (reader/src/78-mine-write.ts): it
// draws and edits, and everything else — the engine, the program's dialogs, the library — it asks of the
// reader through `window.parent.WRITEHOST`. The reader calls the page's own `WRITE` (flush before a tab closes,
// words brought from a book).

/** words brought from a book of the library into a document */
interface WriteQuote {
  /** the lines brought, as plain text */
  lines: string[];
  /** the book's path, the line (as the book's file counts it; -1 = not known) and its key there: a click on the source opens that place */
  path: string;
  i: number;
  k: string;
  /** the source as it is written: "בראשית א, ג" */
  label: string;
}

/** how the editor looks: the reader's theme and the user's choices of the settings */
interface WriteLook {
  /** the theme's CSS variables, by name (`--bg` …) */
  vars: Record<string, string>;
  /** the settings of האשכול שלי ← כתיבה */
  font: string;
  size: number;
  nfont: string;
  /** percent of the main text's size */
  nsize: number;
  /** the width of the written column, cm (0 = the whole pane) */
  width: number;
  /** seconds between a change and its saving */
  saveEvery: number;
  spell: boolean;
}

interface WriteHost {
  call: Engine.Call;
  confirm(msg: string, o?: { ok?: string; cancel?: string; danger?: boolean; title?: string }): Promise<boolean>;
  prompt(msg: string, def?: string, o?: { ok?: string; title?: string }): Promise<string | null>;
  toast(msg: string): void;
  /** an icon of the reader's set, as SVG */
  icon(name: string): string;
  look(): WriteLook;
  /** opens a place of a book of the library, in another tab */
  openPlace(path: string, i: number, k: string): void;
  /** a file of the computer to read: its path, or null */
  pickFile(title: string, exts: string[]): Promise<string | null>;
  /** a place to write a file at: its path, or null */
  saveFile(name: string, ext: string, what: string): Promise<string | null>;
  /** the fonts of the program and of the computer */
  fonts(): Promise<string[]>;
  /** the document's name changed, or it was saved: the tab and the lists follow */
  changed(id: number, title: string): void;
  /** the document was put into the library: the library reads its books again */
  published(id: number): Promise<void>;
  /** prints a page made of this HTML (its own styles inside) */
  print(html: string): void;
  clip(text: string): void;
  /** books of the library by their name */
  bookFind(q: string): Promise<{ path: string; title: string }[]>;
}

/** what the editor's page gives the reader */
interface WritePage {
  /** saves what was not saved yet */
  flush(): Promise<void>;
  /** puts words of a book into the document: at the cursor, or at its end */
  quote(q: WriteQuote, atEnd: boolean): void;
  /** the theme or a setting changed */
  look(): void;
  /** the document's name, for its tab */
  title(): string;
  focus(): void;
  /** opens the find bar with these words */
  find(q: string): void;
}

interface Window {
  WRITEHOST?: WriteHost;
  WRITE?: WritePage;
}
