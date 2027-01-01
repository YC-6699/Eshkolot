// The contract between the window and the engine: every command, what it takes and what it answers.
// MADE from the Rust types (crates/okcore/src/contract.rs), never edited by hand:
//   OK_CONTRACT_WRITE=1 cargo test -p okcore the_windows_types
// An answer that is `Untyped` (any) is still built as a tree of values, and is to get its type.

declare namespace Engine {
  type AboutAuthor = { name: string, about: string | null,
  /**
   * years of life, as the source writes them
   */
  years: string | null, places: string | null, era: string | null, from: AboutLink | null,
  /**
   * their article in the Hebrew Wikipedia, or in המכלול when only it has one (an address a source gives, never made up from the name)
   */
  wiki: string | null,
  /**
   * other names the packs give them
   */
  aliases: Array<string>,
  /**
   * other books of theirs in the installed packs (filled by `book_about`)
   */
  books: Array<AboutBookRef>, };
  type AboutBookRef = { title: string, work: string,
  /**
   * the pack it is in
   */
  pack: string, };
  type AboutEdition = { title: string, source: string | null, license: string | null, notes: string | null, };
  type AboutLink = { name: string, url: string | null, };
  type AboutPack = { id: string, name: string, version: string, kind: string,
  /**
   * the pack is never exported whole (meta `export` = "no"); its books are, unless its meta `export_block` names them
   */
  no_export: boolean, about: string | null, url: string | null, };
  type AddedFile = { name: string, size: number,
  /**
   * when the copy was made or replaced (ms)
   */
  mtime: number, };
  type AddedInfo = {
  /**
   * the folder of the added books (made when it is not there yet)
   */
  dir: string,
  /**
   * the books in it and in its folders, by their place (`folder/name`)
   */
  files: Array<AddedFile>,
  /**
   * the folders in it, the empty ones too (`folder/folder`)
   */
  dirs: Array<string>, };
  type AddedMove = {
  /**
   * the book or the folder as it is now (`folder/name`)
   */
  from: string,
  /**
   * the folder it goes into (`""` = the top), under the name `name`
   */
  dir: string, name: string, };
  type AddedName = {
  /**
   * a book's place (`folder/name`), or a folder's (`folder/folder`)
   */
  name: string, };
  type AddedPutArgs = {
  /**
   * the book's place among the added books: its name, or `folder/name`
   */
  name: string,
  /**
   * this part of the file, as base64 (a book may be a PDF of hundreds of MB: it stays in the request)
   */
  b64: string,
  /**
   * how many bytes of the file were sent before this part (0 begins it)
   */
  at: number,
  /**
   * this is the file's last part: the book is put in its place
   */
  last: boolean, };
  type AddedTake = {
  /**
   * the file on the computer (only read)
   */
  src: string,
  /**
   * its place among the added books (`folder/name`)
   */
  name: string,
  /**
   * a book that is there under this name is replaced by this file ("update from a new file"); without it the new
   * book gets a name of its own, "name (2).ext"
   */
  replace?: boolean | null, };
  type AiGuideArgs = {
  /**
   * the file the instructions are written into, chosen by the user; not said = only the text is asked for
   */
  path?: string | null, };
  type AiSet = { on: boolean, };
  type AiStatus = {
  /**
   * the feature is on: the program answers an AI program's tools
   */
  on: boolean,
  /**
   * Claude's desktop program was found on this computer
   */
  claude: boolean,
  /**
   * the server is in Claude's list
   */
  connected: boolean,
  /**
   * … but names a program elsewhere (the program was moved or installed anew): connecting again corrects it
   */
  moved: boolean,
  /**
   * Claude's settings file(s)
   */
  files: Array<string>,
  /**
   * the lines to add by hand to another AI program's list of local servers
   */
  snippet: string,
  /**
   * how many books the tools know (0: the library was not opened since the feature was turned on)
   */
  books: number, };
  type AlignPar = { text: string, mtext?: boolean, };
  type AlignParsArgs = {
  /**
   * Pairs of texts, each [the paragraphs of a source, the paragraphs of its translation].
   */
  pairs: Array<[Array<AlignPar>, Array<AlignPar>]>, };
  type AlignRowsArgs = {
  /**
   * Sets of witnesses: in each, the text of every witness of one passage.
   */
  sets: Array<Array<string>>, };
  type AroundLine = {
  /**
   * the line of the text it begins at
   */
  raw: number,
  /**
   * as book_open gives it
   */
  html: string,
  /**
   * the line asked for
   */
  hit: boolean, };
  type Backup = { name: string,
  /**
   * when it was made (ms)
   */
  time: number, size: number,
  /**
   * made by the program itself, not by the user's button
   */
  auto: boolean, note: string, };
  type BackupSaved = { name: string, time: number, };
  type BookAbout = { title: string, work: string,
  /**
   * its place in the library, the top first
   */
  category: Array<string>, authors: Array<AboutAuthor>,
  /**
   * the book in a line, and at length (Otzaria's descriptions)
   */
  short: string | null, long: string | null, generations: Array<string>, print_dates: Array<string>, print_places: Array<string>, acronyms: Array<string>,
  /**
   * the printed edition the text follows
   */
  edition: string | null,
  /**
   * where the digital text comes from, with a link to it
   */
  source: AboutLink | null, source_about: string | null,
  /**
   * the license to use and copy it, and where it is written
   */
  license: string | null, license_url: string | null, notes: string | null,
  /**
   * the notices of rights and thanks the source puts at the head of the book (Otzaria's banners), in its own words;
   * a link in them is written `[words](address)`
   */
  rights: Array<string>,
  /**
   * the editions the text was made from, and the other editions the book carries inside it
   */
  text_from: Array<AboutEdition>, other_editions: Array<AboutEdition>,
  /**
   * our own corrections of the book (shown for the library אשכולות only)
   */
  fixes: Array<string>,
  /**
   * it is shown in place of another installed library's book, as the more exact text (`replaces`): that library's name
   */
  instead_of: string | null, pack: AboutPack, lines: number, words: number,
  /**
   * the book's own file kept in the pack (a PDF)
   */
  file_mime: string | null, file_size: number | null, };
  type BookAboutArgs = {
  /**
   * the pack and the book's number in it
   */
  path: string, id: number,
  /**
   * the installed packs, where the authors' other books are looked for
   */
  packs: Array<string>, };
  type BookAround = { lines: Array<AroundLine>,
  /**
   * the headings over the line, from the book's top level down
   */
  heads: Array<string>, };
  type BookAroundArgs = { c: BookRef,
  /**
   * the line of the book's text (a search result's `l`)
   */
  line: number,
  /**
   * how many entries before and after it (2)
   */
  n?: number | null, };
  type BookLinesArgs = { c: BookRef,
  /**
   * the entries wanted, by their numbers in the book
   */
  idx?: Array<number> | null, };
  type BookLinesManyArgs = {
  /**
   * (an item that is no such request gets an error in its place, the others their answers)
   */
  items: Array<BookLinesArgs | null>, };
  type BookMapArgs = {
  /**
   * the commentary, and the base text
   */
  c: BookRef, b: BookRef,
  /**
   * `comm` for a commentary (so it may go by its opening words)
   */
  role?: string | null,
  /**
   * each book's [name, title], for the Otzaria links
   */
  cn?: Array<string> | null, bn?: Array<string> | null,
  /**
   * the Otzaria links folder (only when its links are on)
   */
  otz?: string | null, };
  type BookParseArgs = {
  /**
   * the book's text, in the reader's format (it stays in the request)
   */
  text: string, title?: string | null, };
  type BookPic = {
  /**
   * the picture's `data-pic`
   */
  pic: string, pack?: string | null, db?: string | null, id?: number | null, lines?: number | null, path?: string | null, name?: string | null, };
  type BookRef = { title?: string | null, pack?: string | null, db?: string | null, id?: number | null, lines?: number | null, path?: string | null, name?: string | null, };
  type BookSrc = { pack?: string | null, db?: string | null, id?: number | null, lines?: number | null, path?: string | null, name?: string | null, };
  type BookWords = { links: Array<WordLink>,
  /**
   * a targum's lines
   */
  words: Array<LineWords>, };
  type CalAddArgs = { date: CalDay,
  /**
   * how many (less than nothing: back)
   */
  n?: Loose,
  /**
   * of what: `d` days (when none is named), `w` weeks, `m` months, `y` years
   */
  unit?: string | null,
  /**
   * months and years of which calendar: `h` the Hebrew (when none is named), `g` the civil
   */
  by?: string | null, };
  type CalDay = { cal?: string | null, y?: Loose, m?: Loose, d?: Loose,
  /**
   * after sunset: in a civil calendar the Hebrew day is already the next (`cal_info`)
   */
  eve?: boolean | null, };
  type CalDiffArgs = { a: CalDay, b: CalDay, };
  type CalEraYear = {
  /**
   * the count the year is of (from creation when none is named)
   */
  era?: string | null,
  /**
   * the year, in digits or in letters
   */
  n?: Loose, };
  type CalYear = { cal?: string | null, y?: Loose, };
  type ChatAsk = {
  /**
   * '' = a new conversation
   */
  id: string, text: string, };
  type ChatId = { id: string, };
  type ChatKey = {
  /**
   * '' = the key kept is taken out
   */
  key: string,
  /**
   * the user agreed to the service's terms; without it no key is kept
   */
  agreed: boolean, };
  type ChatLive = {
  /**
   * false: the turn ended, and `chat_open` has its answer
   */
  running: boolean, steps: Array<string>,
  /**
   * the answer as far as it was written
   */
  text: string,
  /**
   * waiting for the service's ration: seconds until it is asked again
   */
  wait: number, };
  type ChatModel = { id: string, name: string,
  /**
   * it does not answer a free key (`paid`; said anew each time the list is offered)
   */
  paid: boolean, };
  type ChatModelArgs = { model: string, };
  type ChatOwn = { on: boolean, };
  type ChatRow = { id: string, title: string, at: number, running: boolean, };
  type ChatShown = { id: string, title: string, turns: Array<ChatTurn>,
  /**
   * the last turn is being answered now (`chat_live`)
   */
  running: boolean, };
  type ChatStatus = {
  /**
   * a key was entered: the conversation is offered in the search's panel
   */
  key: boolean, model: string, models: Array<ChatModel>,
  /**
   * the user's own books are read too, not only the open libraries (on until he turns it off)
   */
  own: boolean, };
  type ChatTurn = { q: string,
  /**
   * the answer, in light markdown; its links open places of the library
   */
  a: string,
  /**
   * what was searched and read for it
   */
  steps: Array<string>,
  /**
   * why there is no answer
   */
  err: string,
  /**
   * quotations of the answer that are in nothing that was read
   */
  unread: Array<string>, };
  type ClipImage = { here: boolean, b64: string | null, };
  type ClipText = { here: boolean, text: string | null, };
  type CmpCol = {
  /**
   * The words of every text at this place, the first text's first; a text may have several, or none.
   */
  w: Array<string>,
  /**
   * The kind of each: 0 the same, 1 the same word written otherwise, 2 another word, 3 lacking, 4 added.
   */
  k: Array<number>,
  /**
   * The texts (by number) that begin a new paragraph at this place, inside the row.
   */
  p?: Array<number>, };
  type CmpRow = {
  /**
   * No text differs here.
   */
  same: boolean, cols: Array<CmpCol>, };
  type CorpusBook = { k: string, } & ({ db: string, id: number, n?: number | null, } | { pack: string, id: number, h?: string | null, } | { p: string, });
  type CorpusFindArgs = { q: SearchQuery,
  /**
   * The candidate to go on from (the last answer's `next`).
   */
  from?: number | null,
  /**
   * How many lines at most (500).
   */
  limit?: number | null,
  /**
   * For about how long (250 ms).
   */
  ms?: number | null,
  /**
   * Books (their keys) to leave out.
   */
  skip?: Array<string> | null,
  /**
   * When given, only these books are searched: the window sends whichever of the two lists is shorter.
   */
  only?: Array<string> | null, };
  type CorpusHits = {
  /**
   * The answer's name, for asking for its results (`corpus_rows`).
   */
  id: string,
  /**
   * Every line found.
   */
  total: number,
  /**
   * The books they are in, in no order (the window orders them).
   */
  books: Array<CorpusHitsBook>,
  /**
   * For each word of the search, the forms it was found in, most lines first.
   */
  forms: Array<Array<CorpusHitsForm>>,
  /**
   * Packs whose ready index is still of the format before are in use: their books are searched by `corpus_find`.
   */
  legacy: boolean,
  /**
   * The smart search found plenty of lines that have every word, and took no line that lacks one
   * (`SearchQuery::whole`): the books the index does not hold are to be read so too.
   */
  whole: boolean,
  /**
   * The smart search: the other wordings of the words that the abbreviations dictionary knows (`abbr.rs`),
   * those searched (with the lines each found) and those only offered.
   */
  abbr: Array<SearchAbbr>, ms: number,
  /**
   * The search cannot be made (no words were typed).
   */
  error?: string, };
  type CorpusHitsArgs = { q: SearchQuery,
  /**
   * Books (their keys) to leave out.
   */
  skip?: Array<string> | null,
  /**
   * When given, only these books are searched: the window sends whichever of the two lists is shorter.
   */
  only?: Array<string> | null, };
  type CorpusHitsBook = {
  /**
   * the book's key
   */
  k: string,
  /**
   * how many of its lines were found
   */
  n: number,
  /**
   * the best of them (`rsearch::Search::relevance`)
   */
  best: number, };
  type CorpusHitsForm = { w: string,
  /**
   * in how many of the lines found
   */
  n: number,
  /**
   * how near the form is to the word typed: 3 the word itself, 2 by its additions, 1 only another form of
   * its root (`rsearch::Term::grade`)
   */
  g: number, };
  type CorpusRow = { k: string,
  /**
   * its number among the book's results in the order asked
   */
  i: number,
  /**
   * the line
   */
  l: number,
  /**
   * the line's place in the book (its headings)
   */
  r: string,
  /**
   * the words around, the words found marked
   */
  snip: string,
  /**
   * the words found, as they are written
   */
  words: Array<string>, rel: number, };
  type CorpusRows = { rows: Array<CorpusRow>,
  /**
   * Books that changed since they were indexed: the window searches them again when they are indexed anew.
   */
  stale: Array<string>,
  /**
   * The answer asked of is no longer kept (several searches were made since, or the library changed): the
   * window searches again.
   */
  gone: boolean, };
  type CorpusRowsArgs = {
  /**
   * The answer of `corpus_hits` they are of.
   */
  id: string,
  /**
   * The results wanted, book by book.
   */
  want: Array<CorpusRowsWant>, };
  type CorpusRowsWant = {
  /**
   * the book
   */
  k: string,
  /**
   * from which of its results, and how many
   */
  from: number, n: number,
  /**
   * their order: 'rel' = the best first, else as they stand in the book
   */
  by?: string, };
  type CorpusScanArgs = { q: SearchQuery,
  /**
   * The books to read.
   */
  books: Array<CorpusBook>,
  /**
   * The book to start at (the last answer's `next`).
   */
  from?: number | null, limit?: number | null, ms?: number | null, };
  type CorpusSyncArgs = {
  /**
   * Every book of the library the search should hold.
   */
  books: Array<CorpusBook>, };
  type DateFile = {
  /**
   * The commentary's label (the commentator's name), or empty.
   */
  label: string,
  /**
   * The file's name without its extension.
   */
  name: string, title: string,
  /**
   * The folders of its path, from the library's place down.
   */
  dirs: string[],
  /**
   * The place in `dirs` of the commentaries' folder it is in, or -1.
   */
  commRoot: number,
  /**
   * The title of the book it comments on.
   */
  target: string | null, };
  type DocAppendArgs = { id: number,
  /**
   * the lines brought from the book, as plain text
   */
  lines: Array<string>,
  /**
   * the book's path, the line and its key there
   */
  path: string, i?: number | null, k?: string | null,
  /**
   * the source as it is written: "בראשית א, ג"
   */
  label: string, };
  type DocCopyArgs = { id: number,
  /**
   * the copy's title (the same when not sent) and kind (a notebook that goes on as a book)
   */
  title?: string | null, kind?: string | null, };
  type DocDelArgs = { id: number,
  /**
   * true = bring a deleted one back; not sent = take it out
   */
  back?: boolean | null, };
  type DocDocx = {
  /**
   * the file, or the folder that was made for the files
   */
  path: string, files: number, size: number, };
  type DocDocxArgs = { id: number,
  /**
   * where the file is written; of files apart (`way` "files"): the folder a new folder is made in, for them
   */
  path: string,
  /**
   * a book of several texts: "one" = one file, every text whole after the one before it; "files" = a file for each
   */
  way?: 'word' | 'one' | 'files' | null,
  /**
   * the font and the size (points) of the text where the document's styles name none
   */
  font?: string | null, size?: number | null,
  /**
   * a document written on a limited book: without the book's text, only the words each note is on
   */
  bare?: boolean | null, };
  type DocFilePut = { doc: number,
  /**
   * the file's name as the user had it; the answer is the name it was kept under
   */
  name: string, mime?: string | null,
  /**
   * the file, as base64 (a picture pasted or dropped: the window has only its bytes)
   */
  b64?: string | null,
  /**
   * … or the path of a file of the computer, which is only read
   */
  path?: string | null, };
  type DocPackArgs = { id: number,
  /**
   * the file to write (a library file of the program's)
   */
  path: string, };
  type DocPutArgs = {
  /**
   * its number; 0 or not sent = a new document
   */
  id?: number | null,
  /**
   * "notebook" or "book" (of a new one; a kept one keeps its kind unless this says otherwise)
   */
  kind?: string | null, title?: string | null, author?: string | null,
  /**
   * the library book it is written on
   */
  base?: string | null,
  /**
   * the editor's JSON; not sent = only the details above change
   */
  body?: string,
  /**
   * keep the text as it is after this save as a version of this name, for good
   */
  version?: string | null,
  /**
   * the `rev` of the text the editor began from. When the kept text is no longer that one — another window saved the
   * document meanwhile — the text about to be written over is kept as a version for good, so neither window's words are lost
   */
  rev?: number | null, };
  type DocText = { name: string,
  /**
   * main | notes | dh | par | text
   */
  kind: string, };
  type DocsAllArgs = {
  /**
   * with the documents' pictures (a file the user carries away; a backup the program keeps has the text only,
   * as the pictures stay in the program's data)
   */
  files?: boolean, };
  type DocsArgs = {
  /**
   * only notebooks, or only books
   */
  kind?: string | null, };
  type DocsFindArgs = {
  /**
   * words: every one of them must be in the line
   */
  q: string, kind?: string | null,
  /**
   * only this document
   */
  doc?: number | null, };
  type DocsImportArgs = {
  /**
   * the documents themselves (a file the user carried here)
   */
  rows: Array<MineDocKept>,
  /**
   * and the documents a backup the program keeps lists by their keys (`mine_docs_keep`)
   */
  keys?: Array<string> | null, };
  type DocxReadArgs = {
  /**
   * the Word file, which is only read
   */
  path: string,
  /**
   * "book" (when not said) or "notebook"
   */
  kind?: string | null, };
  type Download = { url?: string | null, parts?: Array<DownloadPart> | null, sha256: string, size?: number,
  /**
   * where the file goes (`pack_download`)
   */
  out?: string | null,
  /**
   * the key of a private library
   */
  token?: string | null,
  /**
   * the file replaces the pack that is there (an update)
   */
  swap?: boolean | null,
  /**
   * the pack's id (`pack_index_download`)
   */
  id?: string | null, };
  type DownloadPart = { url: string, size?: number, };
  type ExportArgs = { opts: SearchOpts, file: string, };
  type ExtSearchArgs = { prog: ExtSearchProg, q: SearchQuery, };
  type ExtSearchLine = {
  /**
   * The search, in the program's own syntax.
   */
  text: string,
  /**
   * What of our search the program cannot be asked (told to the user in a line).
   */
  notes: Array<string>,
  /**
   * Otzar HaChochma's two switches beside its box: the words right after one another, and letters before a word.
   */
  adjacent: boolean, prefixes: boolean, };
  type ExtSearchProg = "responsa" | "otzar";
  type ExtSearchProgram = { prog: ExtSearchProg,
  /**
   * Its name, as the user knows it.
   */
  name: string,
  /**
   * The program's file; none = it is not on this computer.
   */
  exe: string | null, };
  type ExtSearchSent = {
  /**
   * The search ran in the program. Not so = the program is open and the line is on the clipboard.
   */
  ok: boolean,
  /**
   * The line that was sent (and is on the clipboard).
   */
  text: string, notes: Array<string>,
  /**
   * Why it did not run, in words for the user.
   */
  why: string | null, };
  type ExtSearchStatus = {
  /**
   * A search can be typed into another program on this computer (Windows).
   */
  can: boolean, programs: Array<ExtSearchProgram>, };
  type FeedbackFlushed = { sent: number, left: number,
  /**
   * what is left was answered by something that is not the server's "taken" (a filter, a busy server): there is a
   * connection, so trying every few minutes would only send the same again. So too a report whose file cannot be read
   */
  answered: boolean, };
  type FeedbackMine = {
  /**
   * when it was written (ms)
   */
  at: number, kind: string, text: string,
  /**
   * how many pictures went with it (the pictures themselves are not kept)
   */
  pics: number,
  /**
   * "sent", "waits" (it will be sent by itself), or "refused" (the server would not take it)
   */
  state: string, };
  type FeedbackPending = {
  /**
   * how many reports wait to be sent
   */
  pending: number, };
  type FeedbackReport = {
  /**
   * what it is about (the window's choice)
   */
  kind?: string | null, text: string, email?: string | null,
  /**
   * the program's version, and what the window knows of the computer
   */
  version?: string | null, info?: string | null,
  /**
   * up to 5 pictures, each a `data:` address or plain base64
   */
  images?: Array<string> | null, };
  type FeedbackSent = { ok: boolean, number?: number, queued?: boolean, error?: string,
  /**
   * kept though there is a connection: something answered, but not the server's "taken" (a filter's page, the
   * server busy or stopped), so the user is not told that he has no internet
   */
  answered?: boolean, };
  type FileLookArgs = { path: string, };
  type FileOpenArgs = { path: string,
  /**
   * where each has a text of its own: the one that stays the document's, "file" or "ours"
   */
  keep?: 'file' | 'ours' | null, };
  type FileSaveArgs = { id: number, path: string, };
  type FindArgs = {
  /**
   * words to find in the notes and in the words they were written on
   */
  q?: string | null,
  /**
   * `note` = only marks with a note, `hl` = only highlights without one, `lost` = only those whose words were not
   * found, `none` = no rows (only what the filters need); else all
   */
  kind?: string | null,
  /**
   * only this colour
   */
  color?: string | null,
  /**
   * only this subject
   */
  topic?: string | null,
  /**
   * only this book
   */
  book?: string | null,
  /**
   * `time` = the newest first; else by book, in the order of the book
   */
  sort?: string | null, };
  type Font = { family: string, niqqud: boolean, teamim: boolean, };
  type FontsListArgs = {
  /**
   * read the computer's fonts again (the list is otherwise read once)
   */
  fresh?: boolean | null, };
  type FromBookArgs = {
  /**
   * the book's place in the library: the document is written on it, and the user's notes on it are found by it
   */
  lib: string,
  /**
   * the document's name (when not said: "ביאור על <the book>")
   */
  named?: string | null,
  /**
   * the text that is written on the book: "dh" (a commentary by its opening words; when not said) or "notes" (notes with a mark)
   */
  text?: string | null,
  /**
   * the user's notes on the book become the commentary's first notes, each on its words
   */
  marks?: boolean | null, title?: string | null, pack?: string | null, db?: string | null, id?: number | null, lines?: number | null, path?: string | null, name?: string | null, };
  type FsHeadsArgs = { paths: Array<string>,
  /**
   * how many bytes of each (1500 when not said)
   */
  n?: number | null, };
  type FsKind = "directory" | "file";
  type FsListed = { name: string, kind: FsKind, size?: number, mtime?: number, };
  type FsSig = { sig: string, n: number, };
  type FsStat = { exists: boolean, kind?: FsKind, size?: number, mtime?: number, };
  type FsWalked = {
  /**
   * its path under the folder, with `/`: "sub/dir/name.ext"
   */
  p: string, size: number, mtime: number,
  /**
   * only in the cloud (not downloaded to this computer)
   */
  cloud: boolean, };
  type GarsinanCheckArgs = {
  /**
   * another manifest (for testing); the program's own when none or empty
   */
  url?: string | null, };
  type GarsinanExportArgs = {
  /**
   * the Excel file to write
   */
  path: string,
  /**
   * the witnesses hidden, the witnesses' order, spelling differences left out (so when none is said):
   * the user's choices, as the settings keep them
   */
  hidden?: Array<string> | null, order?: Array<string> | null, minor?: boolean | null,
  /**
   * the unit's number (it may come from a tab's address: what is no number is "none")
   */
  id: number,
  /**
   * witnesses' names: the first of them the unit has is its base (`base` before `bases`)
   */
  base?: string | null,
  /**
   * (the user's choices, as the settings keep them)
   */
  bases?: Array<string> | null, };
  type GarsinanPlace = { corpus?: string | null, book?: string | null, sub?: string | null,
  /**
   * the daf or the chapter in letters or words, or `daf`, its number (read from the book's own heading)
   */
  label?: string | null, daf?: number | null,
  /**
   * when the place is not there, the first unit of its book
   */
  near?: boolean | null, };
  type GarsinanSearchArgs = { q?: string | null,
  /**
   * in this unit only; else in the units of `corpus` (the Bavli when none), of `book` only when it is named,
   * from the unit numbered `from` in their order
   */
  id?: number | null, corpus?: string | null, book?: string | null, from?: number | null, bases?: Array<string> | null, };
  type GarsinanUnitArgs = {
  /**
   * the unit's number (it may come from a tab's address: what is no number is "none")
   */
  id: number,
  /**
   * witnesses' names: the first of them the unit has is its base (`base` before `bases`)
   */
  base?: string | null,
  /**
   * (the user's choices, as the settings keep them)
   */
  bases?: Array<string> | null, };
  type GemArgs = {
  /**
   * words, or a number in digits
   */
  text?: string | null, };
  type GemCalcArgs = {
  /**
   * a sum of numbers in digits and in letters
   */
  expr?: string | null, };
  type GemFindArgs = {
  /**
   * the books to read, each as `book_text` names a book
   */
  books?: Array<Untyped> | null,
  /**
   * the value looked for (a whole number above nothing)
   */
  value?: Loose,
  /**
   * the method of counting (the plain one when none is named)
   */
  method?: string | null,
  /**
   * `word` (when none is named), `phrase`, `verse`
   */
  kind?: string | null,
  /**
   * stop after so many were found (2000), or after so many milliseconds (250)
   */
  max?: number | null, ms?: number | null, };
  type GlossLinksArgs = {
  /**
   * the title of the commentary spoken of: a targum is known by it
   */
  title: string,
  /**
   * the lines of the commentary spoken of: those on the verse, and the others of its chapter
   */
  lines: Array<WordLine>,
  /**
   * the lines on the verse, by their numbers (`i`)
   */
  at: Array<number>,
  /**
   * the commentaries on it, each with its passages on the verse (`on` is not used)
   */
  books: Array<WordLinksBook>, };
  type HcalConvertArgs = { text?: string | null, near?: Loose, y?: Loose | null, m?: Loose, d?: Loose, date?: string | null,
  /**
   * the day of the month without its marks (the calendar's setting)
   */
  day_plain?: boolean | null, };
  type HcalDaysArgs = {
  /**
   * the first day, `YYYY-MM-DD`, and how many days (1 to 400)
   */
  from?: string | null, days?: Loose,
  /**
   * in the land of Israel (so when none is said)
   */
  israel?: boolean | null,
  /**
   * `sef` (when none is said) or `ash`: only the selichot and the Omer's words differ
   */
  minhag?: string | null,
  /**
   * the cycles of daily learning shown, by their ids (the daf when none is said)
   */
  learn?: Array<string> | null,
  /**
   * the user's own days, as the settings keep them
   */
  events?: Array<Untyped> | null,
  /**
   * the groups of days not told, by their ids (`hcal_places`' `kinds`)
   */
  hide?: Array<string> | null,
  /**
   * Purim on the 15th of Adar, as in the walled cities
   */
  walled?: boolean | null,
  /**
   * the day of the month without its marks
   */
  day_plain?: boolean | null, };
  type HcalDiff = { days: number, };
  type HcalDiffArgs = {
  /**
   * two days, each `YYYY-MM-DD`
   */
  from?: string | null, to?: string | null, };
  type HcalMonthArgs = { y?: Loose,
  /**
   * from Nisan = 1; Adar II = 13
   */
  m?: Loose, };
  type HcalYearArgs = { y?: Loose,
  /**
   * in the land of Israel (so when none is said)
   */
  israel?: boolean | null,
  /**
   * `sef` (when none is said) or `ash`: only the selichot and the Omer's words differ
   */
  minhag?: string | null,
  /**
   * the cycles of daily learning shown, by their ids (the daf when none is said)
   */
  learn?: Array<string> | null,
  /**
   * the user's own days, as the settings keep them
   */
  events?: Array<Untyped> | null,
  /**
   * the groups of days not told, by their ids (`hcal_places`' `kinds`)
   */
  hide?: Array<string> | null,
  /**
   * Purim on the 15th of Adar, as in the walled cities
   */
  walled?: boolean | null,
  /**
   * the day of the month without its marks
   */
  day_plain?: boolean | null, };
  type HcalZmanimArgs = { date?: string | null, lat?: number | null, lon?: number | null, elev?: number | null,
  /**
   * the place's name (its own customs), and what the user wants shown (the calendar's settings)
   */
  name?: string | null, israel?: boolean | null, luach?: string | null, luach_off?: Array<string> | null, zm?: Array<string> | null, shab_end?: Array<string> | null, candles?: number, round?: boolean | null, };
  type Highlight = { words: Array<string>, wild: Array<string>, raw: Array<string>, };
  type HistoryAddArgs = { q: string,
  /**
   * the search's options, kept as the window gave them
   */
  opts?: Untyped | null, };
  type Hit = { path: string, name: string, root: string, dir: string, ext: string, mtime: number, size: number, status: string, score: number, snippet: string, matches: number, };
  type ImportArgs = {
  /**
   * marks of an older version (the settings' `notes`), or of a backup
   */
  rows: Array<MineMark>,
  /**
   * replace everything kept by them (a backup loaded), instead of adding those that are not here yet
   */
  replace?: boolean | null, };
  type JobStarted = { job: number, };
  type JobStatus = {
  /**
   * `running`, `ok`, `error`, `stopped`
   */
  state: string, error: string | null,
  /**
   * bytes done, and of how many (0 = not known)
   */
  done: number, total: number, out: string,
  /**
   * the file is ready, but takes the old pack's place only at the next start
   */
  deferred: boolean,
  /**
   * the connection broke: the download goes on from where it stopped when it is back
   */
  waiting: boolean, };
  type LibDatesArgs = {
  /**
   * The scan whose books `rows` names by number (`lib_scan`'s answer).
   */
  scan?: number | null,
  /**
   * A row a book: [its number, its label, its title, the place of its commentaries' folder or -1, the title
   * of the book it comments on]. Read where they are in the request.
   */
  rows?: Array<[number, string, string, number, string | null]>,
  /**
   * The books in full, when they are not all of one scan.
   */
  files?: Array<DateFile>, };
  type LibLinksArgs = {
  /**
   * The scan whose books `gs` names by number (`lib_scan`'s answer), with the window's id of each in `ids`.
   */
  scan?: number | null, gs?: Array<number>, ids?: Array<number>,
  /**
   * The books in full, when they are not all of one scan.
   */
  files?: Array<LinkFile>,
  /**
   * The Otzaria links folder, or the installed packs as their source (`@packs` …), when the library has links.
   */
  otz?: string | null, };
  type LibRoot = { "kind": "dir", name: string, path: string,
  /**
   * Only these files of the folder itself are books of the place (single files the user attached, "שיקוף"
   * of a file: `74-mine-books.ts`); not sent = every file of the folder and of the folders in it.
   */
  only?: Array<string> | null,
  /**
   * The names the user gave books of the folder, in pairs: a file's path under the folder, then its name
   * (`74-mine-books.ts`, the book's details). The book is known by that name, and by its own as an old name.
   */
  named?: Array<string> | null, } | { "kind": "packs", name: string, packs: Array<PackAt | null>, };
  type LibScanArgs = {
  /**
   * The library's places, in the reader's order (one of a kind the engine does not know has no books).
   */
  roots: Array<LibRoot | null>,
  /**
   * The setting "more exact texts where there are" ([`EXACT`]; on when not sent).
   */
  exact?: boolean | null, };
  type LimitBooksArgs = { packs: Array<string>, };
  type LimitHow = "copy" | "print";
  type LimitOver = { title: string,
  /**
   * the words of the book in the text that were not taken yet today
   */
  need: number, left: number, max: number, };
  type LimitState = { words: number, copy: number, copy_left: number, print: number, print_left: number, };
  type LimitTakeArgs = {
  /**
   * the books that may be in the text
   */
  books: Array<BookSrc>, text: string, how: LimitHow,
  /**
   * only whether it may: nothing is counted
   */
  dry?: boolean | null, };
  type LimitTaken = { ok: boolean,
  /**
   * what the user is told when it may not
   */
  say: string, over: Array<LimitOver>, };
  type LineWords = { i: number, words: Array<string>, };
  type LinkFile = {
  /**
   * the window's number of the book: the answer names books by it
   */
  id: number,
  /**
   * the place in the library: "root/folder/name.ext"
   */
  path: string,
  /**
   * the name without the extension (else taken from the path)
   */
  name?: string | null, title: string,
  /**
   * other names of the book (a pack book that the library's order renamed keeps its source title here), so
   * that commentaries named after the old title ("… על טור") still find it
   */
  aliases?: Array<string>,
  /**
   * the id of the book it comments on, when the library's order names it by work id (okorder's `base`,
   * through `libscan::links_files`): stronger than every guess by names
   */
  base?: number | null,
  /**
   * the id of the pack it comes from (none: a book of the user's own folders). Where two packs have a book of
   * one name in one place (an edition of a private pool beside Otzaria's), a commentary of a pack goes to its
   * own pack's book (the owner's rule, Dec 2026): each edition's commentaries count its own lines
   */
  pool?: string | null,
  /**
   * one of several editions of a title, as the library's order marked it (okorder's `edition`): `true` the one
   * shown first, `false` another. The book that is not another edition is the group's main book, which the
   * commentaries of every other pack go to
   */
  edition?: boolean | null,
  /**
   * a book of a pack whose commentaries are the library's own list (`bases.rs`): it is a commentary only of its
   * `base`, and its name is never asked (the owner's rule, Dec 2026)
   */
  fixed?: boolean, };
  type LockArgs = {
  /**
   * The installed packs' paths.
   */
  packs: Array<string>,
  /**
   * Otzaria's library as the user chose it (the file, or a folder it is in); none = where Otzaria puts it.
   */
  db?: string | null,
  /**
   * Other places the program knows of (the user's own Otzaria places).
   */
  places?: Array<string> | null,
  /**
   * Asked by the program itself at its start: what was looked for in this very library already is not looked for again.
   */
  quiet?: boolean | null, };
  type LockState = {
  /**
   * The books of the packs that a lock is on, and how many of them are open here.
   */
  books: number, open: number,
  /**
   * How many this call opened.
   */
  now: number,
  /**
   * Otzaria's library as it was found on this computer.
   */
  db: string | null, };
  type Loose = number | string | null;
  type MarkPlaces = {
  /**
   * [id, i, lost] of each mark whose place the window found anew, or did not find
   */
  rows: [number, number, boolean][], };
  type MarkRangesArgs = {
  /**
   * the preview's text nodes
   */
  texts: Array<string>,
  /**
   * what the search answered as `highlight`
   */
  highlight: MarkWords,
  /**
   * a word may come with its prefix letters (the default)
   */
  prefixes?: boolean | null, };
  type MarkWords = { words: Array<string>, wild: Array<string>, };
  type MeasureArgs = { kind: string,
  /**
   * how many of the unit `from` (1 when not said)
   */
  value?: number | null, from: string, to: string,
  /**
   * the opinions not shown
   */
  off?: Array<string> | null, };
  type MeasureKind = { name: string,
  /**
   * Chazal's units: the name for many, for one
   */
  units: Array<[string, string]>,
  /**
   * today's units
   */
  modern: Array<string>, opinions: Array<string>, };
  type Measured = { same?: number, rows?: Array<[string, number]>, };
  type MetaFindArgs = {
  /**
   * Words of the title, in their normal form: all of them are in the book's title.
   */
  tt?: Array<string> | null,
  /**
   * Words of the author's name, the same way.
   */
  at?: Array<string> | null,
  /**
   * The first and the last year.
   */
  y1?: number | null, y2?: number | null,
  /**
   * Normal titles to leave out (the books the library has).
   */
  have?: Array<string> | null,
  /**
   * How many books at most (100).
   */
  limit?: number | null, };
  type MetaFound = {
  /**
   * The size of Otzaria's list.
   */
  count: number,
  /**
   * The books found (none without a word of a title or of an author), each Otzaria's record of it.
   */
  list: Array<Untyped>, };
  type MikdashCheckArgs = { id: string,
  /**
   * another place where the model's newest version is announced, in the form of `app.json`'s (for testing)
   */
  source?: Untyped | null, };
  type MikdashModel = { id: string, };
  type MineCounts = { notebooks: number, books: number, notes: number, highlights: number, };
  type MineDoc = {
  /**
   * the editor's JSON
   */
  body: string, id: number,
  /**
   * "notebook" or "book"
   */
  kind: string, title: string, author: string,
  /**
   * the library book it is written on (its path), "" when it stands by itself
   */
  base: string,
  /**
   * made, and last changed (ms)
   */
  t: number, mt: number,
  /**
   * how many words it has
   */
  words: number,
  /**
   * its first words, for the lists
   */
  head: string,
  /**
   * how many times its text was changed: the editor says which text it began from, so a save over a text another
   * window wrote meanwhile is known (`mine_doc_put`)
   */
  rev: number, };
  type MineDocFile = { mime: string, b64: string, };
  type MineDocHit = { doc: number, kind: string, title: string,
  /**
   * the line found (shortened around the words), and its number among the document's lines
   */
  text: string, line: number, };
  type MineDocInfo = { id: number,
  /**
   * "notebook" or "book"
   */
  kind: string, title: string, author: string,
  /**
   * the library book it is written on (its path), "" when it stands by itself
   */
  base: string,
  /**
   * made, and last changed (ms)
   */
  t: number, mt: number,
  /**
   * how many words it has
   */
  words: number,
  /**
   * its first words, for the lists
   */
  head: string,
  /**
   * how many times its text was changed: the editor says which text it began from, so a save over a text another
   * window wrote meanwhile is known (`mine_doc_put`)
   */
  rev: number, };
  type MineDocKept = { kind: string, title: string, author: string, base: string, t: number, mt: number,
  /**
   * the editor's JSON
   */
  body: string,
  /**
   * its pictures: [name, mime, base64]
   */
  files: Array<[string, string, string]>, };
  type MineDocPack = {
  /**
   * the books in the file: the main one, and one for each text that stands against it
   */
  books: number, size: number, };
  type MineDocPut = { id: number, mt: number,
  /**
   * the text's `rev` after this save
   */
  rev: number,
  /**
   * this save went over a text another window wrote, which is now among the document's versions
   */
  over: boolean, };
  type MineDocSrc = { pack: string, id: number,
  /**
   * what the user is told when the document with the whole of the book's text is more than may go out today; "" = it may
   */
  over: string, };
  type MineDocVer = { id: number, t: number,
  /**
   * the name the user gave it, "" for one kept by itself
   */
  label: string, size: number, };
  type MineDocsImported = {
  /**
   * documents that were not here
   */
  added: number,
  /**
   * documents whose text became the backup's (the text they had is kept as a version of theirs)
   */
  changed: number,
  /**
   * documents the backup lists that are no longer kept (the program's folder of backups was emptied by hand)
   */
  missing: number, };
  type MineDocsKeys = { keys: Array<string>, };
  type MineFile = { path: string,
  /**
   * "saved" = written now; "same" = it already holds the text of now; "changed" = the file was changed elsewhere, and
   * was not written; "missing" = it is not in its place; "error" = it could not be written (`why`)
   */
  state: 'saved' | 'same' | 'changed' | 'missing' | 'error', why: string, };
  type MineFileLook = {
  /**
   * the document here, 0 when it is not here
   */
  id: number, title: string,
  /**
   * "new" = it is not here; "same"; "file" = only the file changed since the two were the same, "ours" = only the
   * document here; "both" = each has a text of its own, and the user chooses; "easy" = a book an AI program wrote by
   * the instructions (easy.rs), of which a new document is made
   */
  state: 'new' | 'same' | 'file' | 'ours' | 'both' | 'easy',
  /**
   * when the file's text and the one here were last changed
   */
  mt: number, mine: number, };
  type MineFileOpened = { id: number, title: string,
  /**
   * the text of the document here became the file's
   */
  taken: boolean,
  /**
   * a book an AI wrote: what in its file was not as the instructions say, each with its line
   */
  notes: Array<string>, };
  type MineFromBook = { id: number,
  /**
   * how many of the user's notes on the book went in, and how many found no place (they come last, on no words)
   */
  notes: number, lost: number, };
  type MineMark = {
  /**
   * its number (0 or absent in a new one)
   */
  id: number,
  /**
   * the book, by its path in the library
   */
  book: string,
  /**
   * the book's title when the mark was made (shown when the book is not in the library now)
   */
  title: string,
  /**
   * the key of the passage (a verse, a halacha), "" when it has none
   */
  k: string,
  /**
   * the passage's number in the book when the mark was made or last found
   */
  i: number,
  /**
   * the place in words ("בראשית א, ג")
   */
  place: string,
  /**
   * the words marked, as they were shown
   */
  quote: string,
  /**
   * up to a few tens of letters before them in the passage, and after
   */
  pre: string, post: string,
  /**
   * a highlight's colour
   */
  color?: string | null,
  /**
   * the note written on the words
   */
  note?: string | null,
  /**
   * the subject the user gave it
   */
  topic?: string | null,
  /**
   * its words were not found in the book as it is now
   */
  lost: boolean,
  /**
   * made, and last changed (ms)
   */
  t: number, mt: number, };
  type MineMarksFound = {
  /**
   * the marks that answer, at most [`MAX_ROWS`]
   */
  rows: Array<MineMark>,
  /**
   * how many answer in all
   */
  total: number,
  /**
   * every book that has marks (whatever was asked): [path, title, notes, highlights]
   */
  books: [string, string, number, number][],
  /**
   * the colours in use, and the subjects with how many marks each has
   */
  colors: Array<string>, topics: [string, number][], };
  type MineNb = { info: MineDocInfo, items: Array<MineNbItem>,
  /**
   * the documents the items of kind `doc` name (an item whose document is not here: it was deleted)
   */
  docs: Array<MineDocInfo>,
  /**
   * the marks the items of kind `mark` name
   */
  marks: Array<MineMark>,
  /**
   * the version that keeps the text of a notebook an older version wrote in the editor (`mine_doc_ver` reads it)
   */
  before: number | null, };
  type MineNbItem = { id: number,
  /**
   * note | link | doc | mark | search | task | image | file | url | div
   */
  kind: string,
  /**
   * the words: a note's, a task's, a picture's caption, the name given to a link, a file, an address or a search,
   * a divider's name
   */
  text: string,
  /**
   * a book's path in the library (note, link), a file's path on the computer (file), the address (url), the
   * picture's name among the notebook's files (image)
   */
  path: string,
  /**
   * the place in a book as it is written: "בראשית א, ג"
   */
  label: string,
  /**
   * the passage's number in the book (−1 = the book itself) and its key when it has one
   */
  i: number, k: string,
  /**
   * a document or a mark, named by the moment it was made (its number is another on another computer)
   */
  of: number,
  /**
   * a saved search: the search itself, the window's JSON text
   */
  q: string,
  /**
   * a task that was done
   */
  done: boolean,
  /**
   * made, and last changed (ms)
   */
  t: number, mt: number,
  /**
   * deleted then (it stays thirty days: the undo)
   */
  gone?: number, };
  type MinePublished = {
  /**
   * the main book's place among the added books (`folder/name.txt`)
   */
  main: string, title: string, author: string, texts: Array<MinePublishedText>,
  /**
   * a document written on a limited book: the library book (its path when the document was made) its texts stand
   * beside — `main` is then the first of them, and `texts` are all of them; "" = it has a main book of its own
   */
  on: string,
  /**
   * files of an earlier publishing that are no longer there
   */
  gone: Array<string>, };
  type MinePublishedDoc = { id: number, main: string, files: Array<string>, };
  type MinePublishedText = {
  /**
   * its place among the added books
   */
  file: string, title: string,
  /**
   * "dh" (a commentary by its opening words) or "par" (a parallel text); of a document on a limited book also "free"
   */
  kind: string, };
  type MoveArgs = {
  /**
   * the book's path as the marks have it, and its path now
   */
  from: string, to: string,
  /**
   * its title now
   */
  title?: string | null, };
  type NbDelArgs = { nb: number, id: number,
  /**
   * the deletion is undone
   */
  back?: boolean | null, };
  type NbOrderArgs = { nb: number,
  /**
   * the items in their new order (one not named keeps its place after them)
   */
  ids: Array<number>, };
  type NbPutArgs = {
  /**
   * the notebook
   */
  nb: number,
  /**
   * the item to change; none = a new one, of `kind`
   */
  id?: number | null, kind?: string | null, text?: string | null, path?: string | null, label?: string | null, i?: number | null, k?: string | null, of?: number | null, q?: string | null, done?: boolean | null,
  /**
   * a new item's place: right after this item (0 = first); not sent = last
   */
  after?: number | null, };
  type NetJsonArgs = { url: string,
  /**
   * the key of a private library
   */
  token?: string | null, };
  type Nothing = Record<symbol, never>;
  type OcrAvailable = { engine: boolean, hebrew: boolean, };
  type OcrImageArgs = {
  /**
   * a page's picture drawn by the viewer: PNG, base64
   */
  png: string, };
  type OfBook = { book: string, };
  type OfDoc = { id: number, };
  type OfDocFile = { doc: number, name: string, };
  type OfDocId = { id: number, };
  type OfDocTexts = { id: number, };
  type OfDocVer = {
  /**
   * the version's number
   */
  id: number,
  /**
   * true = take the version away
   */
  del?: boolean | null, };
  type OfId = { id: number,
  /**
   * true = bring a deleted one back; not sent = take it out
   */
  back?: boolean | null, };
  type OfJob = { job: number, };
  type OfLimited = { id: number, };
  type OfName = { name: string, };
  type OfNb = { id: number, };
  type OfPacks = { packs: Array<string>, };
  type OfPath = { path: string, };
  type OfPaths = { paths: Array<string>, };
  type OpenUrlArgs = { url: string, };
  type OtzLines = {
  /**
   * the books the links name, each once
   */
  n: Array<string>,
  /**
   * by the entry's number in the book: the JSON text of its links
   */
  by: { [key in string]: string }, };
  type OtzLinesArgs = { b: BookRef,
  /**
   * the book's [name, title]
   */
  names?: Array<string> | null,
  /**
   * the links folder
   */
  otz?: string | null, };
  type OtzdbBookArgs = { path: string, id?: number | null,
  /**
   * only so many lines from the book's start
   */
  lines?: number | null, };
  type PackApplyDeltaArgs = {
  /**
   * the pack in use, the update's file, and where the updated pack is written
   */
  old: string, delta: string, out: string, };
  type PackAt = { path: string, };
  type PackBookArgs = { path: string, id?: number | null, };
  type PackCredits = { id: string | null, name: string | null, credits: string, };
  type PackExportArgs = { path: string,
  /**
   * the file the user chose
   */
  dest: string, };
  type PackExporting = { job: number, out: string, index: boolean, };
  type PackImportArgs = {
  /**
   * the file the user received
   */
  src: string,
  /**
   * the program's copy it replaces (else the copy is named by the pack's id)
   */
  out?: string | null, };
  type PackImported = { job: number | null, out: string, id: string, };
  type PackIndexBuild = { state: string, };
  type PackIndexEnsured = { started: Array<string>, };
  type PackIndexStatus = { id: string,
  /**
   * the pack's books, and how many of them the index was made from (as they are now)
   */
  books: number, covered: number,
  /**
   * a ready index of the pack is in use, and its version
   */
  index: boolean, version: string | null,
  /**
   * the index's format is the one before this program's: it is searched more slowly until a new one comes
   */
  old: boolean,
  /**
   * the index is of a version from before some of the pack's books were kept for Otzaria's own users, and holds
   * their words: an export goes with the pack's own new index, or with none
   */
  guarded: boolean, path: string,
  /**
   * the pack gets its index by download, with its updates: it is never built here
   */
  manifest: boolean,
  /**
   * a build under way, or the last one that failed: `waiting`, `running`, `error`
   */
  state?: string, error?: string | null, done?: number, total?: number, };
  type PackInfo = { id: string | null, name: string | null, kind: string | null, version: string | null, books_hash: string | null, update_url: string | null, update_token: string | null,
  /**
   * an update file only: the version it was made from, that version's `books_hash`, and the one it gives
   */
  delta_from: string | null, delta_from_hash: string | null, target_hash: string | null, has_credits: boolean,
  /**
   * "no" = the pack is never exported whole (its books may be, each by itself, unless the meta `export_block` names them)
   */
  export: string | null, };
  type PackSwapArgs = {
  /**
   * the pack in use
   */
  target: string,
  /**
   * the finished file that replaces it
   */
  new: string, };
  type PackSwapped = {
  /**
   * in place now; `false` = it waits as `<pack>.okpack.next` for the next start
   */
  now: boolean, };
  type PackUpdateFileArgs = {
  /**
   * the update file the user received, and the installed packs it may belong to
   */
  src: string, packs?: Array<string> | null, };
  type PackUpdating = { job: number | null, already?: boolean, out: string, version: string, name: string, };
  type PdfAvailable = { ok: boolean,
  /**
   * How many threads draw pages.
   */
  workers?: number,
  /**
   * Why it is not here.
   */
  why?: string, };
  type PdfExportArgs = { path: string,
  /**
   * The file to write.
   */
  out: string,
  /**
   * The first and the last page (from 1, both included); without them, the whole document.
   */
  from?: number | null, to?: number | null, };
  type PdfPageArgs = { path: string,
  /**
   * The page, from 0.
   */
  page: number,
  /**
   * The size of the whole page's picture, in pixels.
   */
  w: number, h: number,
  /**
   * Quarter turns.
   */
  rot?: number | null,
  /**
   * Only the part `cw`×`ch` at (`x`, `y`) of that picture.
   */
  x?: number | null, y?: number | null, cw?: number | null, ch?: number | null, };
  type PdfPageOf = { path: string, page: number, };
  type PdfPrintArgs = { path: string,
  /**
   * The printer's name, as `print_printers` lists it.
   */
  printer: string,
  /**
   * The sheets in their order, each the pages on it (from 1) as they stand from left to right: one, or two side by side.
   */
  sheets: Array<Array<number>>, copies?: number,
  /**
   * "one" | "long" | "short"; without it, as the printer is set.
   */
  duplex?: string,
  /**
   * false = black and white; without it, as the printer is set.
   */
  color?: boolean,
  /**
   * The paper, `[width mm, height mm]`, one of the printer's own; without it, the printer's usual paper.
   */
  paper?: Array<number>,
  /**
   * Quarter turns of the document, as it is shown (0–3).
   */
  rot?: number,
  /**
   * The job's name in the printer's queue.
   */
  name?: string, };
  type PdfPrintState = {
  /**
   * A job runs now.
   */
  on: boolean,
  /**
   * The sheets already drawn, of `total`.
   */
  done: number, total: number, };
  type PdfPrinted = { sheets: number, };
  type PlaceMove = {
  /**
   * the folder the user chose; none = back to the program's own
   */
  dir: string | null, };
  type PlaceStatus = {
  /**
   * the folder they are in
   */
  dir: string,
  /**
   * another folder than the program's own
   */
  moved: boolean,
  /**
   * that folder is not there now: its drive is not connected
   */
  missing: boolean,
  /**
   * bytes
   */
  size: number,
  /**
   * where they are being moved to
   */
  to: string | null,
  /**
   * all is copied: the next start of the program ends the move
   */
  ready: boolean, running: boolean, done: number, total: number, error: string | null, };
  type Progress = { running: boolean, phase: string, total: number, done: number, current: string, errors: number, indexed_files: number, last_finished: number | null, };
  type QkFindArgs = {
  /**
   * What was typed.
   */
  q?: string | null,
  /**
   * How many books at most (40).
   */
  max?: number | null,
  /**
   * The books read last: { id: its place in the history, 0 the newest }.
   */
  recent?: { [key in string]: number } | null, };
  type QkFound = {
  /**
   * The books found, the best first: the base texts (ספרי יסוד) whose names fit first, a group of their own.
   */
  ids: Array<number>,
  /**
   * How many of `ids` are that group.
   */
  base: number,
  /**
   * What was typed, made Hebrew: it was typed with the English keyboard (crtah, → בראשית), and searched so.
   */
  typed: string | null,
  /**
   * A place in a book is what was typed (רמב"ם תשובה ג, ב"ק ב.): the book, and what follows its name.
   */
  place: QkPlace | null, };
  type QkIndexArgs = {
  /**
   * The library's books, a row each: [id, title, name, folders (a / between them), author, a book of the
   * user's own, its place among the base texts from 1 (0: none of them), its number in the engine's scan (-1: none)]. Read where they are in the request: a library is
   * tens of thousands of rows.
   */
  books: Array<[number, string, string, string, string, boolean, number, number]>,
  /**
   * The engine's scan the numbers are of (`lib_scan`): the books' other names are taken from it.
   */
  scan?: number | null, };
  type QkPlace = {
  /**
   * The books of that name (its copies in several libraries), the best first.
   */
  ids: Array<number>,
  /**
   * Its numbers in letters; after a daf's number its side, "." or ":".
   */
  rest: Array<string>, };
  type RefsTo = {
  /**
   * the citing books' keys, each once
   */
  n: Array<string>,
  /**
   * by the place cited ("chapter|verse", "daf-side|"): "book no.,line,book no.,line,…", the book by its
   * number in `n`
   */
  by: { [key in string]: string }, };
  type Root = { path: string, name: string, };
  type SaveSettingsArgs = { settings: Settings, };
  type SaveTextArgs = { path: string, text: string, };
  type ScreenShot = { png: string, w: number, h: number, };
  type SearchAbbr = {
  /**
   * the first of the search's words it stands for, and how many words
   */
  at: number, n: number,
  /**
   * the other wording: an abbreviation's reading, or the abbreviation of the words
   */
  form: string,
  /**
   * the abbreviation itself, as the dictionary writes it
   */
  abbr: string,
  /**
   * `form` is the abbreviation (the words typed are its reading)
   */
  short: boolean,
  /**
   * how sure the reading is: 3 sure, 2 nearly sure, 1 doubtful
   */
  grade: number,
  /**
   * it is searched: a sure one by itself, another when the user chose it — unless the user took it out
   */
  on: boolean,
  /**
   * in how many of the lines found (`corpus_hits`)
   */
  lines: number, };
  type SearchFormsArgs = { terms: Array<SearchTerm>, };
  type SearchGap = { lo: number, hi: number, };
  type SearchOpts = { q: string, prefixes?: boolean | null,
  /**
   * all plain words within this many words of each other
   */
  near?: number | null, roots?: Array<string>, exts?: Array<string>, from?: number | null, to?: number | null,
  /**
   * "rel" | "name" | "date" | "date_asc"
   */
  sort?: string, offset?: number, limit?: number, names_only?: boolean, };
  type SearchParseArgs = { text: string,
  /**
   * A family: its forms.
   */
  fams?: { [key in string]: Array<string> },
  /**
   * A saved search: its line.
   */
  saved?: { [key in string]: string }, };
  type SearchParsed = { text: string, q: SearchQuery, notes: Array<string>, words: Array<SearchWord>,
  /**
   * '' = by the distances, 'sent' = in one sentence, 'line' = in the paragraph.
   */
  range: string,
  /**
   * All the words within so many words, in any order ({5}); 0 = by the distances.
   */
  within: number, };
  type SearchPrep = {
  /**
   * What to search: the text itself when nothing was changed.
   */
  text: string,
  /**
   * The text as typed, when its words were typed with the English keyboard and were made Hebrew.
   */
  keyboard: string | null,
  /**
   * A question written freely: only the words worth searching were kept.
   */
  question: boolean,
  /**
   * The words of the question that were left out.
   */
  dropped: Array<string>, };
  type SearchPrepArgs = { text: string,
  /**
   * The smart search: the words that ask and join are left out of any text, not only of a question.
   */
  smart?: boolean, };
  type SearchQuery = {
  /**
   * 'par' = lines like the passage `par` (parallels); any other = the words of `terms`.
   */
  mode: string, terms: Array<SearchTerm>,
  /**
   * Words that must not be in the line.
   */
  not?: string,
  /**
   * All the words within so many words of each other ([`proximity`]).
   */
  dist?: number,
  /**
   * The words in the order they were typed.
   */
  order?: boolean,
  /**
   * The lines' notes are searched too.
   */
  notes?: boolean, par?: string,
  /**
   * Words that must not be in the line, each with its own additions (the syntax's -word).
   */
  nots?: Array<SearchTerm>,
  /**
   * From each word to the next, how far apart (the syntax's [1:4]); none = by `dist` and `order`.
   */
  gaps?: Array<SearchGap>,
  /**
   * The headings are searched too (a heading is found as a line is).
   */
  heads?: boolean,
  /**
   * 'sent' = all the words in one sentence, 'line' = anywhere in the line, in any order; '' = by the gaps.
   */
  range?: string,
  /**
   * The smart search: not every word must be found (`smart_need`), the words stand near one another in the
   * line (`SMART_GAP`), and a line answers better the more of the words it has, the nearer each is to the word
   * typed (`Term::grade`) and the closer they stand (`Search::relevance_smart`).
   */
  smart?: boolean,
  /**
   * The smart search: what each word weighs (a rare word more than a common one), so the word left out is the
   * common one. The engine fills it from the index (`Corpus::found`); without it the words weigh alike.
   */
  weights?: Array<number>,
  /**
   * The smart search: only lines that have every word. The engine searches so first, and adds the lines that
   * lack a word only where these are few (`SMART_PLENTY`, `Corpus::found`).
   */
  whole?: boolean,
  /**
   * The smart search: other wordings of the words that the user chose to search too — a reading of an
   * abbreviation typed, or the abbreviation of words typed (`abbr.rs`; the sure ones are searched by themselves).
   */
  open?: Array<string>, };
  type SearchResult = { total: number, hits: Array<Hit>, took_ms: number, highlight: Highlight, prefixes: boolean, error: string | null, };
  type SearchTerm = { text: string, pre?: boolean, plene?: boolean, suf?: boolean,
  /**
   * Approximately: a letter or two otherwise (a misprint, a misread scan) still finds it (`=` of the syntax).
   */
  approx?: boolean,
  /**
   * Other forms of the word's root too, by the grammar's rules (`stem.rs`): the smart search.
   */
  stem?: boolean,
  /**
   * Forms of the word that are not wanted (the user took them out of the forms found): a line's word that is
   * one of them is not the word.
   */
  less?: Array<string>, };
  type SearchWord = {
  /**
   * The word: letters and * ? ~ (ס/ש) @; alternatives apart by / (עץ/אילן).
   */
  w: string, pre: boolean, suf: boolean, plene: boolean, approx: boolean,
  /**
   * Not in the line.
   */
  neg: boolean,
  /**
   * The next word stands `lo`..`hi` words after this one (1, 1 = right after it).
   */
  lo: number, hi: number, };
  type SearchWriteArgs = { fams?: { [key in string]: Array<string> }, words: Array<SearchWord>,
  /**
   * '' = by the distances, 'sent' = in one sentence, 'line' = in the paragraph.
   */
  range: string,
  /**
   * All the words within so many words, in any order ({5}); 0 = by the distances.
   */
  within: number, };
  type SearchWritten = { text: string, q: SearchQuery, };
  type SetTextArgs = { path: string, text: string,
  /**
   * how the text was made (`ocr` when not said)
   */
  status?: string | null, };
  type Settings = { roots: Array<Root>, prefixes: boolean, ocr: boolean, watch: boolean,
  /**
   * free-form UI preferences (theme, font size …) kept by the front end
   */
  ui: any, };
  type SettingsBackupArgs = {
  /**
   * the settings, as the JSON text the window made
   */
  text: string,
  /**
   * made by the program itself: only the newest of these are kept
   */
  auto?: boolean | null, note?: string | null, };
  type SettingsText = { text: string, };
  type TextGrepArgs = {
  /**
   * the books to search, in order (one that is no book is passed over, and counted)
   */
  books: Array<BookSrc | null>, q?: string | null, ignoreMarks?: boolean | null, whole?: boolean | null, regex?: boolean | null,
  /**
   * at most so many lines (3000), in about so many milliseconds (250)
   */
  max?: number | null, ms?: number | null, };
  type TextLocate = {
  /**
   * the first and the last entry of the book that hold the passage; none when the book does not hold it
   */
  from: number | null, to: number | null,
  /**
   * how much of the passage was found there, 0–1
   */
  part: number, };
  type TextLocateArgs = { c: BookRef,
  /**
   * the passage's words
   */
  text: string, };
  type TextsCompare = {
  /**
   * The places that differ, words side by side counted once.
   */
  changes: number,
  /**
   * Of every text, how many of the first text's words it has as they are, in thousandths (the first: 1000).
   */
  alike: Array<number>, rows: Array<CmpRow>, };
  type TextsCompareArgs = {
  /**
   * The paragraphs of every text; all are compared with the first.
   */
  texts: Array<Array<string>>,
  /**
   * The texts (by number) that already stand row against row with the first (a book whose lines are linked to
   * its lines): each row is compared alone.
   */
  aligned?: Array<number> | null,
  /**
   * Niqqud, cantillation and punctuation are no difference.
   */
  ignore?: boolean | null,
  /**
   * Full and defective spelling are no difference.
   */
  plene?: boolean | null,
  /**
   * A word written short and an acronym against its words are no difference.
   */
  abbr?: boolean | null, };
  type TextsExportArgs = {
  /**
   * The file to write.
   */
  path: string,
  /**
   * The texts' names, in their order.
   */
  names: Array<string>,
  /**
   * The paragraphs of every text; all are compared with the first.
   */
  texts: Array<Array<string>>,
  /**
   * The texts (by number) that already stand row against row with the first (a book whose lines are linked to
   * its lines): each row is compared alone.
   */
  aligned?: Array<number> | null,
  /**
   * Niqqud, cantillation and punctuation are no difference.
   */
  ignore?: boolean | null,
  /**
   * Full and defective spelling are no difference.
   */
  plene?: boolean | null,
  /**
   * A word written short and an acronym against its words are no difference.
   */
  abbr?: boolean | null, };
  type TouchArgs = { which: string, path: string,
  /**
   * into the list (the default) or out of it
   */
  on?: boolean | null, };
  type Untyped = any;
  type UserAll = {
  /**
   * when the window last changed it (its own clock, ms)
   */
  t: number,
  /**
   * each key's value, as the JSON text the window gave (in the order they were first kept)
   */
  data: Record<string, string>, };
  type UserKept = { t: number, n: number, };
  type UserPut = {
  /**
   * when the window changed them (its own clock, ms)
   */
  t?: number | null,
  /**
   * each key's new value, as JSON text
   */
  set?: Record<string, string>,
  /**
   * the keys to remove
   */
  del?: Array<string> | null,
  /**
   * the keys not in `set` are removed
   */
  replace?: boolean | null, };
  type UserTextKeys = { ks: Array<string>, };
  type UserTextPut = { k: string,
  /**
   * the text itself
   */
  v: string, };
  type Which = { which: string, };
  type WhoCites = { hits: Array<WhoCitesHit>,
  /**
   * Every form was searched to its end (else the time ran out first, and `next` goes on).
   */
  done: boolean,
  /**
   * Where to go on from (sent back as `from`).
   */
  next: Array<number>,
  /**
   * The forms searched, as written (for the window's note).
   */
  forms: Array<string>, };
  type WhoCitesArgs = {
  /**
   * The book's title.
   */
  title: string,
  /**
   * Its other names (`aliases` of the scan).
   */
  aliases?: Array<string> | null,
  /**
   * The place: a chapter (or a daf: daf·2, +1 for its second side) …
   */
  u: number,
  /**
   * … and a verse (0 for a daf, or a book of one level).
   */
  v: number,
  /**
   * The place is a daf.
   */
  daf?: boolean,
  /**
   * Books (their keys) to leave out.
   */
  skip?: Array<string> | null,
  /**
   * Where the last answer stopped (its `next`).
   */
  from?: Array<number> | null,
  /**
   * For about how long (1.5 s).
   */
  ms?: number | null, };
  type WhoCitesHit = {
  /**
   * the book (its key)
   */
  k: string,
  /**
   * the line
   */
  l: number,
  /**
   * the line's text around the citation, the citation's words marked
   */
  snip: string, };
  type WordLine = {
  /**
   * the entry's number in its book
   */
  i: number, html: string, };
  type WordLink = { c: number, i: number, s: number, e: number,
  /**
   * the very word there that translates them (a targum)
   */
  own?: number,
  /**
   * a passage that is only a part of the entry: the number of its bold words (`<b>`) it begins at, and the
   * one the next passage begins at (none = to the entry's end)
   */
  part?: [number, number | null], };
  type WordLinks = {
  /**
   * the lines of the base text that are spoken of
   */
  lines: Array<LineWords>,
  /**
   * for each of `books`
   */
  books: Array<BookWords>, };
  type WordLinksArgs = {
  /**
   * the lines of the chapter: an opening may go over two verses, or be of another verse
   */
  lines: Array<WordLine>,
  /**
   * the line spoken of, by its number (`i`)
   */
  at: number, books: Array<WordLinksBook>, };
  type WordLinksBook = {
  /**
   * its title: a targum that goes word for word is known by it
   */
  title: string,
  /**
   * what it says on the line, in its order
   */
  rows: Array<WordRow>, };
  type WordRow = {
  /**
   * the entry's number in its book
   */
  i: number, html: string,
  /**
   * the first and the last line of the base text it is placed on, when they are several (a passage on verses א–ג)
   */
  on?: [number, number] | null, };
  type WorkAll = { jobs: Array<WorkJob>, recs: Array<WorkRec>, goals: Array<WorkGoal>, kinds: Array<WorkKind>, pays: Array<WorkPay>, lists: Array<WorkList>, tasks: Array<WorkTask>, seders: Array<WorkSeder>,
  /**
   * the days a seder was marked kept
   */
  marks: Array<WorkSederMark>,
  /**
   * the reports issued to clients
   */
  reports: Array<WorkReport>, };
  type WorkBalance = {
  /**
   * the client
   */
  job: number,
  /**
   * the time worked for him (ms)
   */
  ms: number,
  /**
   * what the hours earned at their pay
   */
  hourly: number,
  /**
   * the prices agreed for whole jobs of his
   */
  fixed: number,
  /**
   * what he has paid
   */
  paid: number,
  /**
   * the VAT on what is due (hourly + fixed), to the agora, for a client whose account counts it (else 0),
   * and its rate, percent
   */
  vat: number, vatp: number,
  /**
   * what is left to pay: hourly + fixed + vat − paid (below zero = he paid ahead)
   */
  owed: number,
  /**
   * the day of his last payment ("" = none)
   */
  last: string,
  /**
   * the money all of it is in ("" = the shekel)
   */
  cur: string, };
  type WorkCash = {
  /**
   * the payments received, the expenses, and what is left of the one after the other
   */
  paid: number, costs: number, left: number,
  /**
   * the same in every other money: [sign, received, spent]
   */
  other: [string, number, number][], };
  type WorkCashArgs = {
  /**
   * the days asked for, "2026-01-01" … "2026-12-31", both inside
   */
  from: string, to: string, };
  type WorkDay = {
  /**
   * "2026-12-24"
   */
  day: string,
  /**
   * "כ"ד כסלו תשפ"ז"
   */
  heb: string,
  /**
   * 0 = Sunday … 6 = Shabbat
   */
  dow: number, ms: number,
  /**
   * what the day earned in shekels, and in each other money: [sign, sum]
   */
  pay: number, other: [string, number][],
  /**
   * the day's time by job: [job, ms], the longest first
   */
  by: [number, number][],
  /**
   * in the order of the day (empty when `lean`)
   */
  recs: Array<WorkRecRow>, };
  type WorkDays = {
  /**
   * the days that have records, the newest first
   */
  days: Array<WorkDay>,
  /**
   * the sums by the job each record is its own (not rolled up into the jobs above)
   */
  jobs: Array<WorkJobSum>,
  /**
   * the same sums by the kind of work (`job` is the kind's number here; 0 = the records that say none)
   */
  kinds: Array<WorkJobSum>, ms: number,
  /**
   * the time charged (ms: `ms` with each record rounded as its client is charged)
   */
  bill: number, pay: number, other: [string, number][], n: number, };
  type WorkDaysArgs = {
  /**
   * the days asked for, "2026-12-01" … "2026-12-31", both inside (by the user's clock)
   */
  from: string, to: string,
  /**
   * only this job and what is inside it
   */
  job?: number | null,
  /**
   * only records whose line, details or job have these words
   */
  q?: string | null,
  /**
   * only records of this kind of work
   */
  kind?: number | null,
  /**
   * true = without the records themselves (the charts)
   */
  lean?: boolean | null, };
  type WorkExport = {
  /**
   * the file to write
   */
  path: string, from: string, to: string, job?: number | null, q?: string | null, kind?: number | null,
  /**
   * the VAT to add under the sum, in percent: only where the whole sum is shekels
   */
  vat?: number | null, };
  type WorkGap = { from: number, to: number, };
  type WorkGapArgs = { from: number, to: number, };
  type WorkGapDone = {
  /**
   * "keep" = the work went on: nothing changes; "break" = it did not: the stretch becomes a break and the
   * clock goes on; "stop" = it did not, and the record ends where the stretch began
   */
  how: string,
  /**
   * the moment the work really stopped, when it is not the gap's start (inside the gap)
   */
  from?: number | null, };
  type WorkGoal = { id: number,
  /**
   * "day", "week", "month", or "total": the whole of a job (a book of 220 hours)
   */
  per: string,
  /**
   * the job it is about, with what is inside it (0 = all the work)
   */
  job: number,
  /**
   * the minutes aimed at
   */
  mins: number, };
  type WorkGoalRow = {
  /**
   * worked in its period so far (ms)
   */
  ms: number,
  /**
   * a goal of a whole job: the day its first record was on ("" = none yet), to say its pace
   */
  since: string, id: number,
  /**
   * "day", "week", "month", or "total": the whole of a job (a book of 220 hours)
   */
  per: string,
  /**
   * the job it is about, with what is inside it (0 = all the work)
   */
  job: number,
  /**
   * the minutes aimed at
   */
  mins: number, };
  type WorkGoalsArgs = {
  /**
   * today, the first day of this week and of this month, by the user's clock and choice ("2026-12-24")
   */
  day: string, week: string, month: string, };
  type WorkHebMonth = {
  /**
   * the month: its days, "טבת תשפ"ז"
   */
  month: WorkSpan,
  /**
   * the year, Tishrei to Elul: its days, "תשפ"ז"
   */
  year: WorkSpan,
  /**
   * the year's months in their order, each with its days and its name alone
   */
  months: Array<WorkSpan>,
  /**
   * the month before and the month after (the arrows), and the same of the year
   */
  prev: string, next: string, prev_year: string, next_year: string, };
  type WorkJob = {
  /**
   * its number (0 or absent in a new one)
   */
  id: number,
  /**
   * the job it is inside (0 = a client, the top level)
   */
  parent: number, name: string, details: string,
  /**
   * its colour in the lists and the charts ("" = its parent's)
   */
  color: string,
  /**
   * the pay for an hour (none = its parent's)
   */
  rate?: number | null,
  /**
   * a price agreed for the whole job, whatever the hours (then its records earn nothing by the hour)
   */
  fixed?: number | null,
  /**
   * what its output is counted in ("עמודים", "סימנים"; "" = not counted)
   */
  unit: string,
  /**
   * not offered when a clock is started
   */
  hidden: boolean,
  /**
   * its place among its siblings
   */
  ord: number,
  /**
   * made (ms)
   */
  t: number,
  /**
   * the kind of work usually done on it (0 = none said here: its parent's), which the clock takes
   */
  kind: number,
  /**
   * the pay for an hour of a kind of work on this job, where it is not the job's own: [kind, pay]
   */
  rates: [number, number][],
  /**
   * the pay for an hour as it changed: [day "2026-12-21", pay], the oldest first. A record that began on that
   * day or after it earns that pay, one before it the pay of the change before, and before them all `rate` —
   * so a pay raised today leaves the hours already worked as they were
   */
  since: [string, number][],
  /**
   * a client's: the money he pays in, as its sign ("$"; "" = the shekel), for his pay, account and report
   */
  cur: string,
  /**
   * a client's: every record's time is charged rounded to the nearest so many minutes (0 = as it was worked)
   */
  round: number,
  /**
   * a standing note, shown beside the clock whenever work on the job (or inside it) begins
   */
  memo: string,
  /**
   * a client's who pays in shekels: his account counts what is due with VAT at this rate, percent (0 = without)
   */
  vat: number, };
  type WorkJobRow = {
  /**
   * deleted, and listed only because records are still its
   */
  gone: boolean,
  /**
   * the time worked on it (ms), and its records
   */
  ms: number, n: number,
  /**
   * the output counted
   */
  out: number,
  /**
   * the start of its last record (0 = none)
   */
  last: number,
  /**
   * its number (0 or absent in a new one)
   */
  id: number,
  /**
   * the job it is inside (0 = a client, the top level)
   */
  parent: number, name: string, details: string,
  /**
   * its colour in the lists and the charts ("" = its parent's)
   */
  color: string,
  /**
   * the pay for an hour (none = its parent's)
   */
  rate?: number | null,
  /**
   * a price agreed for the whole job, whatever the hours (then its records earn nothing by the hour)
   */
  fixed?: number | null,
  /**
   * what its output is counted in ("עמודים", "סימנים"; "" = not counted)
   */
  unit: string,
  /**
   * not offered when a clock is started
   */
  hidden: boolean,
  /**
   * its place among its siblings
   */
  ord: number,
  /**
   * made (ms)
   */
  t: number,
  /**
   * the kind of work usually done on it (0 = none said here: its parent's), which the clock takes
   */
  kind: number,
  /**
   * the pay for an hour of a kind of work on this job, where it is not the job's own: [kind, pay]
   */
  rates: [number, number][],
  /**
   * the pay for an hour as it changed: [day "2026-12-21", pay], the oldest first. A record that began on that
   * day or after it earns that pay, one before it the pay of the change before, and before them all `rate` —
   * so a pay raised today leaves the hours already worked as they were
   */
  since: [string, number][],
  /**
   * a client's: the money he pays in, as its sign ("$"; "" = the shekel), for his pay, account and report
   */
  cur: string,
  /**
   * a client's: every record's time is charged rounded to the nearest so many minutes (0 = as it was worked)
   */
  round: number,
  /**
   * a standing note, shown beside the clock whenever work on the job (or inside it) begins
   */
  memo: string,
  /**
   * a client's who pays in shekels: his account counts what is due with VAT at this rate, percent (0 = without)
   */
  vat: number, };
  type WorkJobSum = { job: number, ms: number, pay: number, other: [string, number][], out: number, n: number, };
  type WorkKind = { id: number, name: string,
  /**
   * the general pay for an hour of it (none = the job's)
   */
  rate?: number | null, ord: number, t: number, };
  type WorkList = { id: number, name: string, ord: number, t: number, };
  type WorkMonth = {
  /**
   * the month's first and last day, "2026-12-01", and its name: "דצמבר 2026", or "טבת תשפ"ז" for a Hebrew one
   */
  from: string, to: string, title: string,
  /**
   * the months of the other calendar it runs over: "כסלו – טבת תשפ"ז" / "דצמבר 2026 – ינואר 2027"
   */
  heb: string,
  /**
   * the sedarim of the days that passed (today among them): how many held, how many were kept
   */
  sd: [number, number], cells: Array<WorkMonthDay>, ms: number, pay: number, other: [string, number][],
  /**
   * the days that have work in them
   */
  worked: number,
  /**
   * the month's working days: all, those that passed (today is one of them once it has work), those left
   */
  all: number, passed: number, left: number,
  /**
   * the time worked for a working day that passed (ms; 0 = none passed)
   */
  pace: number,
  /**
   * where the month ends at that pace (ms): what was worked + the pace over the days left
   */
  forecast: number,
  /**
   * the month's goal for all the work (ms), when there is one, and what each day left needs to reach it
   */
  goal: number | null, need: number | null, };
  type WorkMonthArgs = {
  /**
   * "2026-12"
   */
  month: string,
  /**
   * today by the user's clock, "2026-12-24"
   */
  today: string,
  /**
   * the weekdays the user works on, 0 = Sunday … 5 = Friday (not sent = Sunday to Thursday)
   */
  days?: Array<number> | null,
  /**
   * in the land of Israel (so when none is said): the festivals' second days
   */
  israel?: boolean | null,
  /**
   * a day, "2026-12-24": the board is of the HEBREW month that day is in (the user's choice), not of `month`
   */
  heb?: string | null, };
  type WorkMonthDay = {
  /**
   * "2026-12-24"
   */
  day: string,
  /**
   * the day of the civil month, 1 … 31
   */
  d: number,
  /**
   * the day of the Hebrew month in letters, "י"ד", and the month's name where it begins (and at the first square)
   */
  hd: string, hm: string,
  /**
   * the civil month's name where it begins (and at the first square): for a board of a Hebrew month
   */
  gm: string,
  /**
   * the sedarim of the day's order that hold on the day, and how many of them were kept
   */
  sd: [number, number],
  /**
   * 0 = Sunday … 6 = Shabbat
   */
  dow: number,
  /**
   * "work" a day the user works on, "rest" one he does not, "yt" Shabbat or a festival
   */
  kind: string,
  /**
   * what the calendar says of the day (a festival, a fast, Rosh Chodesh), "" = nothing
   */
  note: string, ms: number, pay: number,
  /**
   * the day's time by job: [job, ms], the longest first
   */
  by: [number, number][], };
  type WorkNow = {
  /**
   * the running record
   */
  rec?: WorkRec | null,
  /**
   * the time worked in it so far (ms)
   */
  ms: number,
  /**
   * the engine's clock (ms)
   */
  now: number,
  /**
   * the last moment the program said it was open with the clock running (0 = never): far behind `now`, the
   * computer was off or the program closed, and the user is asked until when the work went on
   */
  beat: number,
  /**
   * the job of the last record, to go on with
   */
  last_job: number,
  /**
   * a stretch the user was away from the computer in while this clock ran, waiting for his answer
   */
  gap?: WorkGap | null, };
  type WorkOfDay = {
  /**
   * "2026-12-24"
   */
  day: string,
  /**
   * in the land of Israel (so when none is said): the festivals' second days
   */
  israel?: boolean | null, };
  type WorkOfId = { id: number,
  /**
   * true = bring a deleted one back; not sent = take it out
   */
  back?: boolean | null, };
  type WorkOrder = {
  /**
   * the tasks (or the lists, or the sedarim) in their new order
   */
  ids: number[],
  /**
   * what is ordered: "task" (when not sent) | "list" | "seder"
   */
  of?: string | null, };
  type WorkPause = {
  /**
   * true = a break begins, false = it ends
   */
  on: boolean, at?: number | null, };
  type WorkPay = { id: number,
  /**
   * the client that paid (a job inside one is taken as its client)
   */
  job: number,
  /**
   * the day it was paid, "2026-12-24"
   */
  day: string, amount: number, note: string,
  /**
   * true = an expense of the user's own (paper, a program, a sub-editor), not a payment received; its `job`
   * is the client it was spent for, or 0 = for the work at large
   */
  out: boolean,
  /**
   * how it was paid, in the user's words ("העברה בנקאית", "מזומן"), and the number of the receipt given for it
   */
  how: string, receipt: string, };
  type WorkPaysArgs = {
  /**
   * only this client's (not sent = every payment)
   */
  job?: number | null,
  /**
   * true = the expenses, not the payments received
   */
  out?: boolean | null, };
  type WorkQuote = {
  /**
   * the agreed price
   */
  fixed: number,
  /**
   * the time worked on the job and inside it (ms)
   */
  ms: number,
  /**
   * what an hour of it came to: the price over the hours (0 while nothing was worked)
   */
  hour: number,
  /**
   * what the same records would have earned by the hour — each at the pay it would have had with no agreed
   * price — and the pay for an hour that this comes to (0 = no pay by the hour is set anywhere above the job)
   */
  by_hour: number, rate: number,
  /**
   * the money all of it is in ("" = the shekel)
   */
  cur: string, };
  type WorkRec = { id: number, job: number,
  /**
   * began, and ended (none = the clock is running), ms UTC
   */
  start: number, end?: number | null,
  /**
   * the minutes the user's clock was ahead of UTC when it began
   */
  off: number,
  /**
   * the breaks inside it (ms)
   */
  brk: number,
  /**
   * a break that is still on began then
   */
  paused?: number | null,
  /**
   * what was done, in a line
   */
  note: string, details: string,
  /**
   * the output, in the job's unit
   */
  out?: number | null,
  /**
   * the kind of work (0 = not said)
   */
  kind: number,
  /**
   * the task of the tasks' lists it was worked on, 0 = none
   */
  task: number, };
  type WorkRecRow = {
  /**
   * the time worked (ms) and what it earned by the hour
   */
  ms: number, pay: number,
  /**
   * the time charged for it (ms): the time worked, rounded where its client is charged so
   */
  bill: number,
  /**
   * the money `pay` is in ("" = the shekel)
   */
  cur: string,
  /**
   * the minutes from the day's midnight to its start, by the user's clock
   */
  at: number, id: number, job: number,
  /**
   * began, and ended (none = the clock is running), ms UTC
   */
  start: number, end?: number | null,
  /**
   * the minutes the user's clock was ahead of UTC when it began
   */
  off: number,
  /**
   * the breaks inside it (ms)
   */
  brk: number,
  /**
   * a break that is still on began then
   */
  paused?: number | null,
  /**
   * what was done, in a line
   */
  note: string, details: string,
  /**
   * the output, in the job's unit
   */
  out?: number | null,
  /**
   * the kind of work (0 = not said)
   */
  kind: number,
  /**
   * the task of the tasks' lists it was worked on, 0 = none
   */
  task: number, };
  type WorkReport = { id: number,
  /**
   * the client
   */
  job: number,
  /**
   * its days, "2026-12-01" … "2026-12-31", both inside
   */
  from: string, to: string,
  /**
   * the moment it was issued (ms)
   */
  t: number, };
  type WorkReportsArgs = {
  /**
   * only this client's (not sent = every report)
   */
  job?: number | null,
  /**
   * only those that have a day in common with these days
   */
  from?: string | null, to?: string | null, };
  type WorkSeder = { id: number, name: string,
  /**
   * its hours, in minutes from midnight
   */
  from: number, to: number,
  /**
   * its weekdays as bits, 1 = Sunday … 64 = Shabbat
   */
  days: number,
  /**
   * the job the clock runs on in it, 0 = none (a seder that is not work)
   */
  job: number, ord: number, t: number,
  /**
   * the days it does not hold on though they are its weekdays, as bits: 1 = the eve of Shabbat and of a
   * festival, 2 = the middle days of a festival (חול המועד)
   */
  skip: number,
  /**
   * true = the window says so when it begins (only while the program is open; never on Shabbat or a festival)
   */
  remind: boolean, };
  type WorkSederMark = {
  /**
   * the seder
   */
  id: number, day: string,
  /**
   * true = it was kept that day; false = the mark is taken off (in a backup every mark is one that is on)
   */
  on: boolean, };
  type WorkSederRow = { seder: WorkSeder,
  /**
   * the day asked for is one of its weekdays
   */
  on: boolean,
  /**
   * the user marked it kept on that day
   */
  marked: boolean,
  /**
   * the time the clock ran on its job that day
   */
  ms: number,
  /**
   * the seven days that end with the day asked for, the oldest first: 0 not its day, 1 not kept, 2 kept
   */
  week: Array<number>,
  /**
   * the day asked for is Shabbat or a festival; it is the eve of one (a reminder keeps quiet then)
   */
  quiet: boolean, eve: boolean, };
  type WorkSpan = { from: string, to: string, name: string, };
  type WorkStart = { job: number, note?: string | null,
  /**
   * the moment (ms; not sent = now)
   */
  at?: number | null,
  /**
   * the minutes the user's clock is ahead of UTC
   */
  off?: number | null,
  /**
   * the kind of work (not sent = the job's usual one)
   */
  kind?: number | null,
  /**
   * the task it is worked on (its time is then told beside the task)
   */
  task?: number | null, };
  type WorkStep = { text: string, done: boolean, };
  type WorkStop = {
  /**
   * the moment it ended (ms; not sent = now)
   */
  at?: number | null,
  /**
   * written at the end: what was done, and the output
   */
  note?: string | null, out?: number | null, };
  type WorkTask = { id: number,
  /**
   * its list; 0 = the general list, "משימות"
   */
  list: number, title: string, note: string, star: boolean,
  /**
   * the moment it was done (ms), none = not yet
   */
  done: number | null,
  /**
   * the day it was put into "היום שלי", "2026-12-24" (it is there on that day only), or empty
   */
  myday: string,
  /**
   * the day it is due, or empty
   */
  due: string,
  /**
   * how it repeats once done: "" | day | week | month | year | hmonth | hyear (the last two by the Hebrew calendar)
   */
  rep: string,
  /**
   * a job of the jobs' tree it belongs to, 0 = none
   */
  job: number, steps: Array<WorkStep>, ord: number, t: number,
  /**
   * sent with a save only: the minutes the user's clock is ahead of UTC (a task that repeats needs today's day)
   */
  off?: number,
  /**
   * the time it is expected to take, in minutes (0 = not said)
   */
  est: number,
  /**
   * the time the clock ran on it so far (ms): counted by the engine, never kept with the task
   */
  ms: number, };
  type WorkTaskPut = { id: number,
  /**
   * a task that repeats was done: the number of the task made for its next day
   */
  next: number | null, };
  type WorkTasks = { lists: Array<WorkList>, tasks: Array<WorkTask>, };
  type YkBackup = { files?: { [rel: string]: string } | null, inline?: { [rel: string]: string } | null, big?: number | null };
  type YkBackupArgs = {
  /**
   * the text files themselves, for a settings file the user carries away
   */
  inline?: boolean | null, };
  type YkExportArgs = {
  /**
   * the folder the user chose, and the name of the new folder made inside it
   */
  dir: string, name?: string | null, };
  type YkFile = { rel: string, };
  type YkImportArgs = {
  /**
   * a folder of the tool's files (only read)
   */
  dir: string,
  /**
   * its files win over the ones already here
   */
  replace?: boolean | null, };
  type YkMediaArgs = {
  /**
   * the user's files (only read)
   */
  paths?: Array<string> | null, };
  type YkModel = { name?: string | null, };
  type YkOpenText = { id?: string | null, html?: string | null, };
  type YkReadArgs = { rel: string,
  /**
   * a masechet made from the library is written with רִבִּי
   */
  ribi?: boolean | null, };
  type YkSearchArgs = { q?: string | null,
  /**
   * the masechtot to search, by their ids (all of them when none is said)
   */
  scope?: Array<string> | null, cur?: YkOpenText | null, ribi?: boolean | null, };
  type YkWriteArgs = { rel: string, text?: string | null, };
  type YkWriteB64Args = { rel: string,
  /**
   * (a video is tens of MB: it stays in the request)
   */
  b64: string, };

  interface Commands {
    added_info: { args: Nothing; answer: AddedInfo };
    added_mkdir: { args: AddedName; answer: boolean };
    added_move: { args: AddedMove; answer: string };
    added_put: { args: AddedPutArgs; answer: number };
    added_remove: { args: AddedName; answer: boolean };
    added_take: { args: AddedTake; answer: string };
    ai_claude: { args: AiSet; answer: AiStatus };
    ai_set: { args: AiSet; answer: AiStatus };
    ai_status: { args: Nothing; answer: AiStatus };
    align_pars: { args: AlignParsArgs; answer: Array<Array<[[number, number], [number, number]]>> };
    align_rows: { args: AlignRowsArgs; answer: Untyped };
    bad_files: { args: Nothing; answer: Array<string> };
    book_about: { args: BookAboutArgs; answer: BookAbout };
    book_around: { args: BookAroundArgs; answer: BookAround };
    book_lines: { args: BookLinesArgs; answer: Untyped };
    book_lines_many: { args: BookLinesManyArgs; answer: Untyped };
    book_map: { args: BookMapArgs; answer: Untyped };
    book_open: { args: BookRef; answer: Untyped };
    book_parse: { args: BookParseArgs; answer: Untyped };
    book_pic: { args: BookPic; answer: string | null };
    book_refs: { args: BookSrc; answer: Untyped };
    book_text: { args: BookSrc; answer: Untyped };
    cal_add: { args: CalAddArgs; answer: Untyped };
    cal_diff: { args: CalDiffArgs; answer: Untyped };
    cal_info: { args: CalDay; answer: Untyped };
    cal_months: { args: CalYear; answer: Untyped };
    cal_year: { args: CalEraYear; answer: Untyped };
    chat_ask: { args: ChatAsk; answer: string };
    chat_del: { args: ChatId; answer: boolean };
    chat_key: { args: ChatKey; answer: ChatStatus };
    chat_list: { args: Nothing; answer: Array<ChatRow> };
    chat_live: { args: ChatId; answer: ChatLive };
    chat_model: { args: ChatModelArgs; answer: ChatStatus };
    chat_open: { args: ChatId; answer: ChatShown };
    chat_own: { args: ChatOwn; answer: ChatStatus };
    chat_status: { args: Nothing; answer: ChatStatus };
    chat_stop: { args: ChatId; answer: boolean };
    clear: { args: Which; answer: boolean };
    clip_image: { args: Nothing; answer: ClipImage };
    clip_read: { args: Nothing; answer: ClipText };
    corpus_find: { args: CorpusFindArgs; answer: Untyped };
    corpus_hits: { args: CorpusHitsArgs; answer: CorpusHits };
    corpus_rows: { args: CorpusRowsArgs; answer: CorpusRows };
    corpus_scan: { args: CorpusScanArgs; answer: Untyped };
    corpus_status: { args: Nothing; answer: Untyped };
    corpus_sync: { args: CorpusSyncArgs; answer: Untyped };
    export: { args: ExportArgs; answer: number };
    ext_search_line: { args: ExtSearchArgs; answer: ExtSearchLine };
    ext_search_send: { args: ExtSearchArgs; answer: ExtSearchSent };
    ext_search_status: { args: Nothing; answer: ExtSearchStatus };
    feedback_flush: { args: Nothing; answer: FeedbackFlushed };
    feedback_list: { args: Nothing; answer: Array<FeedbackMine> };
    feedback_pending: { args: Nothing; answer: FeedbackPending };
    feedback_send: { args: FeedbackReport; answer: FeedbackSent };
    fonts_list: { args: FontsListArgs; answer: Array<Font> };
    fs_heads: { args: FsHeadsArgs; answer: Array<string | null> };
    fs_list: { args: OfPath; answer: Array<FsListed> };
    fs_sig: { args: OfPath; answer: FsSig };
    fs_stat: { args: OfPath; answer: FsStat };
    fs_walk: { args: OfPath; answer: Array<FsWalked> };
    garsinan_check: { args: GarsinanCheckArgs; answer: Untyped };
    garsinan_export: { args: GarsinanExportArgs; answer: Untyped };
    garsinan_find: { args: GarsinanPlace; answer: Untyped };
    garsinan_import: { args: OfPath; answer: Untyped };
    garsinan_remove: { args: Nothing; answer: null };
    garsinan_search: { args: GarsinanSearchArgs; answer: Untyped };
    garsinan_status: { args: Nothing; answer: Untyped };
    garsinan_toc: { args: Nothing; answer: Untyped };
    garsinan_unit: { args: GarsinanUnitArgs; answer: Untyped };
    gem: { args: GemArgs; answer: Untyped };
    gem_calc: { args: GemCalcArgs; answer: Untyped };
    gem_find: { args: GemFindArgs; answer: Untyped };
    gloss_links: { args: GlossLinksArgs; answer: WordLinks };
    has_word: { args: Nothing; answer: boolean };
    hcal_convert: { args: HcalConvertArgs; answer: Untyped };
    hcal_days: { args: HcalDaysArgs; answer: Untyped };
    hcal_diff: { args: HcalDiffArgs; answer: HcalDiff };
    hcal_hmonth: { args: HcalMonthArgs; answer: Untyped };
    hcal_places: { args: Nothing; answer: Untyped };
    hcal_year: { args: HcalYearArgs; answer: Untyped };
    hcal_zmanim: { args: HcalZmanimArgs; answer: Untyped };
    history_add: { args: HistoryAddArgs; answer: boolean };
    info: { args: OfPath; answer: Untyped };
    last_crash: { args: Nothing; answer: Untyped };
    lib_dates: { args: LibDatesArgs; answer: Untyped };
    lib_links: { args: LibLinksArgs; answer: Untyped };
    lib_scan: { args: LibScanArgs; answer: Untyped };
    limit_books: { args: LimitBooksArgs; answer: { [key in string]: Array<number> } };
    limit_state: { args: BookSrc; answer: LimitState | null };
    limit_take: { args: LimitTakeArgs; answer: LimitTaken };
    list: { args: Which; answer: Untyped };
    lock_open: { args: LockArgs; answer: LockState };
    lock_state: { args: LockArgs; answer: LockState };
    mark_ranges: { args: MarkRangesArgs; answer: Array<Array<number>> };
    measure: { args: MeasureArgs; answer: Measured };
    measures: { args: Nothing; answer: Array<MeasureKind> };
    meta_find: { args: MetaFindArgs; answer: MetaFound };
    mikdash_check: { args: MikdashCheckArgs; answer: Untyped };
    mikdash_remove: { args: MikdashModel; answer: null };
    mikdash_status: { args: Nothing; answer: Untyped };
    mine_ai_guide: { args: AiGuideArgs; answer: string };
    mine_counts: { args: Nothing; answer: MineCounts };
    mine_doc_append: { args: DocAppendArgs; answer: number };
    mine_doc_bare: { args: OfLimited; answer: string };
    mine_doc_copy: { args: DocCopyArgs; answer: number };
    mine_doc_del: { args: DocDelArgs; answer: boolean };
    mine_doc_docx: { args: DocDocxArgs; answer: DocDocx };
    mine_doc_file: { args: OfDocFile; answer: MineDocFile };
    mine_doc_file_put: { args: DocFilePut; answer: string };
    mine_doc_from_book: { args: FromBookArgs; answer: MineFromBook };
    mine_doc_get: { args: OfDoc; answer: MineDoc };
    mine_doc_pack: { args: DocPackArgs; answer: MineDocPack };
    mine_doc_publish: { args: OfDocId; answer: MinePublished };
    mine_doc_put: { args: DocPutArgs; answer: MineDocPut };
    mine_doc_src: { args: OfLimited; answer: MineDocSrc | null };
    mine_doc_texts: { args: OfDocTexts; answer: Array<DocText> };
    mine_doc_unpublish: { args: OfDocId; answer: Array<string> };
    mine_doc_ver: { args: OfDocVer; answer: string };
    mine_doc_vers: { args: OfDoc; answer: Array<MineDocVer> };
    mine_docs: { args: DocsArgs; answer: Array<MineDocInfo> };
    mine_docs_all: { args: DocsAllArgs; answer: Array<MineDocKept> };
    mine_docs_find: { args: DocsFindArgs; answer: Array<MineDocHit> };
    mine_docs_import: { args: DocsImportArgs; answer: MineDocsImported };
    mine_docs_keep: { args: Nothing; answer: MineDocsKeys };
    mine_docs_published: { args: Nothing; answer: Array<MinePublishedDoc> };
    mine_docx_read: { args: DocxReadArgs; answer: number };
    mine_file_look: { args: FileLookArgs; answer: MineFileLook | null };
    mine_file_off: { args: OfDoc; answer: boolean };
    mine_file_open: { args: FileOpenArgs; answer: MineFileOpened };
    mine_file_save: { args: FileSaveArgs; answer: MineFile };
    mine_file_sync: { args: OfDoc; answer: MineFile | null };
    mine_mark_del: { args: OfId; answer: boolean };
    mine_mark_put: { args: MineMark; answer: number };
    mine_marks: { args: OfBook; answer: Array<MineMark> };
    mine_marks_all: { args: Nothing; answer: Array<MineMark> };
    mine_marks_books: { args: Nothing; answer: Array<string> };
    mine_marks_find: { args: FindArgs; answer: MineMarksFound };
    mine_marks_import: { args: ImportArgs; answer: number };
    mine_marks_move: { args: MoveArgs; answer: number };
    mine_marks_placed: { args: MarkPlaces; answer: number };
    mine_nb: { args: OfNb; answer: MineNb };
    mine_nb_del: { args: NbDelArgs; answer: boolean };
    mine_nb_order: { args: NbOrderArgs; answer: boolean };
    mine_nb_put: { args: NbPutArgs; answer: MineNbItem };
    net_json: { args: NetJsonArgs; answer: Untyped };
    ocr_available: { args: Nothing; answer: OcrAvailable };
    ocr_image: { args: OcrImageArgs; answer: string };
    open: { args: OfPath; answer: boolean };
    open_url: { args: OpenUrlArgs; answer: boolean };
    open_word: { args: OfPath; answer: boolean };
    otz_lines: { args: OtzLinesArgs; answer: OtzLines };
    otz_summary: { args: OfPath; answer: Untyped };
    otzdb_book: { args: OtzdbBookArgs; answer: string };
    otzdb_open: { args: OfPath; answer: Untyped };
    pack_apply_delta: { args: PackApplyDeltaArgs; answer: PackInfo };
    pack_book: { args: PackBookArgs; answer: string };
    pack_catalog: { args: OfPaths; answer: Untyped };
    pack_credits: { args: OfPath; answer: PackCredits };
    pack_dir: { args: Nothing; answer: string };
    pack_download: { args: Download; answer: JobStarted };
    pack_download_status: { args: OfJob; answer: JobStatus };
    pack_download_stop: { args: OfJob; answer: null };
    pack_export: { args: PackExportArgs; answer: PackExporting };
    pack_import: { args: PackImportArgs; answer: PackImported };
    pack_index_build: { args: OfPath; answer: PackIndexBuild };
    pack_index_download: { args: Download; answer: JobStarted };
    pack_index_ensure: { args: OfPacks; answer: PackIndexEnsured };
    pack_index_status: { args: OfPacks; answer: Array<PackIndexStatus> };
    pack_is_ours: { args: OfPath; answer: boolean };
    pack_open: { args: OfPath; answer: Untyped };
    pack_remove: { args: OfPath; answer: boolean };
    pack_swap: { args: PackSwapArgs; answer: PackSwapped };
    pack_update_file: { args: PackUpdateFileArgs; answer: PackUpdating };
    pack_version: { args: OfPath; answer: PackInfo };
    pdf_available: { args: Nothing; answer: PdfAvailable };
    pdf_close: { args: OfPath; answer: null };
    pdf_export: { args: PdfExportArgs; answer: Untyped };
    pdf_layer: { args: PdfPageOf; answer: Untyped };
    pdf_meta: { args: OfPath; answer: Untyped };
    pdf_open: { args: OfPath; answer: Untyped };
    pdf_outline: { args: OfPath; answer: Untyped };
    pdf_print: { args: PdfPrintArgs; answer: PdfPrinted };
    pdf_print_state: { args: Nothing; answer: PdfPrintState };
    pdf_print_stop: { args: Nothing; answer: null };
    place_move: { args: PlaceMove; answer: PlaceStatus };
    place_status: { args: Nothing; answer: PlaceStatus };
    place_stop: { args: Nothing; answer: null };
    qk_find: { args: QkFindArgs; answer: QkFound };
    qk_index: { args: QkIndexArgs; answer: number };
    read_text_file: { args: OfPath; answer: SettingsText };
    rebuild: { args: Nothing; answer: boolean };
    refs_to: { args: OfPath; answer: RefsTo };
    reveal: { args: OfPath; answer: boolean };
    save_settings: { args: SaveSettingsArgs; answer: Settings };
    save_text: { args: SaveTextArgs; answer: boolean };
    scan: { args: Nothing; answer: boolean };
    scanned: { args: Nothing; answer: Array<string> };
    screen_capture: { args: Nothing; answer: ScreenShot };
    search: { args: SearchOpts; answer: SearchResult };
    search_forms: { args: SearchFormsArgs; answer: Array<Array<string>> };
    search_parse: { args: SearchParseArgs; answer: SearchParsed };
    search_prep: { args: SearchPrepArgs; answer: SearchPrep };
    search_write: { args: SearchWriteArgs; answer: SearchWritten };
    set_text: { args: SetTextArgs; answer: boolean };
    settings: { args: Nothing; answer: Settings };
    settings_backup: { args: SettingsBackupArgs; answer: BackupSaved };
    settings_backup_read: { args: OfName; answer: SettingsText };
    settings_backup_remove: { args: OfName; answer: boolean };
    settings_backups: { args: Nothing; answer: Array<Backup> };
    stats: { args: Nothing; answer: Untyped };
    status: { args: Nothing; answer: Progress };
    stop: { args: Nothing; answer: boolean };
    text: { args: OfPath; answer: string };
    text_grep: { args: TextGrepArgs; answer: Untyped };
    text_locate: { args: TextLocateArgs; answer: TextLocate };
    texts_compare: { args: TextsCompareArgs; answer: TextsCompare };
    texts_compare_xlsx: { args: TextsExportArgs; answer: null };
    touch: { args: TouchArgs; answer: boolean };
    user_all: { args: Nothing; answer: UserAll };
    user_put: { args: UserPut; answer: UserKept };
    user_text_del: { args: UserTextKeys; answer: number };
    user_text_put: { args: UserTextPut; answer: number };
    user_texts: { args: UserTextKeys; answer: { [key in string]: string } };
    who_cites: { args: WhoCitesArgs; answer: WhoCites };
    wipe: { args: Nothing; answer: boolean };
    word_links: { args: WordLinksArgs; answer: WordLinks };
    work_all: { args: Nothing; answer: WorkAll };
    work_beat: { args: Nothing; answer: boolean };
    work_cash: { args: WorkCashArgs; answer: WorkCash };
    work_days: { args: WorkDaysArgs; answer: WorkDays };
    work_export: { args: WorkExport; answer: number };
    work_gap: { args: WorkGapArgs; answer: WorkNow };
    work_gap_done: { args: WorkGapDone; answer: WorkNow };
    work_goal_del: { args: WorkOfId; answer: boolean };
    work_goal_put: { args: WorkGoal; answer: number };
    work_goals: { args: WorkGoalsArgs; answer: Array<WorkGoalRow> };
    work_hmonth: { args: WorkOfDay; answer: WorkHebMonth };
    work_import: { args: WorkAll; answer: number };
    work_job_del: { args: WorkOfId; answer: boolean };
    work_job_put: { args: WorkJob; answer: number };
    work_jobs: { args: Nothing; answer: Array<WorkJobRow> };
    work_kind_del: { args: WorkOfId; answer: boolean };
    work_kind_put: { args: WorkKind; answer: number };
    work_kinds: { args: Nothing; answer: Array<WorkKind> };
    work_list_del: { args: WorkOfId; answer: boolean };
    work_list_put: { args: WorkList; answer: number };
    work_money: { args: Nothing; answer: Array<WorkBalance> };
    work_month: { args: WorkMonthArgs; answer: WorkMonth };
    work_now: { args: Nothing; answer: WorkNow };
    work_pause: { args: WorkPause; answer: WorkNow };
    work_pay_del: { args: WorkOfId; answer: boolean };
    work_pay_put: { args: WorkPay; answer: number };
    work_pays: { args: WorkPaysArgs; answer: Array<WorkPay> };
    work_quote: { args: WorkOfId; answer: WorkQuote | null };
    work_rec_del: { args: WorkOfId; answer: boolean };
    work_rec_put: { args: WorkRec; answer: number };
    work_report_del: { args: WorkOfId; answer: boolean };
    work_report_put: { args: WorkReport; answer: number };
    work_reports: { args: WorkReportsArgs; answer: Array<WorkReport> };
    work_seder_del: { args: WorkOfId; answer: boolean };
    work_seder_mark: { args: WorkSederMark; answer: boolean };
    work_seder_put: { args: WorkSeder; answer: number };
    work_seders: { args: WorkOfDay; answer: Array<WorkSederRow> };
    work_start: { args: WorkStart; answer: WorkNow };
    work_stop: { args: WorkStop; answer: WorkRec | null };
    work_task_del: { args: WorkOfId; answer: boolean };
    work_task_put: { args: WorkTask; answer: WorkTaskPut };
    work_tasks: { args: Nothing; answer: WorkTasks };
    work_tasks_order: { args: WorkOrder; answer: boolean };
    xlsx_read: { args: OfPath; answer: Untyped };
    yk_add_media: { args: YkMediaArgs; answer: Untyped };
    yk_backup: { args: YkBackupArgs; answer: Untyped };
    yk_exists: { args: YkFile; answer: boolean };
    yk_export: { args: YkExportArgs; answer: Untyped };
    yk_export_status: { args: Nothing; answer: Untyped };
    yk_import: { args: YkImportArgs; answer: Untyped };
    yk_import_status: { args: Nothing; answer: Untyped };
    yk_index: { args: Nothing; answer: Untyped };
    yk_list: { args: YkFile; answer: Array<string> };
    yk_read: { args: YkReadArgs; answer: string | null };
    yk_remove: { args: YkFile; answer: boolean };
    yk_remove_media: { args: YkFile; answer: boolean };
    yk_remove_model: { args: YkModel; answer: boolean };
    yk_restore: { args: YkBackup; answer: Untyped };
    yk_search: { args: YkSearchArgs; answer: Untyped };
    yk_write: { args: YkWriteArgs; answer: boolean };
    yk_write_b64: { args: YkWriteB64Args; answer: string };
  }

  /** The commands that answer bytes (`DESK.callBin`). */
  interface BinCommands {
    pdf_page: { args: PdfPageArgs };
  }

  /** A call of the engine: the command's name decides the arguments it takes and the answer it gives. */
  type Call = <K extends keyof Commands>(cmd: K, args?: Commands[K]['args']) => Promise<Commands[K]['answer']>;
  type CallBin = <K extends keyof BinCommands>(cmd: K, args?: BinCommands[K]['args']) => Promise<ArrayBuffer>;
}
