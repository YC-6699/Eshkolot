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
  /** the actions pinned to the quick access strip, in their order (null = the usual ones), and where the strip stands */
  quick: string[] | null;
  quickAt: 'top' | 'bottom' | 'both';
}

interface WriteHost {
  /** the program's name */
  appName: string;
  call: Engine.Call;
  confirm(msg: string, o?: { ok?: string; cancel?: string; danger?: boolean; title?: string }): Promise<boolean>;
  prompt(msg: string, def?: string, o?: { ok?: string; title?: string }): Promise<string | null>;
  toast(msg: string): void;
  /** an icon of the reader's set, as SVG */
  icon(name: string): string;
  look(): WriteLook;
  /** the user pinned an action to the quick access strip, or took one off: the settings keep the list */
  setQuick(ids: string[]): void;
  /** opens a place of a book of the library, in another tab */
  openPlace(path: string, i: number, k: string): void;
  /** a file of the computer to read: its path, or null */
  pickFile(title: string, exts: string[]): Promise<string | null>;
  /** a place to write a file at: its path, or null */
  saveFile(name: string, ext: string, what: string): Promise<string | null>;
  /** the fonts that come with the program: there at once, while the computer's are still being read */
  ownFonts: string[];
  /** the fonts of the program and of the computer */
  fonts(): Promise<string[]>;
  /** the document's name changed, or it was saved: the tab and the lists follow */
  changed(id: number, title: string): void;
  /** the document as a Word file, at a place the user chooses (the page saved what was not saved, first) */
  word(id: number, title: string): Promise<void>;
  /** the document as a library file, to give to someone else: whoever adds it has the book, with the texts written on it */
  pack(id: number, title: string): Promise<void>;
  /** the document as a file of its own (`.eshkolot`), which follows it: what became of the file, saving it at a place the
   *  user chooses, writing it now, leaving it, showing it in its folder, and choosing when it was changed elsewhere */
  file: {
    state(id: number): Promise<Engine.MineFile | null>;
    save(id: number, title: string): Promise<void>;
    sync(id: number): Promise<void>;
    off(id: number): Promise<void>;
    show(path: string): void;
    choose(path: string): Promise<void>;
  };
  /** the document as a book of the library (again: the book there is made anew), and whether it stands there now */
  publish(id: number): Promise<void>;
  shown(id: number): boolean;
  /** the document's pages, as they were set (`css` is their own, everything under `.wpg`; `w`, `h` = the paper, mm): to the printer, or into a PDF file */
  pages(how: 'print' | 'pdf', o: { title: string; w: number; h: number; css: string; html: string }): Promise<void>;
  clip(text: string): void;
  /** may these words (HTML) of the limited book the document is on be copied? They are counted; the user is told when not */
  limit(id: number, html: string): Promise<boolean>;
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
  /** what became of the document's own file changed (WriteHost.file): the pane that shows it is drawn again */
  file(): void;
  /** the document's name, for its tab */
  title(): string;
  focus(): void;
  /** shows the document on its pages, from which it is printed */
  pages(): void;
  /** opens the find bar with these words */
  find(q: string): void;
}

interface Window {
  WRITEHOST?: WriteHost;
  WRITE?: WritePage;
}
