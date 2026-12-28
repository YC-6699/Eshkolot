//! One entry point for the user interface: `call(command, args) -> JSON`.
//! The Tauri app and the development server both use it, so they behave identically.

use crate::booktext::{BookIn, SrcIn};
use crate::contract::{lenient, Nothing, OfPath, Untyped};
use crate::engine::{Engine, Progress, SearchOpts, SearchResult, Settings};
use crate::{fsx, ocr, okpack, otzdb, platform};
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;

pub fn call(e: &Arc<Engine>, cmd: &str, a: &Value) -> Result<Value> {
    // light commands run many times a second; the heavy ones are noted while they run,
    // so that a request that closes the program is known (and refused) after the restart
    const LIGHT: &[&str] = &[
        "fs_stat", "fs_list", "settings", "status", "list", "has_word", "touch", "history_add", "info", "last_crash", "bad_files", "stats", "scanned", "fs_walk", "fs_heads", "corpus_sync", "corpus_status", "corpus_find", "qk_find",
        "who_cites", "dup_status", "dup_stop", "pack_download_status", "pack_dir", "user_all", "user_put", "mark_ranges", "pdf_available", "pdf_open", "pdf_layer", "pdf_outline", "pdf_meta", "pdf_close", "mine_marks", "mine_mark_put",
        "mine_mark_del", "mine_marks_placed", "mine_marks_find", "mine_marks_books", "mine_counts", "mine_docs", "mine_doc_get", "mine_doc_put", "mine_doc_vers", "mine_doc_file", "mine_docs_find",
    ];
    if LIGHT.contains(&cmd) {
        return call0(e, cmd, a);
    }
    let key = match cmd {
        "otzdb_book" => format!("otzdb#{}", a.get("id").and_then(|v| v.as_i64()).unwrap_or(0)),
        "pack_book" => format!("pack#{}#{}", a.get("path").and_then(|v| v.as_str()).unwrap_or(""), a.get("id").and_then(|v| v.as_i64()).unwrap_or(0)),
        "pack_catalog" => "pack_catalog".to_string(),
        "book_text" | "book_open" | "book_refs" => crate::booktext::Src::from_args(a).map(|s| s.key()).unwrap_or_default(),
        _ => a.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string(),
    };
    let id = e.guard.begin(format!("call {cmd}\t{key}"));
    let r = call0(e, cmd, a);
    e.guard.end(id);
    r
}

/// Commands whose answer is bytes, not JSON (the window gets them as they are): `contract::BIN`.
pub fn call_bin(e: &Arc<Engine>, cmd: &str, a: &Value) -> Result<Vec<u8>> {
    match crate::contract::find_bin(cmd) {
        Some(c) => no_panic(cmd, || (c.run)(e, a)),
        None => Err(anyhow!("פקודה לא מוכרת: {cmd}")),
    }
}

/// Every command is a line of `contract::TABLE`, with a function of its own types.
fn call0(e: &Arc<Engine>, cmd: &str, a: &Value) -> Result<Value> {
    match crate::contract::find(cmd) {
        Some(c) => no_panic(cmd, || (c.run)(e, a)),
        None => Err(anyhow!("פקודה לא מוכרת: {cmd}")),
    }
}

/// A fault inside a command (a panic) is that command's error: the window hears of it and goes on. Left to
/// itself it ends the thread that served the request, and the window waits for an answer that never comes — a
/// search that stays "running", a place in the queue of background requests never given back.
fn no_panic<T>(cmd: &str, run: impl FnOnce() -> Result<T>) -> Result<T> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(run)) {
        Ok(r) => r,
        Err(p) => {
            let why = p.downcast_ref::<String>().map(String::as_str).or_else(|| p.downcast_ref::<&str>().copied()).unwrap_or("");
            Err(anyhow!("תקלה פנימית בפקודה {cmd}: {why}"))
        }
    }
}

// ---- the typed commands: `contract::TABLE` names each with its function here (or in its own module)

// the books (crate::booktext, crate::bookparse; a commentary's lines and the text search are in crate::bookmap
// and crate::grep). Their answers are built as trees of values and go out as they are.

/// A book in the reader's format, from any kind of file (converted once, then kept on the disk): `{text, bib}`.
pub(crate) fn book_text(e: &Arc<Engine>, a: SrcIn) -> Result<Untyped> {
    let bt = crate::booktext::get(&e.data_dir, &a.src()?)?;
    Ok(Untyped(json!({ "text": bt.text, "bib": bt.bib })))
}

/// A book ready to show: its lines, headings, addresses and units.
pub(crate) fn book_open(e: &Arc<Engine>, a: BookIn) -> Result<Untyped> {
    let src = a.src.src()?;
    let bt = crate::booktext::get(&e.data_dir, &src)?;
    let p = std::sync::Arc::new(crate::bookparse::parse_book(&bt.text, a.title()));
    let mut b = p.to_json();
    crate::bookmap::remember(&src, a.title(), p);
    b["bib"] = bt.bib.unwrap_or(Value::Null);
    // the references written in it, resolved to the library's books (the window links only these)
    b["refs"] = Value::Array(crate::refs::of_book(&bt.text));
    Ok(Untyped(b))
}

/// The same references alone (after the library's names changed).
pub(crate) fn book_refs(e: &Arc<Engine>, a: SrcIn) -> Result<Untyped> {
    let bt = crate::booktext::get(&e.data_dir, &a.src()?)?;
    Ok(Untyped(json!({ "refs": crate::refs::of_book(&bt.text) })))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "BookParseArgs"))]
pub(crate) struct BookParseArgs<'a> {
    /// the book's text, in the reader's format (it stays in the request)
    text: &'a str,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    title: Option<String>,
}

/// A text the window read itself (a PDF the engine cannot read), parsed as `book_open` parses a book.
pub(crate) fn book_parse(_: &Arc<Engine>, a: BookParseArgs) -> Result<Untyped> {
    let mut b = crate::bookparse::parse(a.text, a.title.as_deref().unwrap_or(""));
    if b.is_object() {
        b["refs"] = Value::Array(crate::refs::of_book(a.text));
    }
    Ok(Untyped(b))
}

// the search in files (crate::engine)

pub(crate) fn settings(e: &Arc<Engine>, _: Nothing) -> Result<Settings> {
    Ok(e.settings())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct SaveSettingsArgs {
    settings: Settings,
}

pub(crate) fn save_settings(e: &Arc<Engine>, a: SaveSettingsArgs) -> Result<Settings> {
    e.save_settings(a.settings)?;
    Ok(e.settings())
}

pub(crate) fn status(e: &Arc<Engine>, _: Nothing) -> Result<Progress> {
    Ok(e.progress())
}

/// What the program was doing when it was closed abnormally last time (given once).
pub(crate) fn last_crash(e: &Arc<Engine>, _: Nothing) -> Result<Untyped> {
    Ok(Untyped(e.guard.take_report()))
}

/// The files that closed the program when they were read.
pub(crate) fn bad_files(e: &Arc<Engine>, _: Nothing) -> Result<Vec<String>> {
    Ok(e.guard.bad_files())
}

pub(crate) fn stats(e: &Arc<Engine>, _: Nothing) -> Result<Untyped> {
    Ok(Untyped(e.stats()))
}

pub(crate) fn scan(e: &Arc<Engine>, _: Nothing) -> Result<bool> {
    e.start_scan();
    Ok(true)
}

pub(crate) fn stop(e: &Arc<Engine>, _: Nothing) -> Result<bool> {
    e.stop();
    Ok(true)
}

pub(crate) fn rebuild(e: &Arc<Engine>, _: Nothing) -> Result<bool> {
    e.rebuild()?;
    Ok(true)
}

pub(crate) fn wipe(e: &Arc<Engine>, _: Nothing) -> Result<bool> {
    e.wipe()?;
    Ok(true)
}

pub(crate) fn search(e: &Arc<Engine>, o: SearchOpts) -> Result<SearchResult> {
    Ok(e.search(&o))
}

/// The text of a file, as the index holds it.
pub(crate) fn text(e: &Arc<Engine>, a: OfPath) -> Result<String> {
    e.text_of(&a.path)
}

/// What the index knows of a file (`null` for a file it does not hold).
pub(crate) fn info(e: &Arc<Engine>, a: OfPath) -> Result<Untyped> {
    Ok(Untyped(e.file_info(&a.path).unwrap_or(Value::Null)))
}

pub(crate) fn open(e: &Arc<Engine>, a: OfPath) -> Result<bool> {
    platform::open_default(&a.path)?;
    e.touch("recent", &a.path, true)?;
    Ok(true)
}

pub(crate) fn open_word(e: &Arc<Engine>, a: OfPath) -> Result<bool> {
    platform::open_in_word(&a.path)?;
    e.touch("recent", &a.path, true)?;
    Ok(true)
}

pub(crate) fn reveal(_: &Arc<Engine>, a: OfPath) -> Result<bool> {
    platform::reveal(&a.path)?;
    Ok(true)
}

pub(crate) fn has_word(_: &Arc<Engine>, _: Nothing) -> Result<bool> {
    Ok(platform::has_word())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct HistoryAddArgs {
    q: String,
    /// the search's options, kept as the window gave them
    #[cfg_attr(test, ts(optional = nullable))]
    opts: Option<Untyped>,
}

pub(crate) fn history_add(e: &Arc<Engine>, a: HistoryAddArgs) -> Result<bool> {
    e.add_history(&a.q, a.opts.as_ref().map_or(&Value::Null, |o| &o.0))?;
    Ok(true)
}

/// One of the engine's lists of files: `history`, `recent`, `favorites`.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct Which {
    which: String,
}

pub(crate) fn list(e: &Arc<Engine>, a: Which) -> Result<Untyped> {
    Ok(Untyped(e.list(&a.which)?))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct TouchArgs {
    which: String,
    path: String,
    /// into the list (the default) or out of it
    #[cfg_attr(test, ts(optional = nullable))]
    on: Option<bool>,
}

pub(crate) fn touch(e: &Arc<Engine>, a: TouchArgs) -> Result<bool> {
    e.touch(&a.which, &a.path, a.on.unwrap_or(true))?;
    Ok(true)
}

pub(crate) fn clear(e: &Arc<Engine>, a: Which) -> Result<bool> {
    e.clear(&a.which)?;
    Ok(true)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct ExportArgs {
    opts: SearchOpts,
    file: String,
}

/// The results of a search written to an Excel or CSV file: how many.
pub(crate) fn export(e: &Arc<Engine>, a: ExportArgs) -> Result<usize> {
    e.export(&a.opts, &a.file)
}

/// The files that have no text of their own (scans), smallest first.
pub(crate) fn scanned(e: &Arc<Engine>, _: Nothing) -> Result<Vec<String>> {
    Ok(e.scanned_files())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct SetTextArgs<'a> {
    path: String,
    text: &'a str,
    /// how the text was made (`ocr` when not said)
    #[cfg_attr(test, ts(optional = nullable))]
    status: Option<String>,
}

pub(crate) fn set_text(e: &Arc<Engine>, a: SetTextArgs) -> Result<bool> {
    e.set_text(&a.path, a.text, a.status.as_deref().unwrap_or("ocr"))?;
    Ok(true)
}

pub(crate) fn ocr_available(_: &Arc<Engine>, _: Nothing) -> Result<ocr::Available> {
    Ok(ocr::available())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OcrImageArgs {
    /// a page's picture drawn by the viewer: PNG, base64
    png: String,
}

pub(crate) fn ocr_image(_: &Arc<Engine>, a: OcrImageArgs) -> Result<String> {
    ocr::recognize_png(&b64_decode(&a.png)?)
}

// direct file access for the reader (crate::fsx)

pub(crate) fn fs_list(_: &Arc<Engine>, a: OfPath) -> Result<Vec<fsx::Listed>> {
    fsx::list(&a.path)
}

pub(crate) fn fs_stat(_: &Arc<Engine>, a: OfPath) -> Result<fsx::Stat> {
    Ok(fsx::stat(&a.path))
}

pub(crate) fn fs_sig(_: &Arc<Engine>, a: OfPath) -> Result<fsx::Sig> {
    fsx::sig(&a.path)
}

pub(crate) fn fs_walk(_: &Arc<Engine>, a: OfPath) -> Result<Vec<fsx::Walked>> {
    fsx::walk(&a.path)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct FsHeadsArgs {
    paths: Vec<String>,
    /// how many bytes of each (1500 when not said)
    #[cfg_attr(test, ts(optional = nullable))]
    n: Option<usize>,
}

/// The beginning of each file, `null` for one that is only in the cloud or did not answer in time.
pub(crate) fn fs_heads(_: &Arc<Engine>, a: FsHeadsArgs) -> Result<Vec<Option<String>>> {
    Ok(fsx::heads(a.paths, a.n.unwrap_or(1500)))
}

// the user's own data (crate::store), the backups of the settings (crate::backup: <data>/backups), the fonts

pub(crate) fn user_all(e: &Arc<Engine>, _: Nothing) -> Result<crate::store::All> {
    crate::store::all(&e.data_dir)
}

pub(crate) fn user_put(e: &Arc<Engine>, a: crate::store::Put) -> Result<crate::store::Kept> {
    crate::store::put(&e.data_dir, &a)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct SettingsBackupArgs<'a> {
    /// the settings, as the JSON text the window made
    text: &'a str,
    /// made by the program itself: only the newest of these are kept
    #[cfg_attr(test, ts(optional = nullable))]
    auto: Option<bool>,
    #[cfg_attr(test, ts(optional = nullable))]
    note: Option<String>,
}

pub(crate) fn settings_backup(e: &Arc<Engine>, a: SettingsBackupArgs) -> Result<crate::backup::Saved> {
    crate::backup::save(&e.data_dir, a.text, a.auto.unwrap_or(false), a.note.as_deref().unwrap_or(""))
}

pub(crate) fn settings_backups(e: &Arc<Engine>, _: Nothing) -> Result<Vec<crate::backup::Backup>> {
    crate::backup::list(&e.data_dir)
}

/// A backup, by the name the list gave.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfName {
    name: String,
}

pub(crate) fn settings_backup_read(e: &Arc<Engine>, a: OfName) -> Result<crate::backup::Text> {
    crate::backup::read(&e.data_dir, &a.name)
}

pub(crate) fn settings_backup_remove(e: &Arc<Engine>, a: OfName) -> Result<bool> {
    crate::backup::remove(&e.data_dir, &a.name)
}

/// A settings file the user chose, for loading.
pub(crate) fn read_text_file(_: &Arc<Engine>, a: OfPath) -> Result<crate::backup::Text> {
    crate::backup::read_file(&a.path)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct FontsListArgs {
    /// read the computer's fonts again (the list is otherwise read once)
    #[cfg_attr(test, ts(optional = nullable))]
    fresh: Option<bool>,
}

pub(crate) fn fonts_list(_: &Arc<Engine>, a: FontsListArgs) -> Result<Vec<crate::fonts::Font>> {
    Ok(crate::fonts::list(a.fresh.unwrap_or(false)))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct MarkWords {
    words: Vec<String>,
    wild: Vec<String>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct MarkRangesArgs {
    /// the preview's text nodes
    texts: Vec<String>,
    /// what the search answered as `highlight`
    highlight: MarkWords,
    /// a word may come with its prefix letters (the default)
    #[cfg_attr(test, ts(optional = nullable))]
    prefixes: Option<bool>,
}

/// Where the search window's preview marks the found words (the window has no Hebrew rules of its own):
/// for each text `[from, to, from, to, …]`, counted in UTF-16 units as the window counts them.
pub(crate) fn mark_ranges(_: &Arc<Engine>, a: MarkRangesArgs) -> Result<Vec<Vec<u64>>> {
    let h = crate::query::Highlight { words: a.highlight.words, wild: a.highlight.wild, raw: vec![] };
    Ok(crate::snippet::mark_ranges(&a.texts, &h, a.prefixes.unwrap_or(true)))
}

// the duplicates tool, in the background (crate::dups)

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DupStartArgs {
    books: Vec<crate::dups::Book>,
}

pub(crate) fn dup_start(e: &Arc<Engine>, a: DupStartArgs) -> Result<bool> {
    crate::dups::start(&e.data_dir, a.books)
}

pub(crate) fn dup_status(_: &Arc<Engine>, _: Nothing) -> Result<crate::dups::Status> {
    Ok(crate::dups::status())
}

pub(crate) fn dup_stop(_: &Arc<Engine>, _: Nothing) -> Result<bool> {
    Ok(crate::dups::stop())
}

// מידות ושיעורים (crate::measures)

pub(crate) fn measures(_: &Arc<Engine>, _: Nothing) -> Result<Vec<crate::measures::Shown>> {
    Ok(crate::measures::measures())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct MeasureArgs {
    kind: String,
    /// how many of the unit `from` (1 when not said)
    #[cfg_attr(test, ts(optional = nullable))]
    value: Option<f64>,
    from: String,
    to: String,
    /// the opinions not shown
    #[cfg_attr(test, ts(optional = nullable))]
    off: Option<Vec<String>>,
}

pub(crate) fn measure(_: &Arc<Engine>, a: MeasureArgs) -> Result<crate::measures::Measured> {
    crate::measures::measure(&a.kind, a.value.unwrap_or(1.0), &a.from, &a.to, a.off.as_deref().unwrap_or(&[]))
}

// the program around the books

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OpenUrlArgs {
    url: String,
}

pub(crate) fn open_url(_: &Arc<Engine>, a: OpenUrlArgs) -> Result<bool> {
    platform::open_url(&a.url)?;
    Ok(true)
}

// Otzaria's own library: its links folder (or the installed packs' links in its form), and its database

/// The links' short summary for the whole library; the full links come per book. Of the packs' links, only
/// the pairs of a commentary or translation and its book: the window needs no more (the line links of a book
/// come with `otz_lines`, and the library's matching, `lib_links`, reads them all here).
pub(crate) fn otz_summary(e: &Arc<Engine>, a: OfPath) -> Result<Untyped> {
    Ok(Untyped(if crate::packlinks::is_packs(&a.path) { crate::packlinks::summary_for_window(&a.path)? } else { crate::otzlinks::summary(&a.path, &e.data_dir.join("otzlinks.sqlite"))? }))
}

pub(crate) fn otzdb_open(_: &Arc<Engine>, a: OfPath) -> Result<Untyped> {
    Ok(Untyped(otzdb::open(&a.path)?))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OtzdbBookArgs {
    path: String,
    #[cfg_attr(test, ts(optional = nullable))]
    id: Option<i64>,
    /// only so many lines from the book's start
    #[cfg_attr(test, ts(optional = nullable))]
    lines: Option<i64>,
}

/// The text of a book of an Otzaria database.
pub(crate) fn otzdb_book(_: &Arc<Engine>, a: OtzdbBookArgs) -> Result<String> {
    otzdb::book_text(&a.path, a.id.unwrap_or(0), a.lines)
}

// the book packs: reading them

/// A pack's meta, categories and books.
pub(crate) fn pack_open(_: &Arc<Engine>, a: OfPath) -> Result<Untyped> {
    Ok(Untyped(okpack::open(&a.path)?))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfPaths {
    paths: Vec<String>,
}

/// The installed packs joined into one library tree.
pub(crate) fn pack_catalog(_: &Arc<Engine>, a: OfPaths) -> Result<Untyped> {
    Ok(Untyped(okpack::catalog(&a.paths)?))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct PackBookArgs {
    path: String,
    #[cfg_attr(test, ts(optional = nullable))]
    id: Option<i64>,
}

/// The text of a book of a pack.
pub(crate) fn pack_book(_: &Arc<Engine>, a: PackBookArgs) -> Result<String> {
    okpack::book_text(&a.path, a.id.unwrap_or(0))
}

/// The sheets of an Excel file (a synopsis the user has).
pub(crate) fn xlsx_read(_: &Arc<Engine>, a: OfPath) -> Result<Untyped> {
    Ok(Untyped(crate::synopsis::read_xlsx(&a.path)?))
}

/// The places that cite a book ("מצוטט ב…"), by the place cited.
pub(crate) fn refs_to(e: &Arc<Engine>, a: OfPath) -> Result<crate::corpus::RefsTo> {
    crate::corpus::get(&e.data_dir)?.refs_to(&a.path)
}

// the book packs: what a pack file says of itself, downloads and updates (crate::packget), the ready search
// index of a pack that came without one (crate::packindex)

/// What is needed to decide on an update: the pack's id, version and catalog fingerprint.
pub(crate) fn pack_version(_: &Arc<Engine>, a: OfPath) -> Result<okpack::PackInfo> {
    okpack::version_info(Path::new(&a.path))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct BookAboutArgs {
    /// the pack and the book's number in it
    path: String,
    id: i64,
    /// the installed packs, where the authors' other books are looked for
    #[serde(default)]
    packs: Vec<String>,
}

/// A book's "אודות": its author, edition, source, library and license (`about.rs`).
pub(crate) fn book_about(_: &Arc<Engine>, a: BookAboutArgs) -> Result<crate::about::BookAbout> {
    crate::about::book_about(&a.path, a.id, &a.packs)
}

pub(crate) fn pack_credits(_: &Arc<Engine>, a: OfPath) -> Result<okpack::PackCredits> {
    okpack::credits(Path::new(&a.path))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct PackApplyDeltaArgs {
    /// the pack in use, the update's file, and where the updated pack is written
    old: String,
    delta: String,
    out: String,
}

pub(crate) fn pack_apply_delta(e: &Arc<Engine>, a: PackApplyDeltaArgs) -> Result<okpack::PackInfo> {
    let delta = Path::new(&a.delta);
    okpack::apply_delta(Path::new(&a.old), delta, Path::new(&a.out))?;
    // the downloaded delta is not needed any more (only a file of the program's own folder is deleted)
    if crate::packget::is_ours(&e.data_dir, delta) {
        let _ = std::fs::remove_file(delta);
    }
    okpack::version_info(Path::new(&a.out))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct NetJsonArgs {
    url: String,
    /// the key of a private library
    #[cfg_attr(test, ts(optional = nullable))]
    token: Option<String>,
}

/// A manifest or any small JSON file from the network, as it is.
pub(crate) fn net_json(_: &Arc<Engine>, a: NetJsonArgs) -> Result<Untyped> {
    Ok(Untyped(crate::packget::get_json(&a.url, a.token.as_deref())?))
}

pub(crate) fn pack_download(_: &Arc<Engine>, a: crate::packget::Download) -> Result<crate::packget::Started> {
    crate::packget::start(a)
}

pub(crate) fn pack_index_download(e: &Arc<Engine>, a: crate::packget::Download) -> Result<crate::packget::Started> {
    crate::packget::start_index(&e.data_dir, a)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfJob {
    job: u64,
}

pub(crate) fn pack_download_status(_: &Arc<Engine>, a: OfJob) -> Result<crate::packget::JobStatus> {
    crate::packget::status(a.job)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct PackImportArgs {
    /// the file the user received
    src: String,
    /// the program's copy it replaces (else the copy is named by the pack's id)
    #[cfg_attr(test, ts(optional = nullable))]
    out: Option<String>,
}

pub(crate) fn pack_import(e: &Arc<Engine>, a: PackImportArgs) -> Result<crate::packget::Imported> {
    crate::packget::import_start(&e.data_dir, &a.src, a.out.as_deref())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct PackExportArgs {
    path: String,
    /// the file the user chose
    dest: String,
}

pub(crate) fn pack_export(e: &Arc<Engine>, a: PackExportArgs) -> Result<crate::packget::Exporting> {
    crate::packget::export_start(&e.data_dir, &a.path, &a.dest)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct PackUpdateFileArgs {
    /// the update file the user received, and the installed packs it may belong to
    src: String,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    packs: Option<Vec<String>>,
}

pub(crate) fn pack_update_file(_: &Arc<Engine>, a: PackUpdateFileArgs) -> Result<crate::packget::Updating> {
    crate::packget::update_file_start(&a.src, a.packs.as_deref().unwrap_or(&[]))
}

/// Deletes the program's own copy of a pack; `false` for a file that is not the program's (never deleted).
pub(crate) fn pack_remove(e: &Arc<Engine>, a: OfPath) -> Result<bool> {
    crate::packget::remove(&e.data_dir, &a.path)
}

pub(crate) fn pack_index_build(e: &Arc<Engine>, a: OfPath) -> Result<crate::packindex::Started> {
    crate::packindex::start(&e.data_dir, &a.path)
}

pub(crate) fn pack_index_ensure(e: &Arc<Engine>, a: crate::packindex::OfPacks) -> Result<crate::packindex::Ensured> {
    crate::packindex::ensure(&e.data_dir, &a)
}

pub(crate) fn pack_index_status(e: &Arc<Engine>, a: crate::packindex::OfPacks) -> Result<Vec<crate::packindex::Status>> {
    crate::packindex::status(&e.data_dir, &a)
}

/// The folder the program keeps its book packs in.
pub(crate) fn pack_dir(e: &Arc<Engine>, _: Nothing) -> Result<String> {
    Ok(crate::packget::dir(&e.data_dir).to_string_lossy().into_owned())
}

/// Is this pack file the program's own copy (in its packs folder)?
pub(crate) fn pack_is_ours(e: &Arc<Engine>, a: OfPath) -> Result<bool> {
    Ok(crate::packget::is_ours(&e.data_dir, Path::new(&a.path)))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct PackSwapArgs {
    /// the pack in use
    target: String,
    /// the finished file that replaces it
    new: String,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct PackSwapped {
    /// in place now; `false` = it waits as `<pack>.okpack.next` for the next start
    now: bool,
}

pub(crate) fn pack_swap(_: &Arc<Engine>, a: PackSwapArgs) -> Result<PackSwapped> {
    Ok(PackSwapped { now: okpack::swap_or_defer(Path::new(&a.target), Path::new(&a.new))? })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct SaveTextArgs<'a> {
    path: String,
    text: &'a str,
}

pub(crate) fn save_text(_: &Arc<Engine>, a: SaveTextArgs) -> Result<bool> {
    std::fs::write(&a.path, a.text)?;
    Ok(true)
}

pub(crate) fn b64_decode(s: &str) -> Result<Vec<u8>> {
    let s = s.split(',').next_back().unwrap_or(s);
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let mut buf = 0u32;
    let mut bits = 0;
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\n' | b'\r' | b' ' => continue,
            _ => return Err(anyhow!("base64 לא תקין")),
        } as u32;
        buf = (buf << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    Ok(out)
}

// "כתבו לנו" (crate::feedback)

pub(crate) fn feedback_send(e: &Arc<Engine>, a: crate::feedback::Report) -> Result<crate::feedback::Sent> {
    crate::feedback::send(&e.data_dir, &a)
}

pub(crate) fn feedback_flush(e: &Arc<Engine>, _: Nothing) -> Result<crate::feedback::Flushed> {
    crate::feedback::flush(&e.data_dir)
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct FeedbackPending {
    /// how many reports wait to be sent
    pending: usize,
}

pub(crate) fn feedback_pending(e: &Arc<Engine>, _: Nothing) -> Result<FeedbackPending> {
    Ok(FeedbackPending { pending: crate::feedback::pending(&e.data_dir) })
}

pub(crate) fn screen_capture(_: &Arc<Engine>, _: Nothing) -> Result<crate::feedback::Shot> {
    crate::feedback::capture()
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct Done {
    ok: bool,
}

/// The clipboard's text, for the program's own menu of a box one types in (`platform::clipboard_text`).
/// `here` = false where the program cannot read it (not Windows, or the test server): the window then reads it itself.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct ClipText {
    here: bool,
    text: Option<String>,
}

pub(crate) fn clip_read(_: &Arc<Engine>, _: Nothing) -> Result<ClipText> {
    if crate::platform::CLIPBOARD_IN_WINDOW.load(std::sync::atomic::Ordering::Relaxed) {
        return Ok(ClipText { here: false, text: None });
    }
    Ok(ClipText { here: cfg!(windows), text: crate::platform::clipboard_text() })
}

/// The clipboard's picture as a PNG file, for a notebook's "הדבקת תמונה" (`platform::clipboard_image`).
/// `here` as in `ClipText`.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct ClipImage {
    here: bool,
    b64: Option<String>,
}

pub(crate) fn clip_image(_: &Arc<Engine>, _: Nothing) -> Result<ClipImage> {
    if crate::platform::CLIPBOARD_IN_WINDOW.load(std::sync::atomic::Ordering::Relaxed) {
        return Ok(ClipImage { here: false, b64: None });
    }
    Ok(ClipImage { here: cfg!(windows), b64: crate::platform::clipboard_image().map(|b| crate::feedback::b64(&b)) })
}

/// Windows' own dictation into the box that has the focus.
pub(crate) fn dictate(_: &Arc<Engine>, _: Nothing) -> Result<Done> {
    crate::feedback::dictate()?;
    Ok(Done { ok: true })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fault_inside_a_command_is_its_error() {
        assert_eq!(no_panic("x", || Ok(7)).unwrap(), 7);
        assert_eq!(no_panic("x", || -> Result<i32> { Err(anyhow!("לא")) }).unwrap_err().to_string(), "לא");
        let line = "א\u{a0}ב";
        // (a slice inside a character, as a snippet once began: the message names the command and the fault)
        let at = line.find('\u{a0}').map(|p| p + 1).unwrap_or(0);
        let e = no_panic("corpus_rows", || Ok(line[at..].len())).unwrap_err().to_string();
        assert!(e.contains("corpus_rows") && e.contains("char boundary"), "{e}");
    }
}
