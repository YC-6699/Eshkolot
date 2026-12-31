// The reader's shared things, said as types where their plain-JS declaration cannot say them (the languages plan,
// stage 3, "the middle way": the owner's decision, Dec 2026). The parts of the reader stay plain JS; what they all
// share has its type here, and the JS declaration names it in a JSDoc comment (`/** @type {Reader.Settings} */ let S`).
// A type here that has no `[key: string]` line is CLOSED: a field it does not name is an error in every part of the
// reader ("Property 'x' does not exist on type 'Settings'"), and `npm run types` always holds an error that names one
// of these types. So a new setting, or a new field of a shared thing, is first written here, with its type and a line
// saying what it is.
declare namespace Reader {
  /** A place in the program, as the address names it and a tab keeps it: `p` a book's path, `u` the unit (chapter), `k`
      the passage chosen, `m` the view, `pg` a PDF's page … and a tool's own key (`yk`, `cal`, `calc`, `mikdash`,
      `gars`: the keys of `TABVIEWS`). Open by its nature: every view and tool adds its own parameters. */
  interface Place {
    /** the book's path in the library */
    p?: string;
    [key: string]: any;
  }
  /** A tab: the place it shows, its name, and the places it can go back and forward to (10-navigation.js, 59-tabs.js). */
  interface Tab {
    params: Place;
    title?: string;
    back?: Place[];
    fwd?: Place[];
    /** where the tab was scrolled to when it was left (86-tab-place.js) */
    view?: any;
    /** its colour, a name of TAB_COLORS (59-tabs-more.ts) */
    color?: string;
    /** pinned: first in the row, small, left by "close all"; Ctrl+W closes it at a second press (59-tabs-more.ts) */
    pin?: boolean;
    /** the size of a PDF's pages in this tab, as `Settings.pdfZoom` (36-pdf-viewer.js): each tab has its own */
    pz?: string | number;
    /** the document (its path) that `pz` was set in: another document shown in the tab begins at its own kept size */
    pzb?: string;
    /** how a PDF's pages are laid out in this tab (one page or two, the cover alone, the order, gaps): each tab has its own;
        `Settings.pdfv` holds the last chosen, which a new tab begins with (pdfLay, 36-pdf-viewer.js) */
    pl?: PdfLay;
    /** the size of the text's letters in this tab, in pixels, once it was changed inside the tab (the pinch, Ctrl + the
        wheel, + and −): each tab has its own, the settings' size is where a tab begins (81-book-view.js) */
    fs?: number;
    /** the same for the commentaries' letters */
    cfs?: number;
    /** split view: the place shown beside the tab's own, a tab of its own (57-split-view.ts) */
    split?: Tab;
    /** a pane's mark, so the pane knows which tab's pane it shows (57-split-view.ts) */
    sid?: string;
    /** the words of the search result it shows, marked again when the tab is shown again (86-tab-place.js) */
    hl?: View['hl'];
    /** Ctrl+F is open in this tab, with these words: each tab has its own (94-find-bar.ts; never kept between runs) */
    find?: { q: string; scope?: string };
  }
  /** A work desk: its own tabs and open folders (55-desks.js). */
  interface Desk {
    id: string;
    name: string;
    tabs?: Tab[];
    tabIdx?: number;
    /** the folders open in the library's list */
    open?: string[];
  }
  /** A place kept with its name and time: a row of the history, a bookmark. */
  interface Kept {
    title: string;
    label: string;
    /** a bookmark made from chosen words keeps their beginning */
    quote?: string;
    params: Place;
    /** when it was kept (ms) */
    t: number;
  }
  /** What the user wrote or marked on a passage: a note, a colour (11-context-menu-notes.js, 56-context.js). */
  interface Mark {
    /** when it was made (ms) */
    t: number;
    /** a note on the passage */
    note?: string;
    /** a highlight: the words, and their colour */
    text?: string;
    color?: string;
    /** the words a note was written on */
    quote?: string;
  }
  /** One of the old fixed sections of the library, in the user's order (12-categories.js). */
  interface Cat {
    name: string;
    hidden?: boolean;
  }
  /** A personal מאגר: categories and books the user gathered under a name (61-settings-moved.js). */
  interface LibSet {
    id: string;
    name: string;
    /** keys of categories, or paths of books */
    items: string[];
    /** kept by an older version: became `set:<id>` in `libShow.off` (61-settings-moved.js) */
    searchOnly?: boolean;
  }
  /** An entry of the right-click menu's layout: an item's id, '-' for a line, or a group with its items (56-context.js). */
  type CtxEntry = string | { g: string; t?: string; ic?: string; items?: string[] };
  /** One of the user's own days in the calendar (73-calendar.js). */
  interface CalEvent {
    id: string;
    /** 'yahrzeit' | 'birthday' | 'other' */
    kind: string;
    name: string;
    /** the calendar its day is kept by: 'h' Hebrew, 'g' civil */
    cal: string;
    y: number;
    m: number;
    d: number;
    once?: boolean;
    note?: string;
    /** days before it the reminder's card comes up (0 = on the day, below zero = never); not set = `S.cal.dayAlert` */
    remind?: number;
  }
  /** The calendar tool's settings (`S.cal`, the settings page `tool-cal`). */
  interface CalSettings {
    israel?: boolean;
    minhag?: string;
    view?: string;
    place?: any;
    candles?: number;
    /** the times of the day as a printed calendar has them ('itim' = עתים לבינה, 'ohc' = אור החיים); '' = the opinions of zm */
    luach?: '' | 'itim' | 'ohc';
    /** the times of that calendar the user does not want shown */
    luachOff?: string[];
    /** the minutes rounded to the strict side (off only when false) */
    round?: boolean;
    /** the times of the day that are shown */
    zm?: string[];
    /** the times shown for the end of Shabbat */
    shabEnd?: string[];
    /** the daily learning shown */
    learn?: string[];
    /** the date in the taskbar (off only when false) */
    tray?: boolean;
    trayStyle?: 'icon' | 'text' | 'both';
    trayPos?: 'left' | 'right';
    /** kept by a version before trayTurn: the day turns at sunset */
    traySunset?: boolean;
    /** when the taskbar's Hebrew date turns (not set = midnight; 'night' = the stars' coming out) */
    trayTurn?: 'midnight' | 'sunset' | 'night';
    /** what stands beside the Hebrew date in the taskbar's text: weekday, event, hour, civil (not set = the first two) */
    trayParts?: string[];
    /** Windows' own clock is hidden while the text is shown (win_clock.rs; Windows 11 only) */
    trayClock?: boolean;
    /** the text stands exactly where Windows' clock is, drawn over it (win_clock.rs `space_reserve`); wins over trayClock */
    trayOver?: boolean;
    traySize?: 'small' | 'normal' | 'large';
    /** the hour in the taskbar's text with its seconds */
    traySecs?: boolean;
    /** the hour in the taskbar's text as an hour of twelve, with AM / PM */
    trayH12?: boolean;
    /** the day of the month without its marks everywhere in the calendar (יח; the year keeps them) */
    dayPlain?: boolean;
    /** the groups of days not told (the engine's `holidays::GROUPS`) */
    hide?: string[];
    /** Purim on the 15th of Adar (not set = where the place chosen is Jerusalem) */
    walled?: boolean;
    /** the calendar shown in the small calendar that comes up from the taskbar's date (not set = both) */
    flyCal?: 'both' | 'hebrew' | 'civil';
    /** the reminders before times of the day (73-cal-alerts.ts) */
    alerts?: CalAlert[];
    /** days before one of the user's own days the reminder's card comes up (0 = on the day); not set = none */
    dayAlert?: number;
  }
  /** A reminder before a time of the day: the time's id ('candles', 'end' = the end of Shabbat and of a festival) and the minutes before it. */
  interface CalAlert {
    id: string;
    before: number;
    sound: boolean;
  }
  /** How the PDF viewer shows the pages (`S.pdfv`, `pdfOpt`, 36-pdf-viewer.js). */
  interface PdfLay {
    two: boolean;
    cover: boolean;
    rtl: boolean;
    gaps: boolean;
  }
  interface PdfView extends Partial<PdfLay> {
    tool?: string;
    colors?: string;
    side?: any;
    /** kept by an older version; `pdfOpt` turns them into the fields above */
    layout?: string;
    paged?: boolean;
  }
  /** The last choices of the print window (38-print-window.ts): those of the page, for each place apart, and those of a book of text. */
  interface Print {
    page?: Record<string, Partial<import('../src/write/setter.ts').PageConf>>;
    book?: { at?: string; notes?: boolean; names?: boolean };
  }
  /** The last choices of the printer, in every place that prints (38-print-window.ts; the name is from when only a PDF had them). */
  interface PdfPrint {
    printer?: string;
    duplex?: string;
    color?: boolean;
    per?: number;
    parity?: string;
    /** kept by an older version (the pictures' sharpness and the way of printing, once choices): not read, removed at the next save */
    q?: number;
    how?: string;
    /** a printer's name → the paper chosen for it */
    paper?: Record<string, string>;
  }
  /** A word of a library search, with what may stand around it. */
  interface SearchTerm {
    text: string;
    pre?: boolean;
    plene?: boolean;
    suf?: boolean;
    /** the smart search: other forms of the word's root are found too (92-search-basic.ts) */
    stem?: boolean;
  }
  /** A search in the library's books, as the form keeps it (13-search-engine.js, 57-search-pane.js, 67-search-pick.js). */
  interface Search {
    mode?: string;
    terms?: SearchTerm[];
    par?: string;
    not?: string;
    dist?: number;
    order?: boolean;
    notes?: boolean;
    /** where to search: the books chosen, or left out */
    pick?: { inc?: string[]; exc?: string[] };
    sets?: string[];
    /** an older choice, by sections */
    cats?: string[] | null;
    /** the basic box: every word exactly as typed (no prefixes, spelling or endings) */
    exact?: boolean;
    /** the basic box's switch on "חכם": the words with every addition, their inflections and the other forms of
        their roots, a line may lack a word, and the joining words are left out (the engine's smart search) */
    smart?: boolean;
    /** the smart search: for a word of the box, the forms found that the user took out (97-search-mine.ts) */
    less?: Record<string, string[]>;
    /** the smart search: for a word of the box, the other wordings the user chose to search too — a doubtful
        reading of an abbreviation, or the abbreviation of words typed (97-search-mine.ts, the engine's abbr.rs) */
    open?: Record<string, string[]>;
    /** the words of the basic box clicked to be the other way round from `exact` */
    flip?: string[];
    /** the additions of a word that is not exact (the options under the box) */
    add?: { pre: boolean; plene: boolean; suf: boolean };
    /** a ready scope chosen by its button: 'book' (the open book and its commentaries), 'folder' (its folder), 'tanakh' */
    scope?: string | null;
    /** the scope's name, for its button */
    scopeName?: string;
    /** searched as typed: no fix of the English keyboard, no question made into words (92-search-basic.ts) */
    asTyped?: boolean;
    /** the search in the syntax (Bar-Ilan's, 95-search-adv.ts): the line as typed */
    adv?: string;
    /** and the search the engine made of it (`search_parse`), the one run */
    eq?: Engine.SearchQuery;
    /** the headings of the books are searched too */
    heads?: boolean;
  }
  /** One line found by the library's search (13-search-engine.js, 40-fast-search.js). */
  interface SearchHit {
    /** the line of the book's text */
    i: number;
    ref: string;
    snip: string;
    /** parallels: the words in the parallel */
    score: number;
    words: string[];
    /** how well it answers the search (the engine's, rsearch.rs) */
    rel?: number;
  }
  /** A book in which the index found lines (`SearchLive`). */
  interface SearchLiveBook {
    /** how many of its lines were found, and the best of them */
    n: number;
    best: number;
    /** the lines that came, each at its number among the book's results in the order asked; the others not yet */
    rows: (SearchHit | undefined)[];
  }
  /** What the index answered a search by itself (93-search-rows.ts): every book with lines found, by its path, and
      of each the lines that were asked for so far (the ones shown). */
  interface SearchLive {
    /** the engine's name of the answer (`corpus_hits`) */
    id: string;
    total: number;
    books: Map<string, SearchLiveBook>;
    /** for each word of the search, the forms it was found in (`g`: 3 the word typed, 2 by its additions, 1 only
        another form of its root) */
    forms: { w: string; n: number; g: number }[][];
    /** the smart search: the other wordings the abbreviations dictionary knows for the words (`on`: searched,
        with the lines found; else only offered) */
    abbr: Engine.SearchAbbr[];
    /** the order the lines are asked in: 'rel' (the best first) or '' (as they stand in the book) */
    by: string;
    /** packs whose ready index is still of the format before are in use: their books are asked of `corpus_find` */
    legacy: boolean;
    /** what was asked, for asking again when the engine no longer keeps the answer */
    args: Engine.CorpusHitsArgs;
    ms: number;
  }
  /** The library's search now (`SRCH`, 13-search-engine.js). */
  interface SearchRun {
    running: boolean;
    stop: boolean;
    results: SearchHit[];
    q: Search | null;
    /** category → book number → its lines: the results that were read line by line (parallels, books the index does
        not hold yet); a search of words is answered by the index, `live` */
    groups?: Map<string, Map<number, SearchHit[]>>;
    live?: SearchLive | null;
    /** the number of the search under way (a newer one makes an older one's answers be dropped) */
    run?: number;
    /** counts every line put into `groups` (what is made of them is made again) */
    gen?: number;
    stat?: string;
    pendingRun?: boolean;
    /** what the box's words were made into before the search, shown over the results (92-search-basic.ts) */
    prep?: { text: string; keyboard: string | null; question: boolean; dropped: string[] } | null;
    /** the results shown: only this category, or this book (93-search-results.ts) */
    only?: { cat?: string; book?: number } | null;
    /** how many lines were found, and whether the search stopped at its most */
    total?: number;
    max?: boolean;
    /** the search before this one, whose results are on the screen until this one's come: what it was asked */
    shown?: string;
  }
  /** A search the user saved (the star of the box). */
  interface SavedSearch {
    name: string;
    q: Search;
  }

  /** The user's settings (`S`, 01-core.js), saved in the window and kept by the engine key by key (98-user-store.js).
      EVERY setting is named here. The first group has its value from the start (`DEF`); the others are not there
      until the user, or the part of the program that owns them, sets them. A value kept by an older version may be of
      another kind than its type says: the part that owns a setting checks it where it reads it. */
  interface Settings {
    // ---- there from the start (DEF) ----
    /** the size of the books' letters, px */
    fs: number;
    /** the size of the commentaries' letters, px */
    cfs: number;
    /** line height */
    lh: number;
    /** the books' font ('' = the program's own) */
    font: string;
    theme: string;
    /** columns of commentaries, at most, in a part of the view of many texts */
    mgcols: number;
    nikud: boolean;
    teamim: boolean;
    /** verse numbers */
    vn: boolean;
    /** footnotes */
    fn: boolean;
    fninline: boolean;
    /** abbreviations opened */
    abb: boolean;
    emnm: boolean;
    aliyah: boolean;
    par: boolean;
    /** the library's list: by sections ('cat') or by folders */
    treeMode: string;
    cats: Cat[] | null;
    /** a folder's or a book's path → the section the user put it in */
    catMap: Record<string, string>;
    /** the folders watched for changes */
    watch: string[];
    watchSec: number;
    autoIndex: boolean;
    justify: boolean;
    jaArabic: boolean;
    /** stands for `hashemV` and `elokim` together (a property made in 01-core.js, not saved) */
    hashem: boolean;
    /** kept by an older version: became `cfont` */
    rashi: boolean;
    pg: boolean;
    fnMode: string;
    dictClick: boolean;
    ctxmenu: boolean;
    /** a book's path → the path of its translation, both ways (08-source-translation.js) */
    pairs: Record<string, string>;
    synHide: string[];
    synSkipEmpty: boolean;
    tabs: Tab[] | null;
    tabIdx: number;
    /** a book's path → a passage's key → what the user wrote and marked there */
    notes: Record<string, Record<string, Mark[]>>;
    useIndex: boolean;
    cmpIgnore: boolean;
    cmpPlene: boolean;
    cmpOnly: boolean;
    /** השוואת נוסחים: a word written short and an acronym against its words are no difference */
    cmpAbbr?: boolean;
    /** the Bible of אשכולות: the vocal shewa and the strong dagesh marked inside the letter, in its own font (default on) */
    sds?: boolean;
    /** the Bible of אשכולות: its poetry a line for each stich (default on) */
    poetry?: boolean;
    /** the Bavli of אשכולות: its paragraphs as it was divided (on, the default), or Otzaria's lines one by one */
    shasKt?: boolean;
    /** the Bavli of אשכולות: its abbreviations as written in Vilna instead of written out (default off) */
    shasAbOrig?: boolean;
    /** the Bavli of אשכולות: which words the manuscripts read otherwise are marked — 'main' (default: three main witnesses or more), 'more' (two), 'all', 'off' */
    shasGr?: 'main' | 'more' | 'all' | 'off';
    /** the Bavli of אשכולות: the side panel "מבנה הסוגיה" open beside the text (default closed) */
    sgPanel?: boolean;
    /** the Bavli of אשכולות: the sages' names — 'mark' (default: in another colour, a click tells who he may be), 'click' (no colour), 'off' */
    shasNames?: 'mark' | 'click' | 'off';
    censor: boolean;
    flow: boolean;
    /** the commentaries follow the reading */
    sync: boolean;
    /** a corpus → the view its books open in */
    mode: Record<string, string>;
    /** a corpus → the commentaries chosen for it, by their names */
    sel: Record<string, string[]>;
    bookmarks: Kept[];
    history: Kept[];
    /** the user's own links: a book's path → the book it belongs to ('' = none) */
    overrides: Record<string, '' | { path: string; label?: string; role?: string }>;
    libOpen: boolean;
    lastPlace: Place | null;

    // ---- the look of the books ----
    /** the commentaries' font */
    cfont?: string;
    /** the font of text with cantillation marks, and whether it is used (off only when false) */
    tfont?: string;
    tfontOn?: boolean;
    /** bold books / commentaries */
    fbold?: boolean;
    cbold?: boolean;
    /** a size of the letters for each book apart, and the difference of each book from the general size */
    bookZoom?: boolean;
    bookFs?: Record<string, number>;
    /** the same for the commentaries beside a book, once their size was changed in it apart from the text's */
    bookCfs?: Record<string, number>;
    /** punctuation marks shown (off only when false) */
    punct?: boolean;
    /** the marks commentaries leave in a text, like (א), shown (off only when false) */
    refMarks?: boolean;
    /** the width of the book's page: all of it, an A4 sheet, or `pageCm` */
    pageW?: 'full' | 'a4' | 'cm';
    pageCm?: number;
    /** how the Name is written ('' = as it is, 'h', 'yy', 'ykvk', 'ydvd'), and אלקים */
    hashemV?: string;
    elokim?: boolean;
    fnHide?: boolean;
    /** the highlight colours not offered, by their numbers */
    hlHide?: number[];
    parAlign?: boolean;
    parSwap?: boolean;
    sortChrono?: boolean;
    /** the more exact texts are shown in place of Otzaria's (off only when false) */
    exactTexts?: boolean;
    otzOff?: boolean;

    // ---- the view of many texts (82-mg-view.js) ----
    mgPos?: 'around' | 'side' | 'below';
    mgSideAt?: 'left' | 'right';
    mgLowAt?: 'below' | 'above';
    /** the text's height and width among the parts, percent */
    mgSplit?: number;
    mgSideW?: number;
    /** translations beside the text (off only when false) */
    mgTr?: boolean;
    /** the least lines of a commentary's window in the view of many texts (5 when not set) */
    mgMinLines?: number;
    /** the part of a commentary's window that its own notes take, percent (38 when not set) */
    mgNoteH?: number;
    /** per corpus: the window of the book's own notes is closed in the view of many texts (by its button, or by "רק זה") */
    mgNoNotes?: Record<string, 'closed' | 'solo'>;
    /** the text a commentary was written on is not shown beside it (the user closed its window; 85-base-beside.ts) */
    mgBaseOff?: boolean;
    /** per corpus: the commentaries that were chosen before "רק זה" left one, to come back to */
    mgBack?: Record<string, string[]>;
    /** a translation's name → its source is shown (off only when false) */
    mgSrc?: Record<string, boolean>;
    /** a corpus → the commentaries' order; a commentary's name → the part it is in */
    mgOrder?: Record<string, string[]>;
    mgWhere?: Record<string, string>;
    /** the windows the user himself dragged to a place, by their keys: a translation among them is no longer put first, by the text (82-mg-view.js) */
    mgTrMoved?: Record<string, boolean>;
    /** one commentary chosen: where it is shown (between the passages, beside the text, below it) */
    oneHow?: 'one' | 'side' | 'low';
    /** kept by versions before Dec 23 2026 (the one commentary of the view "מפרש אחד"); not read any more */
    dbl?: Record<string, string>;

    // ---- comparing texts (03-compare.js), editions (84-editions.js) ----
    cmpWith?: Record<string, string>;
    cmpRecent?: string[];
    /** השוואת נוסחים: the texts in columns ('two', also when not set), one text with what differs ('one'), word against word ('words') */
    cmpView?: string;
    /** the comparisons of the tool השוואת נוסחים (86-compare-tool.ts), the newest first: a tab names its own by `id` */
    cmpJobs?: CmpJob[];
    /** folder|title → the work id of the edition the user chose */
    edPick?: Record<string, string>;

    // ---- the frame: side panel, tabs, desks, home (50-57) ----
    side?: 'lib' | 'search' | null;
    sidePin?: boolean;
    sideW?: number;
    /** the split view's pane: its width, percent of the stage (57-split-view.ts) */
    splitW?: number;
    sideView?: string;
    /** a book opens in a new tab (off only when false) */
    bookNewTab?: boolean;
    /** a sideways swipe on the touchpad: the side the fingers go to for going back (89-swipe.ts; not set = left) */
    swipe?: 'right' | 'left' | 'off';
    /** how many places the history keeps */
    histMax?: number | string;
    /** the program opens where it was, or on the home page */
    startAt?: 'last' | 'home';
    /** the screen is kept on: while the program is in front, or as long as it is open; not set = as Windows does (65-awake.ts) */
    awake?: 'off' | 'front' | 'open';
    desks?: Desk[];
    deskCur?: string;
    favs?: string[];
    /* האשכול שלי (73-mine.ts …) */
    /** the section of the Eshkol shown last: 'books', 'marks', 'docs' … */
    mineSec?: string;
    /** the Eshkol's bar of sections is folded to its icons (its head's button, 72-side-bar.ts) */
    mineFold?: boolean;
    /** the same of ניהול זמן's bar (each tool keeps its own) */
    workFold?: boolean;
    /** what the user wrote of a book of his own, by the book's path: the name it is shown by, its author (74-mine-books.ts) */
    mineMeta?: Record<string, { title?: string; author?: string }>;
    /** the size the user gave the floating window of a note, in pixels (75-mine-marks.ts) */
    mineNote?: { w?: number; h?: number };
    /** the notebook "הוספה למחברת" adds to: the document's number (76-mine-docs.ts) */
    mineNb?: number;
    /** how a notebook was printed last: its form, with the places of the sources, ruled lines after each item, and the pages' own measures (80-mine-nb-print.ts) */
    nbPrint?: { form?: 'cards' | 'sheet'; src?: boolean; lines?: number };
    /** the notebooks of the old tool (`nb`) were made documents of the Eshkol (76-mine-docs.ts) */
    nbMoved?: boolean;
    /* the editor of the notebooks and the books the user writes (78-mine-write.ts, ui/src/write) */
    /** the font of the written text ('' = Frank Ruehl CLM), and of the texts beside it ('' = the same font) */
    wrFont?: string;
    wrNFont?: string;
    /** the size of the written text, px; of the texts beside it, percent of it */
    wrSize?: number;
    wrNSize?: number;
    /** the width of the written column, cm (0 = the whole pane) */
    wrWidth?: number;
    /** seconds between a change and its saving */
    wrSave?: number;
    /** the editor's quick access strip: the actions pinned to it (ids of ui/src/write/acts.ts), in their order; not set = the usual ones */
    wrQuick?: string[];
    /** where the quick access strip stands: above the texts (not set), under them, or both */
    wrQuickAt?: 'top' | 'bottom' | 'both';
    /** the home page's box: 'b' a book by its name, 't' the words inside the books */
    homeQ?: string;
    /** the search panel: the library's books or the files */
    srchMode?: string;
    srchMore?: boolean;
    lastSearch?: Search | null;
    /** the last searches, newest first (the box's list) */
    srchHist?: Search[];
    /** the searches the user saved with the star */
    srchSaved?: SavedSearch[];
    /** the user's families of words (the search's syntax `<name>`, 97-search-mine.ts): a name and its forms */
    srchFams?: Record<string, string[]>;
    /** how the results are ordered: 'rel' (relevance, the default), 'lib' (the library's order), 'count' */
    srchSort?: string;
    /** where the results are shown: 'side' (the side panel, the default) or 'tab' (a tab of their own) */
    srchWhere?: string;
    /** the words are searched while they are typed (default on; off = only with Enter or the button) */
    srchLive?: boolean;
    /** Ctrl+F (the find bar and the PDF's find box) finds only a whole word, not a part of another one (default off) */
    findWhole?: boolean;
    /** connecting Claude's desktop program was offered once (or answered in the settings), and is not offered again (97-ai-connect.ts) */
    aiOffered?: boolean;
    /** the search can be sent to another program of this computer (the Responsa Project, Otzar HaChochma); false = not offered (97-ext-search.ts) */
    extSearch?: boolean;
    /** how many results of each book are shown before "עוד" (default 3; 0 = all, up to 50) */
    srchPer?: number;
    /** the advanced window shows the words as 'list' (the default) or 'table' (95-search-adv.ts) */
    srchAdvView?: string;
    /** a word added in the advanced window's list or table starts with these options (on only when true) */
    srchAdvPre?: boolean;
    srchAdvSuf?: boolean;
    srchAdvPlene?: boolean;
    /** the tours seen, by their names, and the small hints (off only when false) */
    tourSeen?: Record<string, boolean>;
    tourHints?: boolean;

    // ---- the library's list ----
    /** the top sections: the user's order, and the hidden ones */
    topSec?: { order: string[]; hide: string[] };
    /** inside the sections: the hidden categories, and the user's order by the parent's key */
    libUser?: { hide: string[]; order: Record<string, string[]> };
    libSets?: LibSet[];
    /** the pools not shown in the list (`pack:<id>`, `own`, `set:<id>`) */
    libShow?: { off: string[] };
    catsV?: number;
    /** ספרי יסוד: the tabs' order, the hidden ones, the last book, and which corpora also choose a passage */
    baseOrder?: string[];
    baseHide?: string[];
    baseLast?: { corp?: string; book?: string; part?: string };
    chzSub?: Record<string, boolean>;
    /** kept by an older version: became `chzSub` */
    chzVerse?: boolean;
    chzRambam?: boolean;
    /** the user's own bibliography of a book, by its path (20-bibliography.js) */
    biblio?: Record<string, Record<string, string>>;
    /** the library page and the find page (19-library-page.js) */
    lpBase?: boolean;
    findQ?: { t: string; a: string; c?: any; y1?: number | null; y2?: number | null };

    // ---- copying, the right-click menu, shortcuts ----
    /** copy with the source: the form of the citation, and of each corpus (58-copy-format.js) */
    cite?: {
      pos?: string; lines?: number; open?: string; close?: string; q?: string;
      /** `q` was set to the plain marks once (Dec 2026) */
      v3?: boolean;
      /** the fields below were moved into `citeF` (the mark of it: `v2`) */
      v2?: boolean; br?: any; name?: any; word?: any; gersh?: any; sep?: any; daf?: any;
    };
    citeF?: Record<string, Record<string, any>>;
    copyOpt?: { nik?: boolean; tea?: boolean; letters?: boolean; tpunct?: boolean; join?: boolean; vnum?: boolean };
    ctxLayout?: CtxEntry[] | null;
    ctxHidden?: string[];
    /** the menu that opens when text is selected (off only when false) */
    selMenu?: boolean;
    /** an action's id → its keys, only where they differ from the usual ones (80-shortcuts.js) */
    keys?: Record<string, string[]>;

    // ---- PDF (36-pdf-viewer.js, 37-pdf-print.js) ----
    pdfv?: PdfView;
    /** 'fit' | 'page' | 'actual' | percent */
    pdfZoom?: string | number;
    /** a document's path → the size its pages had last, as `pdfZoom`: a book opened again opens at it (the last 500) */
    pdfBookZ?: Record<string, string | number>;
    /** a document's path → how it is turned */
    pdfRot?: Record<string, number>;
    pdfBar?: 'bottom' | 'top';
    pdfPrint?: PdfPrint;
    /** the page and the books in the print window */
    print?: Print;

    // ---- updates ----
    /** the program checks for its own updates (off only when false) */
    updAuto?: boolean;
    /** a downloaded update is installed when the program closes (off only when false) */
    updClose?: boolean;
    /** the version the user asked not to hear of again */
    updSkip?: string;
    /** the libraries are checked and updated (off only when false) */
    packAuto?: boolean;

    // ---- the tools ----
    /** the ids of the tools turned off (70-tools.js) */
    toolsOff?: string[];
    /** the tools pinned to the top row: each has a button of its own there, always (70-tools-pin.ts);
        not set = the work clock alone */
    toolsPin?: string[];
    /** the lesson tool ירוץ קורא (71-yk.js): its settings and fonts */
    yk?: Partial<typeof YK_DEF>;
    ykFont?: string;
    ykHFont?: string;
    ykNFont?: string;
    /** חשבון ושיעורים (73-calc.js, 72-measures.ts) */
    calcSec?: string;
    calcMore?: boolean;
    calcGem?: { text: string; expr: string; method: string; kind: string; scope: string };
    /** a kind of measure → the opinions not shown */
    measOff?: Record<string, string[]>;
    /** לוח שנה (73-calendar.js) */
    cal?: CalSettings;
    calEvents?: CalEvent[];
    /** מודל בית המקדש (73-mikdash.js) */
    mikdashSeen?: number;
    mikdashOff?: string[];
    mikdashCur?: string;
    mikdashAuto?: boolean;
    /* ניהול זמן (87-work.ts) */
    /** the section of the tool shown last: 'today', 'tasks', 'seder', 'log', 'jobs', 'goals', 'stats' */
    workSec?: string;
    /** the list of tasks shown last (88-work-tasks.ts): 'myday', 'star', 'plan', 'all', 'owed', or a list's number
        as text ('0' = the general list) */
    workList?: string;
    /** the done tasks are shown under their list (88-work-tasks.ts) */
    workDone?: boolean;
    /** the job the clock was started on last (its number in the engine) */
    workJob?: number;
    /** the pay is shown beside the hours (not `false`) */
    workMoney?: boolean;
    /** the week of the goals and the charts begins on Sunday (0, the usual) or on Monday (1) */
    workWeek?: number;
    /** the weekdays counted as days of work in the month's board and its forecast, as digits, 0 = Sunday …
        5 = Friday (not set = '01234', Sunday to Thursday); Shabbat and festivals never count (88-work-board.ts) */
    workDays?: string;
    /** while the user writes in a document of האשכול שלי and the work clock rests, a card offers once to start
        it (not `false`; 88-work-nudge.ts) */
    workOffer?: boolean;
    /** the words written in האשכול שלי when the running record began: `rec` its id, `n` the words of all the
        documents then (88-work-nudge.ts: offered as the output of a job counted in words) */
    workWords?: { rec: number; n: number };
    /** the minutes of work with no break after which a card offers a break (not set or 0 = never) */
    workLong?: number;
    /** while the clock runs, the top row shows it (not `false`) */
    workChip?: boolean;
    /** the calendar's day shows the tasks due that day, with a line that adds one (not `false`; 88-work-cal.ts) */
    workCal?: boolean;
    /** the work clock's icon beside the system's clock, there also while the program is closed (87-work.ts,
        src-tauri/src/work_tray.rs); not set = on once the tool has a job; the icon's own menu turns it off */
    workTray?: boolean;
    /** the minutes with no key and no mouse, while the work clock runs, after which the user is asked whether
        the work went on (not set = 10; 0 = never asked) */
    workIdle?: number;
    /** the key combination that starts and pauses the work clock from any program, named as the program's
        shortcuts are ("Ctrl+Alt+Space"; not set = that one; '' = none). Only with the icon. */
    workHotkey?: string;
    /** the key combination the user was already told of, that another program holds it (told once; 87-work.ts) */
    workKeyTold?: string;
    /** the journal's days are shown open, with their records */
    workOpen?: boolean;
    /** the journal, the month's board, the charts and the month's goal go by HEBREW months (87-work.ts `wkRange`) */
    workHeb?: boolean;
    /** the user's business as written at the head of a client's report: its name, and a line under it (a
        phone, an address, a number of the business; 88-work-money.ts) */
    workBiz?: string;
    workBizLine?: string;
    /** the VAT the user charges, in percent (not set or 0 = none: nothing of it is shown); a client's report may
        then add it under its sum (88-work-money.ts). `workVatOff` = the clients (by number) whose report goes
        without it; `workSign` = the report ends with lines for signatures, as chosen last */
    workVat?: number;
    workVatOff?: Record<string, boolean>;
    workSign?: boolean;
    /** the minutes of a focus session of the work clock (not set = 25; 88-work-more.ts) */
    workFocus?: number;
    /** the goals of a whole job (its budget of hours) whose overrun was already told, by their numbers, so
        each is told once (88-work-more.ts) */
    workOver?: number[];
    /** הכי גרסינן (76-garsinan.js): a corpus → the base witness / the last unit / the witnesses' order */
    grBase?: Record<string, string>;
    grLast?: Record<string, any>;
    grOrder?: Record<string, string[]>;
    grOff?: string[];
    grCorpus?: string;
    grView?: string;
    grMinor?: boolean;
    grSig?: boolean;
    grAuto?: boolean;

    // ---- older tools of the reader ----
    /** the notebook (16-editor-tools.js) */
    nb?: { cur: string; books: Record<string, { text: string; src?: any; t: number; note: string }[]> };
    /** the personal glossary: a word → its meaning (22-glossary.js) */
    gl?: Record<string, { w: string; he: string; t: number; n: number }>;
    /** study paths (23-daily-study.js) */
    paths?: Record<string, any[]>;
    curPath?: { n: string; i: number } | null;
    /** the concordance (24-concordance.js) */
    kwic?: boolean;
    kwicSort?: string;

    // ---- marks of changes already made to older settings ----
    v5?: number;
    v6?: number;
    fnV6?: number;
  }

  /** What a row of the settings names (`sw`, `seg`, `sel`, `num`, `rng`, `txt`, `fontRow`, 39-settings.js): a setting — the
      row then reads and writes `S[k]` —, or, for a row that reads and writes a value of its own (`get` / `set`), an
      id of its own, which is listed here. */
  type RowKey = keyof Settings | `fs_${string}` | `tool:${string}` | `mikdash:${string}` | '' | 'custom' | 'tpl' | 'pos' | 'lines' | 'open' | 'close' | 'q' | 'aiOn' | 'aiModel' | 'aiOwn';

  /** Bytes that are read only when asked for: a `Blob`, or the bridge's own (`DBlob`, 33-desktop.js), which reads that range
      of the file from the disk. */
  interface Bytes {
    size: number;
    slice(a?: number, b?: number): Bytes;
    arrayBuffer(): Promise<ArrayBuffer>;
    text(): Promise<string>;
  }
  /** A file to read: a real `File`, or the bridge's own. */
  interface FileLike extends Bytes {
    name: string;
    lastModified: number;
    type: string;
    /** kept in the cloud and not on this computer (`dirEntries`, 49-library-scan.js) */
    cloud?: boolean;
    /** the bridge's own: the file's full path on the computer (a `File` made in the window has none) */
    path?: string;
  }

  /** A file of the computer as the desktop bridge names it (`DESK.DFileHandle`, 33-desktop.js), a folder (`DESK.DDirHandle`),
      or the one made-up handle of the packs' place (`fxRoots`, 29-library-roots.js). */
  interface Handle {
    kind: string;
    name: string;
    /** its full path on the computer; the packs' place has none */
    path: string | null;
    size?: number;
    mtime?: number;
    getFile?: () => Promise<FileLike>;
    getDirectoryHandle?: (name: string) => Promise<Handle>;
    getFileHandle?: (name: string) => Promise<Handle>;
    entries?: () => AsyncGenerator<[string, Handle]>;
    queryPermission?: () => Promise<string>;
    requestPermission?: () => Promise<string>;
  }

  /** A place of the library (an entry of `LIB.roots`, made by `fxRoots`): one of the user's folders, an Otzaria place,
      all the installed packs together, or the books added to the program. */
  interface Root {
    /** its name in the library: the first step of the path of every book of it */
    name: string;
    handle?: Handle;
    /** the user's own books (an Otzaria place and the packs are not) */
    mine?: boolean;
    /** one of the user's folders (`FX.dirs`) */
    extra?: boolean;
    /** the name of the folder, inside a user's folder, that new files are watched in (14-inbox.js) */
    inbox?: string;
    /** an Otzaria place: its key in `FIXED` */
    key?: string;
    /** an Otzaria place: the folder that holds its links folder */
    otzBase?: Handle;
    /** all the installed packs, as one place */
    pack?: boolean;
    /** the books added in the program itself: the engine's folder of them (09-added-store.ts) */
    added?: boolean;
    /** single files of a folder that the program mirrors (74-mine-books.ts): only they are books of the place */
    only?: string[];
    /** its files as the last scan listed them (`scanRaw`), kept so an unchanged place is not walked again */
    raw?: RawFile[];
  }

  /** A file as a scan lists it (`scanRaw`, 49-library-scan.js; `scanByWalk`, 01-core.js), before it is a book. */
  interface RawFile {
    path: string;
    name: string;
    getFile: () => Promise<FileLike>;
    /** its number in the engine's scan (`lib_scan`) */
    g?: number;
    size?: number;
    mtime?: number;
    cloud?: boolean;
    title?: string;
    mine?: boolean;
    /** a book of a pack or of an Otzaria database, not a file */
    db?: boolean;
    dbPath?: string;
    dbId?: number;
    dbLines?: number;
    author?: string;
    pack?: BookPack;
    packCat?: string;
    ord?: number;
  }

  /** What a book of a pack knows of its pack (`packEntries`, 49-library-scan.js). */
  interface BookPack {
    /** the pack's file */
    path: string;
    /** the book's number inside the pack */
    id: number;
    /** the book's lasting id, the same in every version of the pack */
    work: string;
    /** the pack's name */
    name: string;
    source: string;
    license: string;
    /** the other divisions of the book that the pack carries */
    alts: any[];
    /** the hash of the book's text in this version of the pack */
    hash: string;
    /** the library's order marked it an edition of its title (84-editions.js) */
    edition: { name?: string; first?: boolean } | null;
  }

  /** When a book was written, by the engine's list of authors or by Otzaria's record (`lib_dates`, bookmeta.rs). */
  interface BookDate {
    y1: number | null;
    y2: number | null;
    place: string;
    group: string;
    /** the date as it is shown */
    text: string;
    author?: string;
  }

  /** Otzaria's record of a book (`lib_dates`, bookmeta.rs). */
  interface BookMeta {
    title: string;
    author: string;
    year: number | null;
    compPlace: string;
    pubPlace: string;
    pubDate: string;
    desc: string;
  }

  /** A book of the library (an entry of `LIB.files`). The first fields are there from the scan (`scanLibrary`, 01-core.js);
      the others come later, each where its line says, and only a book the program can show (`supported`) has the links'. */
  interface Book {
    /** its path in the library: the way the program names it everywhere */
    path: string;
    /** its file's name, without the extension */
    name: string;
    /** its file's extension, in small letters */
    ext: string;
    /** the folders of its path, the library's place first */
    dirs: string[];
    getFile: () => Promise<FileLike>;
    /** a kind of file the program can show */
    supported: boolean;
    /** the name it is shown by (a text book's own title; after the links, never empty for a book that can be shown) */
    title: string;
    /** one of the user's own books */
    mine: boolean;
    /** a file kept in the cloud and not on this computer */
    cloud: boolean;
    /** its number in `LIB.files` */
    id?: number;
    /** its number in the engine's scan (`lib_scan`) */
    g?: number;
    size?: number;
    mtime?: number;

    /** a book of a pack or of an Otzaria database, not a file */
    db?: boolean;
    dbPath?: string;
    dbId?: number;
    dbLines?: number;
    pack?: BookPack;
    /** a pack book's first category (the library's top section it belongs to) */
    packCat?: string;
    /** a pack book's place among its folder's books and folders */
    ord?: number;

    /* the links (`buildLinks`, 01-core.js; `linkCoreEngine`, 45-library-engine.js) */
    /** the id of the book it is a commentary, a translation or a version of */
    target?: number | null;
    /** what it is to that book: 'comm', 'trans', 'version' */
    role?: string | null;
    /** its short name beside that book */
    label?: string;
    group?: string;
    /** the ids of its commentaries and translations */
    children?: number[];
    /** the ids of its other versions */
    versions?: number[];
    /** the collection it belongs to: 'בבלי', 'משנה' … */
    coll?: string | null;
    /** the place in `dirs` of its commentaries' folder, or -1 */
    commRoot?: number;
    commish?: boolean;
    /** the engine's second key of the book's name; nothing in the window reads it (the tests hold it) */
    k2?: string;
    /** Otzaria's links made it a commentary (`otzAugment`) */
    otz?: boolean;

    /** an Excel file of a synopsis: the book and unit it belongs to (07-excel-synopsis.js) */
    synKey?: string;
    /** its section of the old fixed list, once asked for (`categoryOf`, 12-categories.js) */
    _cat?: string;
    /** its section of the home page, once asked for (30-home.js) */
    _sec?: string;
    /** its author, once asked for (`authorOf`, 19-library-page.js) */
    _author?: string | null;
    /** when it was written; null = unknown, undefined = not asked yet (`datesFetch`, 18-authors-dates.js) */
    _date?: BookDate | null;
    /** Otzaria's record of it */
    _meta?: BookMeta | null;
  }

  /** A folder of the library's tree by folders (`buildTree`, 01-core.js). */
  interface TreeDir {
    name: string;
    path?: string;
    dirs: Map<string, TreeDir>;
    files: Book[];
  }

  /** The library (`LIB`, 01-core.js). */
  interface Library {
    /** the library's places */
    roots: Root[];
    /** every book shown, by its number (`id`) */
    files: Book[];
    byPath: Map<string, Book>;
    /** a book's id by its normal name, by its short name (several), by its title (`lib_links`) */
    keyMap: Map<string, number>;
    shortMap: Map<string, Book[]>;
    titleMap: Map<string, number>;
    /** the library was read and can be shown */
    ready: boolean;
    /** the tree by folders */
    tree: TreeDir | null;
    /** the number of the engine's scan the books came from, when all of them did (`lib_scan`) */
    scanN?: number | null;
    /** the engine's last answer about the links (`prepareLinks`, 45-library-engine.js) */
    linkCore?: any;
  }

  /** An installed pack's file (`PACKS.list`): the bridge's handle of the program's own copy. */
  interface PackHandle extends Handle {
    path: string;
  }

  /** A new version of the program, as the updater describes it (`update_check`, src-tauri). */
  interface Update {
    version: string;
  }

  /** The program's updates (`UPD`, 37-updates.js; the download for the close is 64-update-auto.js). */
  interface Updates {
    /** the new version the last check found */
    info: Update | null;
    /** an install is under way */
    busy: boolean;
    /** when the last check was made */
    checked: number;
    /** the version downloaded and waiting for the program to close */
    pending?: string | null;
    /** a download for the close is under way */
    fetching?: boolean;
    /** the version whose "ready" card was already shown */
    readyShown?: string;
    /** the version whose notice was shown last, and when */
    noticed?: { v: string; t: number };
    /** the version whose download in the background failed, and when: not begun again for 6 hours */
    failed?: { v: string; t: number };
  }

  /** The installed packs (`PACKS`, 41-packs.js). */
  interface Packs {
    /** the packs' files */
    list: PackHandle[];
    /** paths of packs that were kept and are not there now */
    gone: string[];
    /** the packs' catalog from the last scan (`lib_scan` / `pack_catalog`): each pack with its meta, the categories' order,
        the packs that did not open */
    cat: { packs: { path: string; meta?: any }[]; cats: { path: string[]; ord: number; bold?: boolean }[]; errors: { path: string; error: string }[] } | null;
    /** a category's place among its sisters, by its path in the library */
    dirOrd: Map<string, number>;
    /** the categories shown bold */
    bold?: Set<string>;
    /** the name of the packs' place in the library */
    root: string;
  }

  /** What is shown now (`ST`, 01-core.js): the book and the place in it. */
  interface View {
    /** the id of the book shown; null = a page that is not a book */
    bookId: number | null;
    /** the part (chapter, daf …) shown */
    unit: number;
    /** the settings' sizes of letters as they were last applied, "fs/cfs": a change of them sends every tab back to them (81-book-view.js) */
    genFs?: string;
    /** the key of the passage chosen */
    sel: string | null;
    /** the view: 'mg', 'plain', 'one', 'dbl', 'pdf', 'syn', 'cmp', 'par' … */
    mode: string;
    /** the words to mark (a search result that was opened) and the book they are marked in; `words` = every word the
        result found, each marked as the find bar marks (`mark.fbm`), and its line not painted */
    hl: { path: string; text: string; opts?: any; words?: string[] } | null;
    /** the line to go to */
    line: number | null;
    /** counts the loads, so a slow one that was overtaken draws nothing */
    loadingToken: number;
    /** the last book a place named */
    lastBook: number | null;
    /** the page of a PDF */
    pg?: number | null;
  }

  /** One of the two texts of a comparison (86-compare-tool.ts): a part of a book of the library, or words (pasted, or
      chosen in a book: then `path` and `at` say where they were taken from). */
  interface CmpSide {
    kind: 'book' | 'text';
    /** the book's path in the library */
    path?: string;
    /** the book's unit compared; not set = the one that stands against the other text */
    u?: number;
    /** the words themselves, a paragraph a line (a short text; a long one is kept by the engine, `tk`) */
    text?: string;
    /** the key of a long text the engine keeps (`user_text_put`), in place of `text` */
    tk?: string;
    /** what the words are called at the head of their column */
    label?: string;
    /** the line of `path` the words were chosen in */
    at?: number;
  }
  /** A comparison of the tool השוואת נוסחים: its two texts, each there or still to be chosen. */
  interface CmpJob {
    id: string; a: CmpSide | null; b: CmpSide | null;
    /** further texts, each compared with `a` like `b` (up to eight texts in all) */
    more?: CmpSide[];
    /** the name the user kept it under: a kept comparison is never forgotten (86-compare-kept.ts) */
    name?: string;
  }

  /** A view shown in a tab of its own (an entry of `TABVIEWS`, 10-navigation.js): a tool's tab. */
  interface TabView {
    /** its parameter of the place: `#yk=1` → 'yk' */
    key: string;
    /** draws it (`renderHome` calls it when the place is its own) */
    show: () => any;
    /** the place shown is another's: hide or remove what it keeps outside `#view` */
    leave?: () => void;
    /** the name of its tab */
    title: () => string;
    /** what the row under the tabs says, when that is not the tab's name */
    crumb?: () => string;
    /** after the tabs were drawn (a tool that keeps a frame alive learns here that its tab was closed) */
    tabsDrawn?: () => void;
  }

  /** A part of the backups that is files the engine keeps, not settings (an entry of `BK_EXTRA`, 59-settings-backup.js):
      a tool's own data. Kept in the backup as `extra[id]`. */
  interface BackupPart {
    id: string;
    name: string;
    /** the line under its name */
    d: string;
    /** ticked from the start */
    def?: boolean;
    /** the part's value or null; `local` = for a backup the program keeps, else for a file the user carries away */
    make: (local: boolean) => any;
    /** how many things a value holds, for the list of a backup */
    count: (value: any) => number;
    /** puts a value back */
    apply: (value: any) => any;
  }

  /** A tool of the list כלים (`TOOLS.add`, 70-tools.js). */
  interface Tool {
    id: string;
    /** a name of `ICON` */
    icon: string;
    name: string;
    /** a shorter name, for its button of the top row when it is pinned there */
    short?: string;
    /** the line under its name */
    about: string;
    open: () => any;
    /** its own settings, as rows or groups (they become the sub-page `tool-<id>`), or the place where they live */
    settings?: (() => (Row | Group)[]) | ToolSettings;
    /** it was turned on or off */
    toggled?: (on: boolean) => any;
    /** a program of its own, NOT installed with this one (the owner's wish, Dec 24 2026): the settings' list of tools
        offers to download it from this address (`open` opens it), and it is never in the menu of כלים nor has a shortcut */
    download?: string;
  }

  /** A tool's settings in their long form: its own page (`groups`, with a line under its name and more of the page's own
      fields), or the place in the settings where they live (`path`, as `openSettings` takes it). */
  interface ToolSettings {
    groups?: () => Group[];
    path?: string | string[];
    about?: string;
    opt?: Partial<Row>;
  }

  /** An action a key can run (`KEYS.add`, 80-shortcuts.js). */
  interface KeyAction {
    id: string;
    /** its group in the settings: 'app', 'tabs', 'book', 'tools', 'any' */
    g: string;
    name: string;
    /** a line under its name */
    d?: string;
    /** its usual keys, each named by its place on the keyboard: 'KeyL', 'Ctrl+Shift+KeyF' */
    keys: string[];
    run: (e?: KeyboardEvent) => any;
    /** it can run now */
    when?: () => any;
    /** its keys work from any other program too (87-outside.ts) */
    any?: boolean;
    /** it runs (with Ctrl or Alt) while the user types in a box too */
    typing?: boolean;
    /** it runs again while the key is held */
    rep?: boolean;
  }

  /** A row of the settings (`setSections`, 39-settings.js). `kind` says how it is drawn; the makers `sw`, `seg`, `rng`, `sel`,
      `num`, `txt`, `act`, `htm`, `page`, `fontRow` write most of them. */
  interface Row {
    kind: 'toggle' | 'seg' | 'range' | 'select' | 'num' | 'text' | 'fontsz' | 'swfont' | 'font' | 'themes' | 'action' | 'html' | 'page' | 'about';
    /** the setting it reads and writes (`S[k]`), or an id of its own when it has `get` / `set` */
    k?: RowKey;
    /** its name */
    t?: string;
    /** what a user may still need to know, in a line or two: shown by the (i) beside its name, never under it */
    d?: string;
    /** more words the settings' search finds it by */
    kw?: string;
    /** its value, when it is not simply `S[k]` */
    get?: () => any;
    set?: (v: any) => void;
    /** a switch: whether it is on, when that is not simply `S[k]` */
    on?: () => boolean;
    /** rows shown under it while it is on (`subOn`, when that is not the switch itself) */
    sub?: () => Row[];
    subOn?: () => boolean;
    /** a small control of its own, as HTML, put in the row before its switch (a tool's pin to the top row) */
    extra?: () => string;
    /** a change draws the book again */
    redraw?: boolean;
    /** runs after a change */
    after?: () => void;
    /** the choices of a `seg` or a `select`: [value, name] */
    opts?: any[] | (() => any[]);
    min?: number;
    max?: number;
    step?: number;
    /** `fontsz`: the settings of the size and of bold; `swfont`: the setting of the font */
    sk?: RowKey;
    bk?: RowKey;
    fk?: RowKey;
    /** `swfont`: what is told after the user changed it */
    after?: () => void;
    /** `action`: the button's words, what it does, a primary or a dangerous button */
    btn?: string;
    run?: (el?: any) => any;
    pri?: boolean;
    danger?: boolean;
    /** `html`: what it shows, and what wires it once it is in the page; `wideRow` = the whole width of the row */
    html?: () => string;
    wire?: (el: any) => any;
    wideRow?: boolean;
    /** `page`: its id (the path of `openSettings`), its groups, "back to the usual" */
    id?: string;
    groups?: Group[] | (() => Group[]);
    reset?: () => any;
    resetName?: string;
    /** a short state shown in grey beside the control (a page: its summary, beside the arrow) */
    val?: () => string;
    /** 'last' = it stays the last of its group, after the rows that other parts add */
    at?: 'last';
    /** `text`: a wide box, its direction, the grey words in an empty box, runs at every letter typed */
    wide?: boolean;
    dir?: string;
    ph?: string;
    live?: (el: any) => void;
    /** `font`: only fonts with niqqud and teamim are offered */
    marks?: boolean;
    /** set by the settings' search: where the row's page is */
    _go?: number;
  }
  /** Rows of the settings under one small heading. */
  interface Group {
    name?: string;
    /** what the heading explains: shown by the (i) beside it (a group with no name: a line above its rows) */
    note?: string;
    /** a line that is always shown above the rows (a list of codes, never a plain explanation: that is `note`) */
    lead?: string;
    rows: Row[];
  }
  /** A part of a category of the settings: a tab at the top of the category (or a heading, in a category shown as one page). */
  interface Part {
    id: string;
    name: string;
    groups: Group[];
    /** what its name explains, behind an (i) (a category shown as one page) */
    note?: string;
    /** "back to the usual" of the whole part */
    reset?: () => any;
    resetName?: string;
    /** more words the settings' search finds it by */
    kw?: string;
  }
  /** A category of the settings (a row of their side bar): its parts, to which a later part of the program adds its own
      rows (`SET_MORE`, `setAt`). */
  interface Section {
    id: string;
    name: string;
    /** a name of `ICON` */
    icon: string;
    subs: Part[];
    /** all its parts on one page, under headings, in place of tabs (a category with few rows) */
    flat?: boolean;
    /** it stands at the end of the side bar, under the line (עזרה, אודות) */
    end?: boolean;
    /** what the category explains, behind an (i) beside its name */
    note?: string;
    /** "back to the usual" of the whole category (answers false when nothing was done) */
    reset?: () => any;
    resetName?: string;
  }
}

interface Window {
  /** the opening screen (the inline script of shell.html): when it began */
  __SPLASH?: { t0: number };
  /** the files search's page, in the hidden frame that runs its OCR (61-files-ocr.ts; ui/src/main.ts) */
  __okRunOcr?: () => void;
  __okOcrState?: () => { running: boolean; n: number; total: number; file: string; page: string; note: string };
  __okOcrStop?: () => void;
}
