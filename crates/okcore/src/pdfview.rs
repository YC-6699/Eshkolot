//! The PDF viewer's engine: PDFium (the PDF library of Chrome) draws the pages here, off the window's thread.
//!
//! The window asks for a page as a picture of exactly the pixels it shows (`page`), and the answer is the pixels
//! themselves after 16 bytes of heading (`pix`): nothing is encoded as a picture file on the way. A page with
//! colours is four bytes a pixel, as a canvas keeps them. A grey page (a scan, black text) is one byte a pixel,
//! and where it has long stretches of paper and ink — nearly always — they are written as runs, so a page of
//! several megabytes travels as a few hundred KB and the window fills it in at once. A grey page that is only
//! pictures (a scanned book) is drawn grey by PDFium from the start, a third less work; a page with letters is
//! always drawn in full colour, as PDFium smooths letters better there. Opening a document reads only its skeleton — the file is read through
//! PDFium's own requests, block by block (`Src`), from the disk or from inside a book pack — and the sizes of
//! all its pages come at once, so the window lays the whole book out before any page is drawn. The text of a
//! page with its places (for selecting, copying and the search marks), its links, and the document's own table
//! of contents come from here too.
//!
//! PDFium is one shared library beside the program (`pdfium.dll`; `scripts/get-pdfium.mjs` brings it at build
//! time), loaded by its full path only. It is not thread safe, so one thread owns it and serves its requests in
//! turn. To draw several pages at once — a scanned book scrolled fast needs every core the computer can spare —
//! there are several such threads (`workers`), each with a library of its own: the same file copied under other
//! names (`<data>/pdfium-run/<k>-pdfium.dll`, checked byte for byte against the original before it is loaded), as
//! a library loaded twice by the same name is one library. The first thread (`pdfview`) serves every request;
//! the pictures of pages (`pdf_page`) go to whichever thread is free. What was learned of a page (its kind) is
//! shared by all. The window sends a few requests at a time and always asks first for what is on the screen.
//! When the library is not there (or a document cannot be opened by it) the window falls back to pdf.js.
//!
//! A document that closed the program while PDFium worked on it is not given to PDFium again (`guard`:
//! each thread notes the document it works on, as `pdfview`, `pdfview1`, …; the note is cleared when it rests).

use crate::contract::{lenient, Nothing, OfPath, Untyped};
use anyhow::{anyhow, bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::ffi::{c_char, c_double, c_float, c_int, c_uint, c_ulong, c_void};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

mod print;
pub(crate) use print::{pdf_print, pdf_print_state, pdf_print_stop};

type Doc = *mut c_void;
type Page = *mut c_void;
type TextPage = *mut c_void;
type Bitmap = *mut c_void;

#[repr(C)]
struct FileAccess {
    len: c_ulong,
    get_block: unsafe extern "C" fn(param: *mut c_void, pos: c_ulong, buf: *mut u8, size: c_ulong) -> c_int,
    param: *mut c_void,
}
/// PDFium's FPDF_FILEWRITE, with the bytes written after it (PDFium reads only the first two fields).
#[repr(C)]
struct FileWrite {
    version: c_int,
    write_block: unsafe extern "C" fn(this: *mut FileWrite, data: *const c_void, size: c_ulong) -> c_int,
    buf: Vec<u8>,
}
unsafe extern "C" fn write_block(this: *mut FileWrite, data: *const c_void, size: c_ulong) -> c_int {
    if this.is_null() || (data.is_null() && size > 0) {
        return 0;
    }
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let w = &mut *this;
        w.buf.extend_from_slice(std::slice::from_raw_parts(data as *const u8, size as usize));
    }));
    r.is_ok() as c_int
}
#[repr(C)]
#[derive(Default, Clone, Copy)]
struct SizeF {
    w: c_float,
    h: c_float,
}
#[repr(C)]
#[derive(Default, Clone, Copy)]
struct RectF {
    left: c_float,
    top: c_float,
    right: c_float,
    bottom: c_float,
}

macro_rules! pdfium_api {
    ($( $name:ident : fn($($arg:ty),*) $(-> $ret:ty)? ;)*) => {
        #[allow(non_snake_case)]
        struct Api {
            _lib: libloading::Library,
            $( $name: unsafe extern "system" fn($($arg),*) $(-> $ret)?, )*
        }
        #[allow(non_snake_case)]
        impl Api {
            unsafe fn load(path: &Path) -> Result<Api> {
                let lib = libloading::Library::new(path)?;
                $( let $name = *lib.get::<unsafe extern "system" fn($($arg),*) $(-> $ret)?>(concat!(stringify!($name), "\0").as_bytes())?; )*
                Ok(Api { _lib: lib, $( $name, )* })
            }
        }
    };
}

pdfium_api! {
    FPDF_InitLibrary: fn();
    FPDF_LoadCustomDocument: fn(*mut FileAccess, *const c_char) -> Doc;
    FPDF_GetLastError: fn() -> c_ulong;
    FPDF_CloseDocument: fn(Doc);
    FPDF_GetPageCount: fn(Doc) -> c_int;
    FPDF_GetPageSizeByIndexF: fn(Doc, c_int, *mut SizeF) -> c_int;
    FPDF_LoadPage: fn(Doc, c_int) -> Page;
    FPDF_ClosePage: fn(Page);
    FPDF_GetPageWidthF: fn(Page) -> c_float;
    FPDF_GetPageHeightF: fn(Page) -> c_float;
    FPDFBitmap_CreateEx: fn(c_int, c_int, c_int, *mut c_void, c_int) -> Bitmap;
    FPDFBitmap_Destroy: fn(Bitmap);
    FPDF_RenderPageBitmap: fn(Bitmap, Page, c_int, c_int, c_int, c_int, c_int, c_int);
    FPDF_PageToDevice: fn(Page, c_int, c_int, c_int, c_int, c_int, c_double, c_double, *mut c_int, *mut c_int) -> c_int;
    FPDFText_LoadPage: fn(Page) -> TextPage;
    FPDFText_ClosePage: fn(TextPage);
    FPDFText_CountChars: fn(TextPage) -> c_int;
    FPDFText_GetUnicode: fn(TextPage, c_int) -> c_uint;
    FPDFText_GetCharBox: fn(TextPage, c_int, *mut c_double, *mut c_double, *mut c_double, *mut c_double) -> c_int;
    FPDFText_GetLooseCharBox: fn(TextPage, c_int, *mut RectF) -> c_int;
    FPDFLink_Enumerate: fn(Page, *mut c_int, *mut *mut c_void) -> c_int;
    FPDFLink_GetAnnotRect: fn(*mut c_void, *mut RectF) -> c_int;
    FPDFLink_GetDest: fn(Doc, *mut c_void) -> *mut c_void;
    FPDFLink_GetAction: fn(*mut c_void) -> *mut c_void;
    FPDFAction_GetType: fn(*mut c_void) -> c_ulong;
    FPDFAction_GetDest: fn(Doc, *mut c_void) -> *mut c_void;
    FPDFAction_GetURIPath: fn(Doc, *mut c_void, *mut c_void, c_ulong) -> c_ulong;
    FPDFDest_GetDestPageIndex: fn(Doc, *mut c_void) -> c_int;
    FPDFBookmark_GetFirstChild: fn(Doc, *mut c_void) -> *mut c_void;
    FPDFBookmark_GetNextSibling: fn(Doc, *mut c_void) -> *mut c_void;
    FPDFBookmark_GetTitle: fn(*mut c_void, *mut c_void, c_ulong) -> c_ulong;
    FPDFBookmark_GetDest: fn(Doc, *mut c_void) -> *mut c_void;
    FPDFBookmark_GetAction: fn(*mut c_void) -> *mut c_void;
    FPDF_GetMetaText: fn(Doc, *const c_char, *mut c_void, c_ulong) -> c_ulong;
    FPDF_GetFileVersion: fn(Doc, *mut c_int) -> c_int;
    FPDFPage_CountObjects: fn(Page) -> c_int;
    FPDFPage_GetObject: fn(Page, c_int) -> *mut c_void;
    FPDFPageObj_GetType: fn(*mut c_void) -> c_int;
    FPDFTextObj_GetTextRenderMode: fn(*mut c_void) -> c_int;
    FPDFImageObj_GetImagePixelSize: fn(*mut c_void, *mut c_uint, *mut c_uint) -> c_int;
    FPDFImageObj_GetImageFilterCount: fn(*mut c_void) -> c_int;
    FPDFImageObj_GetImageFilter: fn(*mut c_void, c_int, *mut c_void, c_ulong) -> c_ulong;
    FPDF_CreateNewDocument: fn() -> Doc;
    FPDF_ImportPages: fn(Doc, Doc, *const c_char, c_int) -> c_int;
    FPDF_CopyViewerPreferences: fn(Doc, Doc) -> c_int;
    FPDF_SaveAsCopy: fn(Doc, *mut c_void, c_ulong) -> c_int;
}

const FPDF_ANNOT: c_int = 0x01;
const FPDF_GRAYSCALE: c_int = 0x08;
const FPDF_REVERSE_BYTE_ORDER: c_int = 0x10;
const FPDFBITMAP_GRAY: c_int = 1;
const FPDFBITMAP_BGRX: c_int = 3;

/// The name of the PDFium library file on this system.
pub fn lib_name() -> &'static str {
    if cfg!(windows) {
        "pdfium.dll"
    } else if cfg!(target_os = "macos") {
        "libpdfium.dylib"
    } else {
        "libpdfium.so"
    }
}

/// Where the library is: `OK_PDFIUM` (a file), beside the program (or in its `pdfium` / `resources` folder), or,
/// when run from the source tree, `src-tauri/pdfium` there. Always a full path: never a search by name.
fn find_lib() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("OK_PDFIUM").map(PathBuf::from).filter(|p| p.is_file()) {
        return Some(p);
    }
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let name = lib_name();
    for d in [dir.to_path_buf(), dir.join("pdfium"), dir.join("resources"), dir.join("resources").join("pdfium")] {
        let p = d.join(name);
        if p.is_file() {
            return Some(p);
        }
    }
    // the tests: the repository this crate is built in (wherever cargo keeps what it builds)
    #[cfg(test)]
    {
        let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().and_then(Path::parent);
        if let Some(p) = repo.map(|r| r.join("src-tauri").join("pdfium").join(name)).filter(|p| p.is_file()) {
            return Some(p);
        }
    }
    // from the source tree: target/<profile>/… → the repository's src-tauri/pdfium (cargo's folders under
    // target differ between its versions: deps/, or build/<crate>/<hash>/out/)
    let mut up = dir.parent();
    for _ in 0..8 {
        let d = up?;
        let p = d.join("src-tauri").join("pdfium").join(name);
        if p.is_file() {
            return Some(p);
        }
        up = d.parent();
    }
    None
}

// ---------------------------------------------------------------- the document's bytes

const FILE_BLOCK: u64 = 256 * 1024;
const PACK_BLOCK: u64 = 1024 * 1024; // the size of a pack's file parts: one row a block
/// The blocks kept are about this many bytes, whatever a block's size (every drawing thread keeps its own for
/// every open document: 24 blocks of a pack's megabyte were 96 MB for one book in four threads).
const BLOCKS_BYTES: u64 = 6 * 1024 * 1024;

enum SrcKind {
    File(std::fs::File),
    Pack { pack: String, id: i64 },
}

/// The document's bytes as PDFium asks for them: read in blocks, the last ones kept.
struct Src {
    kind: SrcKind,
    len: u64,
    block: u64,
    blocks: HashMap<u64, Vec<u8>>,
    order: VecDeque<u64>,
    /// how many bytes PDFium has asked for since the document was opened (see `REOPEN_AFTER`)
    served: u64,
}

#[cfg(unix)]
fn read_at(f: &std::fs::File, buf: &mut [u8], at: u64) -> std::io::Result<usize> {
    std::os::unix::fs::FileExt::read_at(f, buf, at)
}
#[cfg(windows)]
fn read_at(f: &std::fs::File, buf: &mut [u8], at: u64) -> std::io::Result<usize> {
    std::os::windows::fs::FileExt::seek_read(f, buf, at)
}

impl Src {
    fn open(path: &str) -> Result<(Src, String)> {
        if let Some(rest) = path.strip_prefix(crate::okpack::FILE_PREFIX) {
            let (id, pack) = rest.split_once(':').ok_or_else(|| anyhow!("נתיב לא תקין"))?;
            let id: i64 = id.parse()?;
            let len = crate::okpack::virtual_size(path).ok_or_else(|| anyhow!("לספר הזה אין קובץ בחבילה"))?;
            let m = std::fs::metadata(pack)?;
            let sig = format!("{len}|{}", mtime(&m));
            return Ok((Src { kind: SrcKind::Pack { pack: pack.to_string(), id }, len, block: PACK_BLOCK, blocks: HashMap::new(), order: VecDeque::new(), served: 0 }, sig));
        }
        let f = std::fs::File::open(path)?;
        let m = f.metadata()?;
        let sig = format!("{}|{}", m.len(), mtime(&m));
        Ok((Src { kind: SrcKind::File(f), len: m.len(), block: FILE_BLOCK, blocks: HashMap::new(), order: VecDeque::new(), served: 0 }, sig))
    }

    fn load(&mut self, n: u64) -> Result<()> {
        if self.blocks.contains_key(&n) {
            return Ok(());
        }
        let start = n * self.block;
        let end = (start + self.block).min(self.len);
        let data = match &self.kind {
            SrcKind::File(f) => {
                let mut buf = vec![0u8; (end - start) as usize];
                let mut got = 0;
                while got < buf.len() {
                    let k = read_at(f, &mut buf[got..], start + got as u64)?;
                    if k == 0 {
                        bail!("the file ended early");
                    }
                    got += k;
                }
                buf
            }
            SrcKind::Pack { pack, id } => crate::okpack::file_range(pack, *id, start, Some(end))?,
        };
        if self.order.len() as u64 >= (BLOCKS_BYTES / self.block).max(2) {
            if let Some(old) = self.order.pop_front() {
                self.blocks.remove(&old);
            }
        }
        self.order.push_back(n);
        self.blocks.insert(n, data);
        Ok(())
    }

    fn read(&mut self, pos: u64, out: &mut [u8]) -> Result<()> {
        if pos.checked_add(out.len() as u64).map(|e| e > self.len).unwrap_or(true) {
            bail!("past the end");
        }
        self.served += out.len() as u64;
        let mut done = 0usize;
        while done < out.len() {
            let at = pos + done as u64;
            let n = at / self.block;
            self.load(n)?;
            let b = &self.blocks[&n];
            let off = (at - n * self.block) as usize;
            let k = (b.len() - off).min(out.len() - done);
            if k == 0 {
                bail!("short block");
            }
            out[done..done + k].copy_from_slice(&b[off..off + k]);
            done += k;
        }
        Ok(())
    }
}

fn mtime(m: &std::fs::Metadata) -> u64 {
    m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

unsafe extern "C" fn get_block(param: *mut c_void, pos: c_ulong, buf: *mut u8, size: c_ulong) -> c_int {
    if param.is_null() || buf.is_null() {
        return 0;
    }
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let src = &mut *(param as *mut Src);
        let out = std::slice::from_raw_parts_mut(buf, size as usize);
        // c_ulong is 32 bits on Windows and 64 elsewhere: the casts are needed there
        #[allow(clippy::unnecessary_cast)]
        let pos = pos as u64;
        src.read(pos, out).is_ok()
    }));
    matches!(r, Ok(true)) as c_int
}

// ---------------------------------------------------------------- the worker

const DOCS_KEPT: usize = 3;
/// The pages of a document that a drawing thread keeps open for the next requests about them — PDFium keeps a
/// page's pictures DECODED while the page is open, so its picture at another size, or a part of it, is drawn at
/// once. At most `PAGES_KEPT` of them (eight were measured no faster than four), and no more than `PAGES_BYTES`
/// of decoded pictures (but always the last `PAGES_LEAST`): a scanned page in colour at 300 dpi is ~26 MB
/// decoded, and eight of them in each of four threads were 800 MB for one open book.
const PAGES_KEPT: usize = 4;
const PAGES_LEAST: usize = 2;
const PAGES_BYTES: u64 = 24 * 1024 * 1024;
/// PDFium keeps everything it has read of a document for as long as it is open (every object, a stream with its
/// bytes): a book left open, whose every page is drawn small in the background, grew by its file's whole size
/// — a book of 270 MB by 250 MB, and there are books of 800 MB. So a thread that has read this much of a
/// document closes it and opens it again before its next request (only the table of its objects is read then;
/// measured on that book: 60 MB instead of 250, every speed the same).
const REOPEN_AFTER: u64 = if cfg!(test) { 2 * 1024 * 1024 } else { 24 * 1024 * 1024 };
/// how many times a document was opened again for that (the tests look at it)
#[cfg(test)]
static REOPENED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
/// a page with colours; a grey page (it is sent a byte a pixel); a grey page of pictures only (drawn grey too)
const COLOURS: u8 = 0;
const GREY: u8 = 1;
const GREY_SCAN: u8 = 2;
/// a picture's most pixels (the window asks for the part on the screen when a page is bigger than this)
const MAX_PIXELS: u64 = 40_000_000;

struct Open {
    path: String,
    sig: String,
    doc: Doc,
    // PDFium reads through these for as long as the document is open: they must not move
    _acc: Box<FileAccess>,
    _src: Box<Src>,
    /// (the page's number, the page, its text when it was asked for, the bytes of its pictures when decoded)
    pages: VecDeque<(i32, Page, TextPage, u64)>,
    n: i32,
    sizes: Option<Vec<f64>>,
}

/// What was seen of a document's pages when they were drawn whole — `COLOURS`, `GREY`, or `GREY_SCAN` —, by the
/// document's path and signature, shared by all the drawing threads.
type Kinds = Arc<Mutex<HashMap<String, HashMap<i32, u8>>>>;

struct Worker {
    api: Api,
    docs: VecDeque<Open>,
    guard: crate::guard::Guard,
    /// this thread's name in the guard's notes
    name: String,
    noted: Option<String>,
    bad: std::collections::HashSet<String>,
    kinds: Kinds,
}

enum Out {
    Json(Value),
    Bytes(Vec<u8>),
}
type Msg = (String, Value, crossbeam_channel::Sender<Result<Out>>);

struct Handle {
    /// each thread's own requests (the first serves all but the pictures; `pdf_close` goes to all)
    ctl: Vec<crossbeam_channel::Sender<Msg>>,
    /// the pictures of pages: taken by whichever thread is free
    draw: crossbeam_channel::Sender<Msg>,
}

static HANDLE: OnceLock<std::result::Result<Handle, String>> = OnceLock::new();

/// How many threads draw: about half the computer's cores (the window's own work and the rest of the program
/// keep the others), at least one, at most four. `OK_PDFIUM_WORKERS` sets it (measuring, tests).
fn workers_wanted() -> usize {
    if let Some(n) = std::env::var("OK_PDFIUM_WORKERS").ok().and_then(|v| v.parse::<usize>().ok()) {
        return n.clamp(1, 8);
    }
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2);
    (cores / 2).clamp(1, 4)
}

/// A copy of the library under another name, for another thread: written once, and used only while it is the
/// very same bytes as the original (a copy left by an older version, or changed by anything, is written again).
fn lib_copy(lib: &Path, orig: &[u8], data_dir: &Path, k: usize) -> Option<PathBuf> {
    let dir = data_dir.join("pdfium-run");
    let name = format!("{k}-{}", lib.file_name()?.to_string_lossy());
    let p = dir.join(&name);
    if std::fs::read(&p).map(|b| b == orig).unwrap_or(false) {
        return Some(p);
    }
    std::fs::create_dir_all(&dir).ok()?;
    let tmp = dir.join(format!("{name}.part"));
    std::fs::write(&tmp, orig).ok()?;
    if std::fs::rename(&tmp, &p).is_err() {
        // in use by another copy of the program: that copy keeps it, and this thread is left out
        let _ = std::fs::remove_file(&tmp);
        return None;
    }
    Some(p)
}

fn handle(data_dir: &Path) -> Result<&'static Handle> {
    let h = HANDLE.get_or_init(|| {
        let lib = find_lib().ok_or_else(|| format!("{} is not beside the program", lib_name()))?;
        let mut apis = vec![unsafe { Api::load(&lib) }.map_err(|e| format!("{}: {e:#}", lib.display()))?];
        let want = workers_wanted();
        if want > 1 {
            if let Ok(orig) = std::fs::read(&lib) {
                for k in 1..want {
                    match lib_copy(&lib, &orig, data_dir, k).and_then(|p| unsafe { Api::load(&p) }.ok()) {
                        Some(api) => apis.push(api),
                        None => break,
                    }
                }
            }
        }
        let guard = crate::guard::Guard::new(data_dir);
        let bad: std::collections::HashSet<String> = guard.bad_files().into_iter().filter_map(|k| k.strip_prefix("pdfview#").map(str::to_string)).collect();
        let kinds: Kinds = Default::default();
        let (draw_tx, draw_rx) = crossbeam_channel::unbounded::<Msg>();
        let mut ctl = vec![];
        for (k, api) in apis.into_iter().enumerate() {
            let (tx, rx) = crossbeam_channel::unbounded::<Msg>();
            ctl.push(tx);
            let name = if k == 0 { "pdfview".to_string() } else { format!("pdfview{k}") };
            let (draw_rx, bad, kinds, dir) = (draw_rx.clone(), bad.clone(), kinds.clone(), data_dir.to_path_buf());
            std::thread::Builder::new()
                .name(name.clone())
                .spawn(move || {
                    unsafe { (api.FPDF_InitLibrary)() };
                    let mut w = Worker { api, docs: VecDeque::new(), guard: crate::guard::Guard::new(&dir), name, noted: None, bad, kinds };
                    let mut idle = 0u32;
                    loop {
                        // this thread's own requests first (the window's text, the table of contents…), then a picture
                        // (with no document open and nothing noted there is nothing to do when resting: the thread
                        // sleeps until a request comes, instead of waking every three seconds for ever)
                        let nothing = w.docs.is_empty() && w.noted.is_none();
                        let got = match rx.try_recv() {
                            Ok(m) => Ok(m),
                            Err(_) if nothing => crossbeam_channel::select! {
                                recv(rx) -> m => m.map_err(|_| false),
                                recv(draw_rx) -> m => m.map_err(|_| false),
                            },
                            Err(_) => crossbeam_channel::select! {
                                recv(rx) -> m => m.map_err(|_| false),
                                recv(draw_rx) -> m => m.map_err(|_| false),
                                default(Duration::from_secs(3)) => Err(true),
                            },
                        };
                        match got {
                            Ok((cmd, args, reply)) => {
                                idle = 0;
                                let _ = reply.send(w.run(&cmd, &args));
                            }
                            Err(true) => {
                                // resting: nothing of PDFium's runs now, so no document is to blame for what happens next
                                if w.noted.take().is_some() {
                                    w.guard.doing(&w.name, &[]);
                                }
                                idle += 1;
                                // five minutes with no request: the documents are closed (their memory and files are freed)
                                if idle == 100 {
                                    w.close_all();
                                }
                            }
                            Err(false) => break,
                        }
                    }
                })
                .map_err(|e| e.to_string())?;
        }
        Ok(Handle { ctl, draw: draw_tx })
    });
    h.as_ref().map_err(|e| anyhow!("{e}"))
}

fn ask(data_dir: &Path, cmd: &str, a: &Value) -> Result<Out> {
    let h = handle(data_dir)?;
    let stopped = || anyhow!("the PDF engine stopped");
    if cmd == "pdf_close" {
        // every thread may have the document open
        for tx in &h.ctl[1..] {
            let (rtx, _) = crossbeam_channel::bounded(1);
            let _ = tx.send((cmd.to_string(), a.clone(), rtx));
        }
    }
    let (tx, rx) = crossbeam_channel::bounded(1);
    let to = if cmd == "pdf_page" { &h.draw } else { &h.ctl[0] };
    to.send((cmd.to_string(), a.clone(), tx)).map_err(|_| stopped())?;
    rx.recv().map_err(|_| stopped())?
}

/// Whether PDFium is here (the window draws PDFs with pdf.js when it is not).
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PdfAvailable"))]
pub struct Available {
    pub ok: bool,
    /// How many threads draw pages.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub workers: Option<usize>,
    /// Why it is not here.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub why: Option<String>,
}

/// `pdf_available`
pub(crate) fn pdf_available(data_dir: &Path, _: Nothing) -> Result<Available> {
    Ok(match handle(data_dir) {
        Ok(h) => Available { ok: true, workers: Some(h.ctl.len()), why: None },
        Err(e) => Available { ok: false, workers: None, why: Some(format!("{e:#}")) },
    })
}

/// A page of a document (pages from 0).
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PdfPageOf"))]
pub struct OfPage {
    path: String,
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(type = "number"))]
    page: Option<i64>,
}

// the commands about an open document: each is a request to the thread that owns the library (`call`)

/// `pdf_open` → `{pages, sizes: [w, h, w, h, …]}`, the sizes of all the pages in points.
pub(crate) fn pdf_open(data_dir: &Path, a: OfPath) -> Result<Untyped> {
    call(data_dir, "pdf_open", &json!({ "path": a.path })).map(Untyped)
}
/// `pdf_layer` → `{w, h, runs: [[x, y, w, h, text]], links: [[x, y, w, h, page | null, url | null]]}`: the
/// page's text and its links, where they are shown.
pub(crate) fn pdf_layer(data_dir: &Path, a: OfPage) -> Result<Untyped> {
    call(data_dir, "pdf_layer", &json!({ "path": a.path, "page": a.page })).map(Untyped)
}
/// `pdf_outline`: the document's own table of contents.
pub(crate) fn pdf_outline(data_dir: &Path, a: OfPath) -> Result<Untyped> {
    call(data_dir, "pdf_outline", &json!({ "path": a.path })).map(Untyped)
}
/// `pdf_meta`: the document's details (title, author …).
pub(crate) fn pdf_meta(data_dir: &Path, a: OfPath) -> Result<Untyped> {
    call(data_dir, "pdf_meta", &json!({ "path": a.path })).map(Untyped)
}
/// `pdf_close`: the document is closed in every thread that has it open.
pub(crate) fn pdf_close(data_dir: &Path, a: OfPath) -> Result<()> {
    call(data_dir, "pdf_close", &json!({ "path": a.path })).map(|_| ())
}

/// A request about a document to the thread that owns the library: `pdf_open` / `pdf_layer` / `pdf_outline` /
/// `pdf_meta` / `pdf_close`, all with `{path, …}`.
fn call(data_dir: &Path, cmd: &str, a: &Value) -> Result<Value> {
    match ask(data_dir, cmd, a)? {
        Out::Json(v) => Ok(v),
        Out::Bytes(_) => Err(anyhow!("not a JSON command")),
    }
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PdfExportArgs"))]
pub struct ExportArgs {
    path: String,
    /// The file to write.
    out: String,
    /// The first and the last page (from 1, both included); without them, the whole document.
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    from: Option<u64>,
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    to: Option<u64>,
}

/// `pdf_export`: the document, or some of its pages, as a
/// PDF of its own at `out` — a copy, not a print: the pages as they are, with the document's details and, for the
/// pages kept, its table of contents (an entry whose page is left out is left out, its entries inside it stay).
/// The whole document is copied byte for byte (also from inside a pack). Written through `<out>.part`.
/// → `{pages, outline: entries kept}`
pub(crate) fn pdf_export(data_dir: &Path, a: ExportArgs) -> Result<Untyped> {
    export(data_dir, &a.path, PathBuf::from(a.out), a.from, a.to).map(Untyped)
}

fn export(data_dir: &Path, path: &str, out: PathBuf, from: Option<u64>, to: Option<u64>) -> Result<Value> {
    let n = call(data_dir, "pdf_open", &json!({ "path": path }))?["pages"].as_u64().unwrap_or(0);
    if n == 0 {
        bail!("אין במסמך עמודים");
    }
    let from = from.unwrap_or(1).clamp(1, n);
    let to = to.unwrap_or(n).clamp(from, n);
    let mut part = out.clone().into_os_string();
    part.push(".part");
    let part = PathBuf::from(part);
    let done = |r: Result<Value>| -> Result<Value> {
        match r {
            Ok(v) => {
                std::fs::rename(&part, &out).map_err(|e| {
                    let _ = std::fs::remove_file(&part);
                    anyhow!("לא ניתן לשמור את הקובץ: {e}")
                })?;
                Ok(v)
            }
            Err(e) => {
                let _ = std::fs::remove_file(&part);
                Err(e)
            }
        }
    };
    if from == 1 && to == n {
        return done((|| {
            if let Some(rest) = path.strip_prefix(crate::okpack::FILE_PREFIX) {
                let (id, pack) = rest.split_once(':').ok_or_else(|| anyhow!("נתיב לא תקין"))?;
                let _ = std::fs::remove_file(&part);
                crate::okpack::file_copy_out(pack, id.parse()?, &part)?;
            } else {
                std::fs::copy(path, &part)?;
            }
            Ok(json!({ "pages": n, "whole": true }))
        })());
    }
    let bytes = match ask(data_dir, "pdf_extract", &json!({ "path": path, "from": from, "to": to }))? {
        Out::Bytes(b) => b,
        Out::Json(_) => bail!("not a document"),
    };
    let outline = call(data_dir, "pdf_outline", &json!({ "path": path })).unwrap_or(Value::Null);
    let meta = call(data_dir, "pdf_meta", &json!({ "path": path })).unwrap_or(Value::Null);
    done((|| {
        let mut doc = lopdf::Document::load_mem(&bytes).map_err(|e| anyhow!("המסמך החדש לא נקרא: {e}"))?;
        let pages = doc.get_pages(); // 1 → the first page kept
        let mut kept = 0usize;
        fn add(doc: &mut lopdf::Document, items: &Value, parent: Option<u32>, pages: &std::collections::BTreeMap<u32, lopdf::ObjectId>, from: u64, to: u64, kept: &mut usize) {
            for it in items.as_array().into_iter().flatten() {
                let p = it.get("p").and_then(|v| v.as_u64()).map(|p| p + 1);
                let here = p.filter(|p| (from..=to).contains(p)).and_then(|p| pages.get(&((p - from + 1) as u32)).copied());
                // an entry whose page is left out: its own entries (kept ones) stand in its place
                let first_kid = || -> Option<lopdf::ObjectId> {
                    fn find(items: &Value, pages: &std::collections::BTreeMap<u32, lopdf::ObjectId>, from: u64, to: u64) -> Option<lopdf::ObjectId> {
                        for it in items.as_array().into_iter().flatten() {
                            if let Some(p) = it.get("p").and_then(|v| v.as_u64()).map(|p| p + 1).filter(|p| (from..=to).contains(p)) {
                                return pages.get(&((p - from + 1) as u32)).copied();
                            }
                            if let Some(x) = find(&it["k"], pages, from, to) {
                                return Some(x);
                            }
                        }
                        None
                    }
                    find(&it["k"], pages, from, to)
                };
                match here {
                    Some(page) => {
                        let title = it.get("t").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        let id = doc.add_bookmark(lopdf::Bookmark::new(title, [0.0, 0.0, 0.0], 0, page), parent);
                        *kept += 1;
                        add(doc, &it["k"], Some(id), pages, from, to, kept);
                    }
                    None => {
                        if first_kid().is_some() {
                            add(doc, &it["k"], parent, pages, from, to, kept);
                        }
                    }
                }
            }
        }
        add(&mut doc, &outline, None, &pages, from, to, &mut kept);
        if let Some(o) = doc.build_outline() {
            let cat = doc.catalog_mut()?;
            cat.set("Outlines", o);
            cat.set("PageMode", lopdf::Object::Name(b"UseOutlines".to_vec()));
        }
        // the document's details, as they were
        let mut info = lopdf::Dictionary::new();
        for tag in ["Title", "Author", "Subject", "Keywords", "Creator", "Producer", "CreationDate", "ModDate"] {
            if let Some(v) = meta.get(tag).and_then(|v| v.as_str()).filter(|v| !v.is_empty()) {
                info.set(tag, lopdf::text_string(v));
            }
        }
        if !info.is_empty() {
            let id = doc.add_object(info);
            doc.trailer.set("Info", id);
        }
        let mut f = std::io::BufWriter::new(std::fs::File::create(&part)?);
        doc.save_to(&mut f)?;
        use std::io::Write;
        f.flush()?;
        Ok(json!({ "pages": to - from + 1, "outline": kept }))
    })())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PdfPageArgs"))]
pub struct PageArgs {
    path: String,
    /// The page, from 0.
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(type = "number"))]
    page: Option<i64>,
    /// The size of the whole page's picture, in pixels.
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(type = "number"))]
    w: Option<f64>,
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(type = "number"))]
    h: Option<f64>,
    /// Quarter turns.
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(optional = nullable))]
    rot: Option<f64>,
    /// Only the part `cw`×`ch` at (`x`, `y`) of that picture.
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(optional = nullable))]
    x: Option<f64>,
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(optional = nullable))]
    y: Option<f64>,
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(optional = nullable))]
    cw: Option<f64>,
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(optional = nullable))]
    ch: Option<f64>,
}

/// `pdf_page` (a command that answers bytes): see [`page`].
pub(crate) fn pdf_page(data_dir: &Path, a: PageArgs) -> Result<Vec<u8>> {
    page(data_dir, &json!({ "path": a.path, "page": a.page, "w": a.w, "h": a.h, "rot": a.rot, "x": a.x, "y": a.y, "cw": a.cw, "ch": a.ch }))
}

/// `{path, page, w, h, rot?, x?, y?, cw?, ch?}`: the page (from 0) drawn `w`×`h` pixels (turned `rot`
/// quarter turns), or only the part `cw`×`ch` at (`x`, `y`) of that picture. The answer: 16 bytes (`"OKPG"`, the
/// kind, 3 zero bytes, width, height: u32 little endian), then the pixels, by the kind: 4 = red, green, blue, 255;
/// 1 = grey, a byte a pixel; 2 = grey in runs (see `pix`).
fn page(data_dir: &Path, a: &Value) -> Result<Vec<u8>> {
    match ask(data_dir, "pdf_page", a)? {
        Out::Bytes(b) => Ok(b),
        Out::Json(_) => Err(anyhow!("not a picture")),
    }
}

fn utf16(bytes: &[u8]) -> String {
    let u: Vec<u16> = bytes.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).take_while(|&c| c != 0).collect();
    String::from_utf16_lossy(&u)
}
fn r2(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}

/// About how many bytes the page's own pictures take once decoded: a bit a pixel for a black and white scan
/// (JBIG2, CCITT), three bytes a pixel for any other. Only what the page's objects say; nothing is decoded.
fn pictures_bytes(api: &Api, page: Page) -> u64 {
    let n = unsafe { (api.FPDFPage_CountObjects)(page) };
    let mut bytes = 0u64;
    for i in 0..n.clamp(0, 2000) {
        let o = unsafe { (api.FPDFPage_GetObject)(page, i) };
        if unsafe { (api.FPDFPageObj_GetType)(o) } != 3 {
            continue;
        }
        let (mut w, mut h) = (0 as c_uint, 0 as c_uint);
        if unsafe { (api.FPDFImageObj_GetImagePixelSize)(o, &mut w, &mut h) } == 0 {
            continue;
        }
        let two_tone = (0..unsafe { (api.FPDFImageObj_GetImageFilterCount)(o) }.clamp(0, 8)).any(|k| {
            let mut name = [0u8; 32];
            let len = unsafe { (api.FPDFImageObj_GetImageFilter)(o, k, name.as_mut_ptr() as *mut c_void, name.len() as c_ulong) } as usize;
            matches!(name.get(..len.saturating_sub(1)), Some(b"JBIG2Decode" | b"CCITTFaxDecode"))
        });
        let pixels = w as u64 * h as u64;
        bytes += if two_tone { pixels / 8 } else { pixels * 3 };
    }
    bytes
}

impl Worker {
    fn close_all(&mut self) {
        while let Some(d) = self.docs.pop_front() {
            self.close(d);
        }
    }

    fn close(&mut self, mut d: Open) {
        unsafe {
            for (_, p, t, _) in d.pages.drain(..) {
                if !t.is_null() {
                    (self.api.FPDFText_ClosePage)(t);
                }
                (self.api.FPDF_ClosePage)(p);
            }
            (self.api.FPDF_CloseDocument)(d.doc);
        }
    }

    /// The document at the front of `docs`, opened if it is not (or if its file changed).
    fn doc(&mut self, path: &str) -> Result<()> {
        if self.bad.contains(path) {
            bail!("המסמך הזה סגר את התוכנה בעבר, ולכן הוא מוצג בדרך אחרת");
        }
        if self.noted.as_deref() != Some(path) {
            self.guard.doing(&self.name, &[path]);
            self.noted = Some(path.to_string());
        }
        if let Some(i) = self.docs.iter().position(|d| d.path == path) {
            let d = self.docs.remove(i).unwrap();
            // the same file still? (a pack that was updated, a file that was saved again)
            let same = Src::open(path).map(|(_, sig)| sig == d.sig).unwrap_or(false);
            if same && d._src.served < REOPEN_AFTER {
                self.docs.push_front(d);
                return Ok(());
            }
            // another file now, or PDFium holds too much of this one (`REOPEN_AFTER`): opened anew
            #[cfg(test)]
            if same {
                REOPENED.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            }
            self.close(d);
        }
        let (src, sig) = Src::open(path)?;
        // a PDFium offset is a c_ulong: 32 bits on Windows, so a file over 4 GB cannot be opened there
        #[allow(clippy::unnecessary_cast, clippy::absurd_extreme_comparisons)]
        let too_big = src.len > c_ulong::MAX as u64;
        if too_big {
            bail!("המסמך גדול מדי");
        }
        let mut src = Box::new(src);
        let mut acc = Box::new(FileAccess { len: src.len as c_ulong, get_block, param: &mut *src as *mut Src as *mut c_void });
        let doc = unsafe { (self.api.FPDF_LoadCustomDocument)(&mut *acc, std::ptr::null()) };
        if doc.is_null() {
            let e = unsafe { (self.api.FPDF_GetLastError)() };
            bail!(
                "{}",
                match e {
                    4 => "המסמך מוגן בסיסמה",
                    3 => "הקובץ אינו מסמך PDF תקין",
                    2 => "הקובץ לא נקרא",
                    _ => "המסמך לא נפתח",
                }
            );
        }
        let n = unsafe { (self.api.FPDF_GetPageCount)(doc) };
        while self.docs.len() >= DOCS_KEPT {
            let old = self.docs.pop_back().unwrap();
            self.close(old);
        }
        self.docs.push_front(Open { path: path.to_string(), sig, doc, _acc: acc, _src: src, pages: VecDeque::new(), n, sizes: None });
        Ok(())
    }

    /// A page of the front document, kept open for the next requests about it (its picture, then its text).
    fn page(&mut self, n: i32, text: bool) -> Result<(Page, TextPage)> {
        let api = &self.api;
        let d = self.docs.front_mut().ok_or_else(|| anyhow!("אין מסמך פתוח"))?;
        if n < 0 || n >= d.n {
            bail!("אין עמוד כזה");
        }
        let mut e = match d.pages.iter().position(|p| p.0 == n) {
            Some(i) => d.pages.remove(i).unwrap(),
            None => {
                let p = unsafe { (api.FPDF_LoadPage)(d.doc, n) };
                if p.is_null() {
                    bail!("העמוד לא נקרא");
                }
                (n, p, std::ptr::null_mut(), pictures_bytes(api, p))
            }
        };
        if text && e.2.is_null() {
            e.2 = unsafe { (api.FPDFText_LoadPage)(e.1) };
        }
        let out = (e.1, e.2);
        d.pages.push_front(e);
        while d.pages.len() > PAGES_KEPT || (d.pages.len() > PAGES_LEAST && d.pages.iter().map(|p| p.3).sum::<u64>() > PAGES_BYTES) {
            if let Some((_, p, t, _)) = d.pages.pop_back() {
                unsafe {
                    if !t.is_null() {
                        (api.FPDFText_ClosePage)(t);
                    }
                    (api.FPDF_ClosePage)(p);
                }
            }
        }
        Ok(out)
    }

    fn run(&mut self, cmd: &str, a: &Value) -> Result<Out> {
        let path = a.get("path").and_then(|v| v.as_str()).ok_or_else(|| anyhow!("חסר הקובץ"))?.to_string();
        if cmd == "pdf_close" {
            if let Some(i) = self.docs.iter().position(|d| d.path == path) {
                let d = self.docs.remove(i).unwrap();
                self.close(d);
            }
            return Ok(Out::Json(Value::Null));
        }
        self.doc(&path)?;
        let n = a.get("page").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
        match cmd {
            "pdf_open" => self.open_info().map(Out::Json),
            "pdf_page" => self.render(n, a).map(Out::Bytes),
            // the text and the links at once, as the window asks for them: {w, h, runs, links}
            "pdf_layer" => {
                let mut t = self.text(n)?;
                t["links"] = self.links(n)?["links"].take();
                Ok(Out::Json(t))
            }
            "pdf_outline" => self.outline().map(Out::Json),
            "pdf_meta" => self.meta().map(Out::Json),
            "pdf_extract" => self.extract(a).map(Out::Bytes),
            "pdf_print" => self.print(a).map(Out::Json),
            // the tests: the pages this thread keeps open now, newest first, each [number, its pictures' bytes]
            #[cfg(test)]
            "pdf_kept" => Ok(Out::Json(json!(self.docs.front().map(|d| d.pages.iter().map(|p| [p.0 as u64, p.3]).collect::<Vec<_>>())))),
            _ => Err(anyhow!("פקודה לא מוכרת: {cmd}")),
        }
    }

    /// `{pages, sizes: [w, h, w, h, …]}` in points, each page as it is shown (its own turn applied).
    fn open_info(&mut self) -> Result<Value> {
        let api = &self.api;
        let d = self.docs.front_mut().unwrap();
        if d.sizes.is_none() {
            let mut sizes = Vec::with_capacity(d.n as usize * 2);
            let mut last = SizeF { w: 595.0, h: 842.0 };
            for i in 0..d.n {
                let mut s = SizeF::default();
                if unsafe { (api.FPDF_GetPageSizeByIndexF)(d.doc, i, &mut s) } != 0 && s.w > 0.0 && s.h > 0.0 {
                    last = s;
                }
                sizes.push(r2(last.w as f64));
                sizes.push(r2(last.h as f64));
            }
            d.sizes = Some(sizes);
        }
        Ok(json!({ "pages": d.n, "sizes": d.sizes }))
    }

    fn render(&mut self, n: i32, a: &Value) -> Result<Vec<u8>> {
        let g = |k: &str| a.get(k).and_then(|v| v.as_f64()).map(|x| x.round() as i64);
        let (w, h) = (g("w").unwrap_or(0), g("h").unwrap_or(0));
        let rot = (g("rot").unwrap_or(0).rem_euclid(4)) as c_int;
        let (x, y) = (g("x").unwrap_or(0), g("y").unwrap_or(0));
        let (cw, ch) = (g("cw").unwrap_or(w), g("ch").unwrap_or(h));
        if w < 1 || h < 1 || cw < 1 || ch < 1 || w > 200_000 || h > 200_000 || (cw as u64) * (ch as u64) > MAX_PIXELS {
            bail!("גודל תמונה לא תקין");
        }
        let (page, _) = self.page(n, false)?;
        let whole = x == 0 && y == 0 && cw == w && ch == h;
        let (cw, ch) = (cw as usize, ch as usize);
        let key = self.docs.front().map(|d| format!("{}\n{}", d.path, d.sig)).unwrap_or_default();
        let mut kind = self.kinds.lock().ok().and_then(|k| k.get(&key).and_then(|m| m.get(&n).copied()));
        // draws the part `cw`×`ch` at (x, y) of the page's picture of w×h into `px`
        let draw = |px: &mut [u8], format: c_int, stride: usize, flags: c_int, (cw, ch, x, y, w, h): (usize, usize, i64, i64, i64, i64)| -> Result<()> {
            unsafe {
                let bm = (self.api.FPDFBitmap_CreateEx)(cw as c_int, ch as c_int, format, px.as_mut_ptr() as *mut c_void, stride as c_int);
                if bm.is_null() {
                    bail!("אין מספיק זיכרון לתמונת העמוד");
                }
                (self.api.FPDF_RenderPageBitmap)(bm, page, -x as c_int, -y as c_int, w as c_int, h as c_int, rot, FPDF_ANNOT | flags);
                (self.api.FPDFBitmap_Destroy)(bm);
            }
            Ok(())
        };
        let kind_of = |px: &[u8]| match px.as_chunks::<4>().0.iter().all(|p| p[0] == p[1] && p[1] == p[2]) {
            false => COLOURS,
            true if self.only_pictures(page) => GREY_SCAN,
            true => GREY,
        };
        let mut learned = None;
        // a big picture of a page not seen before: a small one first tells what the page is, so that a scan is
        // drawn grey from the start; the page's own pictures, read for the small one, are ready for the big one
        if kind.is_none() && cw * ch > 1_500_000 {
            let (pw, ph) = ((w / 3).max(1), (h / 3).max(1));
            let mut probe = vec![0xFFu8; (pw * ph * 4) as usize];
            draw(&mut probe, FPDFBITMAP_BGRX, pw as usize * 4, FPDF_REVERSE_BYTE_ORDER, (pw as usize, ph as usize, 0, 0, pw, ph))?;
            kind = Some(kind_of(&probe));
            learned = kind;
        }
        // PDFium draws straight into the answer, after the heading; the paper is white
        let size = (cw, ch, x, y, w, h);
        let out = if kind == Some(GREY_SCAN) {
            let mut out = vec![0xFFu8; pix::HEAD + cw * ch];
            draw(&mut out[pix::HEAD..], FPDFBITMAP_GRAY, cw, FPDF_GRAYSCALE, size)?;
            pix::grey(out, cw, ch)
        } else {
            let mut out = vec![0xFFu8; pix::HEAD + cw * ch * 4];
            draw(&mut out[pix::HEAD..], FPDFBITMAP_BGRX, cw * 4, FPDF_REVERSE_BYTE_ORDER, size)?;
            // what the page is, when it is not known yet (a part of a page tells only about itself)
            let now = kind.unwrap_or_else(|| kind_of(&out[pix::HEAD..]));
            if whole && kind.is_none() {
                learned = Some(now);
            }
            if now != COLOURS {
                let mut g = Vec::with_capacity(pix::HEAD + cw * ch);
                g.resize(pix::HEAD, 0);
                g.extend(out[pix::HEAD..].as_chunks::<4>().0.iter().map(|p| p[0]));
                pix::grey(g, cw, ch)
            } else {
                for p in out[pix::HEAD..].as_chunks_mut::<4>().0 {
                    p[3] = 0xFF;
                }
                pix::head(&mut out, 4, cw, ch);
                out
            }
        };
        if let (Some(k), Ok(mut all)) = (learned, self.kinds.lock()) {
            // only the documents still open somewhere are remembered
            if all.len() > 3 * DOCS_KEPT * 4 && !all.contains_key(&key) {
                all.clear();
            }
            all.entry(key).or_default().insert(n, k);
        }
        Ok(out)
    }

    /// Whether the page is pictures only (a scanned page; letters that are not drawn — the layer of a scan's
    /// recognised text — do not count).
    fn only_pictures(&self, page: Page) -> bool {
        let api = &self.api;
        let n = unsafe { (api.FPDFPage_CountObjects)(page) };
        if !(1..=20_000).contains(&n) {
            return false;
        }
        let mut pictures = 0;
        for i in 0..n {
            let o = unsafe { (api.FPDFPage_GetObject)(page, i) };
            match unsafe { (api.FPDFPageObj_GetType)(o) } {
                3 => pictures += 1,
                1 if unsafe { (api.FPDFTextObj_GetTextRenderMode)(o) } == 3 => {}
                _ => return false,
            }
        }
        pictures > 0
    }

    /// The page as it is shown (its own turn applied, the user's not): its (width, height) in points, and a
    /// function from the page's own coordinates to that rectangle, y down.
    fn shown(&self, page: Page) -> (f64, f64, impl Fn(f64, f64) -> (f64, f64) + '_) {
        let api = &self.api;
        let (w, h) = unsafe { ((api.FPDF_GetPageWidthF)(page) as f64, (api.FPDF_GetPageHeightF)(page) as f64) };
        const K: f64 = 16.0; // PDFium answers whole numbers: sixteenths of a point
        let (sx, sy) = ((w * K).round() as c_int, (h * K).round() as c_int);
        let f = move |px: f64, py: f64| {
            let (mut dx, mut dy) = (0 as c_int, 0 as c_int);
            unsafe { (api.FPDF_PageToDevice)(page, 0, 0, sx, sy, 0, px, py, &mut dx, &mut dy) };
            (dx as f64 / K, dy as f64 / K)
        };
        (w, h, f)
    }

    /// `{w, h, runs: [[x, y, w, h, text], …]}`: the page's text line by line (in reading order, as PDFium
    /// orders it: Hebrew comes right), each with its place on the page as it is shown, in points, y down.
    fn text(&mut self, n: i32) -> Result<Value> {
        let (page, tp) = self.page(n, true)?;
        let (w0, h0, to) = self.shown(page);
        let mut runs: Vec<Value> = vec![];
        if tp.is_null() {
            return Ok(json!({ "w": r2(w0), "h": r2(h0), "runs": runs }));
        }
        let api = &self.api;
        let count = unsafe { (api.FPDFText_CountChars)(tp) }.clamp(0, 300_000);
        // the run being gathered: its text, its box (x0, y0, x1, y1), and the last letter's box
        let mut text = String::new();
        let mut bx: Option<[f64; 4]> = None;
        let mut last: Option<[f64; 4]> = None;
        let mut flush = |text: &mut String, bx: &mut Option<[f64; 4]>| {
            if let Some(b) = bx.take() {
                let t = text.trim();
                if !t.is_empty() && b[2] > b[0] && b[3] > b[1] {
                    runs.push(json!([r2(b[0]), r2(b[1]), r2(b[2] - b[0]), r2(b[3] - b[1]), t]));
                }
            }
            text.clear();
        };
        for i in 0..count {
            let u = unsafe { (api.FPDFText_GetUnicode)(tp, i) };
            let Some(c) = char::from_u32(u).filter(|&c| c != '\u{0}' && c != '\u{FFFE}' && c != '\u{FFFF}') else { continue };
            if c == '\r' || c == '\n' {
                flush(&mut text, &mut bx);
                last = None;
                continue;
            }
            let mut r = RectF::default();
            let ok = unsafe { (api.FPDFText_GetLooseCharBox)(tp, i, &mut r) } != 0;
            let (mut l, mut rt, mut b, mut t) = (r.left as f64, r.right as f64, r.bottom as f64, r.top as f64);
            if !ok || rt <= l || t == b {
                let (mut a1, mut a2, mut a3, mut a4) = (0.0, 0.0, 0.0, 0.0);
                if unsafe { (api.FPDFText_GetCharBox)(tp, i, &mut a1, &mut a2, &mut a3, &mut a4) } != 0 {
                    (l, rt, b, t) = (a1, a2, a3, a4);
                }
            }
            if c.is_whitespace() || rt <= l || t == b {
                // a space takes no place of its own here (PDFium makes them up between words)
                if !text.is_empty() {
                    text.push(' ');
                }
                continue;
            }
            let (x0, y0) = to(l, t);
            let (x1, y1) = to(rt, b);
            let cb = [x0.min(x1), y0.min(y1), x0.max(x1), y0.max(y1)];
            if let (Some(lb), Some(_)) = (last, bx.as_ref()) {
                let hgt = (lb[3] - lb[1]).max(cb[3] - cb[1]).max(1.0);
                let gap = if cb[0] > lb[2] {
                    cb[0] - lb[2]
                } else if lb[0] > cb[2] {
                    lb[0] - cb[2]
                } else {
                    0.0
                };
                let off = ((cb[1] + cb[3]) / 2.0 - (lb[1] + lb[3]) / 2.0).abs();
                // far from the last letter (another column), or on another line
                if gap > 3.0 * hgt || off > 0.7 * hgt {
                    flush(&mut text, &mut bx);
                }
            }
            text.push(c);
            bx = Some(match bx {
                Some(b0) => [b0[0].min(cb[0]), b0[1].min(cb[1]), b0[2].max(cb[2]), b0[3].max(cb[3])],
                None => cb,
            });
            last = Some(cb);
        }
        flush(&mut text, &mut bx);
        Ok(json!({ "w": r2(w0), "h": r2(h0), "runs": runs }))
    }

    fn dest_page(&self, doc: Doc, dest: *mut c_void) -> Option<i32> {
        if dest.is_null() {
            return None;
        }
        Some(unsafe { (self.api.FPDFDest_GetDestPageIndex)(doc, dest) }).filter(|&p| p >= 0)
    }

    /// Where an action leads: a page of this document, or an address.
    fn action(&self, doc: Doc, act: *mut c_void) -> (Option<i32>, Option<String>) {
        if act.is_null() {
            return (None, None);
        }
        let api = &self.api;
        match unsafe { (api.FPDFAction_GetType)(act) } {
            1 => (self.dest_page(doc, unsafe { (api.FPDFAction_GetDest)(doc, act) }), None),
            3 => {
                let len = unsafe { (api.FPDFAction_GetURIPath)(doc, act, std::ptr::null_mut(), 0) } as usize;
                if len == 0 || len > 8192 {
                    return (None, None);
                }
                let mut buf = vec![0u8; len];
                unsafe { (api.FPDFAction_GetURIPath)(doc, act, buf.as_mut_ptr() as *mut c_void, len as c_ulong) };
                let s = String::from_utf8_lossy(&buf).trim_end_matches('\0').to_string();
                (None, Some(s).filter(|s| !s.is_empty()))
            }
            _ => (None, None),
        }
    }

    /// `{w, h, links: [[x, y, w, h, page | null, url | null], …]}` on the page as it is shown, in points.
    fn links(&mut self, n: i32) -> Result<Value> {
        let (page, _) = self.page(n, false)?;
        let doc = self.docs.front().unwrap().doc;
        let (w0, h0, to) = self.shown(page);
        let api = &self.api;
        let mut out: Vec<Value> = vec![];
        let (mut pos, mut link): (c_int, *mut c_void) = (0, std::ptr::null_mut());
        while unsafe { (api.FPDFLink_Enumerate)(page, &mut pos, &mut link) } != 0 && out.len() < 5000 {
            let mut r = RectF::default();
            if unsafe { (api.FPDFLink_GetAnnotRect)(link, &mut r) } == 0 {
                continue;
            }
            let dest = unsafe { (api.FPDFLink_GetDest)(doc, link) };
            let (pg, url) = match self.dest_page(doc, dest) {
                Some(p) => (Some(p), None),
                None => self.action(doc, unsafe { (api.FPDFLink_GetAction)(link) }),
            };
            if pg.is_none() && url.is_none() {
                continue;
            }
            let (x0, y0) = to(r.left as f64, r.top as f64);
            let (x1, y1) = to(r.right as f64, r.bottom as f64);
            out.push(json!([r2(x0.min(x1)), r2(y0.min(y1)), r2((x1 - x0).abs()), r2((y1 - y0).abs()), pg, url]));
        }
        Ok(json!({ "w": r2(w0), "h": r2(h0), "links": out }))
    }

    /// The document's own table of contents: `[{t: title, p: page from 0 | null, u: address | null, k: [children]}]`.
    fn outline(&mut self) -> Result<Value> {
        let doc = self.docs.front().unwrap().doc;
        let mut left = 20_000usize;
        Ok(Value::Array(self.bookmarks(doc, std::ptr::null_mut(), 0, &mut left)))
    }

    fn bookmarks(&self, doc: Doc, parent: *mut c_void, depth: u32, left: &mut usize) -> Vec<Value> {
        let api = &self.api;
        let mut out = vec![];
        if depth > 24 {
            return out;
        }
        let mut b = unsafe { (api.FPDFBookmark_GetFirstChild)(doc, parent) };
        let mut seen = std::collections::HashSet::new();
        while !b.is_null() && *left > 0 && seen.insert(b as usize) {
            *left -= 1;
            let len = unsafe { (api.FPDFBookmark_GetTitle)(b, std::ptr::null_mut(), 0) } as usize;
            let title = if (2..65536).contains(&len) {
                let mut buf = vec![0u8; len];
                unsafe { (api.FPDFBookmark_GetTitle)(b, buf.as_mut_ptr() as *mut c_void, len as c_ulong) };
                utf16(&buf)
            } else {
                String::new()
            };
            let (pg, url) = match self.dest_page(doc, unsafe { (api.FPDFBookmark_GetDest)(doc, b) }) {
                Some(p) => (Some(p), None),
                None => self.action(doc, unsafe { (api.FPDFBookmark_GetAction)(b) }),
            };
            let kids = self.bookmarks(doc, b, depth + 1, left);
            out.push(json!({ "t": title, "p": pg, "u": url, "k": kids }));
            b = unsafe { (api.FPDFBookmark_GetNextSibling)(doc, b) };
        }
        out
    }

    /// `pdf_extract {path, from, to}` (pages from 1, both included): a new document of those very pages, copied as they
    /// are (not drawn again: their text, pictures, fonts and links stay), with the document's viewing preferences.
    fn extract(&mut self, a: &Value) -> Result<Vec<u8>> {
        let d = self.docs.front().unwrap();
        let (src, n) = (d.doc, d.n as u64);
        let from = a.get("from").and_then(|v| v.as_u64()).unwrap_or(1).clamp(1, n.max(1));
        let to = a.get("to").and_then(|v| v.as_u64()).unwrap_or(n).clamp(from, n.max(1));
        let range = std::ffi::CString::new(format!("{from}-{to}")).unwrap();
        unsafe {
            let new = (self.api.FPDF_CreateNewDocument)();
            if new.is_null() {
                bail!("לא ניתן ליצור מסמך חדש");
            }
            if (self.api.FPDF_ImportPages)(new, src, range.as_ptr(), 0) == 0 {
                (self.api.FPDF_CloseDocument)(new);
                bail!("לא ניתן להעתיק את העמודים");
            }
            (self.api.FPDF_CopyViewerPreferences)(new, src);
            let mut w = Box::new(FileWrite { version: 1, write_block, buf: Vec::new() });
            const FPDF_NO_INCREMENTAL: c_ulong = 2;
            let ok = (self.api.FPDF_SaveAsCopy)(new, &mut *w as *mut FileWrite as *mut c_void, FPDF_NO_INCREMENTAL);
            (self.api.FPDF_CloseDocument)(new);
            if ok == 0 {
                bail!("לא ניתן לשמור את המסמך");
            }
            Ok(std::mem::take(&mut w.buf))
        }
    }

    /// The document's details, as it states them: Title, Author, Subject, Keywords, Creator, Producer, CreationDate,
    /// ModDate, and `version` (of the PDF format) and `pages`.
    fn meta(&mut self) -> Result<Value> {
        let d = self.docs.front().unwrap();
        let mut m = serde_json::Map::new();
        for tag in ["Title", "Author", "Subject", "Keywords", "Creator", "Producer", "CreationDate", "ModDate"] {
            let key = std::ffi::CString::new(tag).unwrap();
            let len = unsafe { (self.api.FPDF_GetMetaText)(d.doc, key.as_ptr(), std::ptr::null_mut(), 0) } as usize;
            if len > 2 && len < 65536 {
                let mut buf = vec![0u8; len];
                unsafe { (self.api.FPDF_GetMetaText)(d.doc, key.as_ptr(), buf.as_mut_ptr() as *mut c_void, len as c_ulong) };
                m.insert(tag.to_string(), json!(utf16(&buf)));
            }
        }
        let mut ver: c_int = 0;
        if unsafe { (self.api.FPDF_GetFileVersion)(d.doc, &mut ver) } != 0 && ver >= 10 {
            m.insert("version".into(), json!(format!("{}.{}", ver / 10, ver % 10)));
        }
        m.insert("pages".into(), json!(d.n));
        Ok(Value::Object(m))
    }
}

/// The page's picture as the window gets it: 16 bytes (`"OKPG"`, the kind, 3 zero bytes, width, height: u32
/// little endian), then the pixels from the top left.
mod pix {
    pub const HEAD: usize = 16;

    pub fn head(out: &mut [u8], kind: u8, w: usize, h: usize) {
        out[..4].copy_from_slice(b"OKPG");
        out[4..8].copy_from_slice(&[kind, 0, 0, 0]);
        out[8..12].copy_from_slice(&(w as u32).to_le_bytes());
        out[12..16].copy_from_slice(&(h as u32).to_le_bytes());
    }

    /// A grey picture — `out` holds `HEAD` bytes and then a byte a pixel — as it is sent: in runs (kind 2) when
    /// that is under three quarters of its size, as a scan or a page of text is; else as it is (kind 1).
    pub fn grey(mut out: Vec<u8>, w: usize, h: usize) -> Vec<u8> {
        match runs(&out[HEAD..]) {
            Some(mut r) => {
                head(&mut r, 2, w, h);
                r
            }
            None => {
                head(&mut out, 1, w, h);
                out
            }
        }
    }

    /// how many of the first bytes of `s` are `v`
    fn same(s: &[u8], v: u8) -> usize {
        let pat = u64::from_ne_bytes([v; 8]);
        let mut i = 0;
        while i + 8 <= s.len() && u64::from_ne_bytes(s[i..i + 8].try_into().unwrap()) == pat {
            i += 8;
        }
        while i < s.len() && s[i] == v {
            i += 1;
        }
        i
    }

    /// The bytes in runs, after `HEAD` bytes left for the heading; the rows are not told apart, so empty lines
    /// are one long run. `[n]` (1–127) = the next n bytes as they are; `[n, v]` (128–254) = v, n − 125 times
    /// (3–129); `[255, v, count: u32 little endian]` = v, count times. None when that saves too little (it is
    /// given up early: a photograph is seen for what it is after a small part of it).
    fn runs(g: &[u8]) -> Option<Vec<u8>> {
        let n = g.len();
        let mut out = Vec::with_capacity(HEAD + n / 6);
        out.resize(HEAD, 0);
        let (mut i, mut check) = (0, n / 16);
        while i < n {
            if i >= check {
                if out.len() - HEAD > i / 4 * 3 {
                    return None;
                }
                check = i + n / 16;
            }
            let v = g[i];
            let run = same(&g[i..], v);
            if run >= 3 {
                if run <= 129 {
                    out.extend_from_slice(&[(run + 125) as u8, v]);
                } else {
                    out.extend_from_slice(&[255, v]);
                    out.extend_from_slice(&(run as u32).to_le_bytes());
                }
                i += run;
                continue;
            }
            // bytes as they are, up to the next run of three (or 127 of them)
            let mut k = i + run;
            while k < n && k - i < 127 && !(k + 2 < n && g[k] == g[k + 1] && g[k + 1] == g[k + 2]) {
                k += 1;
            }
            let k = k.min(i + 127);
            out.push((k - i) as u8);
            out.extend_from_slice(&g[i..k]);
            i = k;
        }
        (out.len() - HEAD <= n / 4 * 3).then_some(out)
    }

    /// (tests) a picture made here, read back as the window reads it: (kind, width, height, red green blue of every pixel)
    #[cfg(test)]
    pub fn read(b: &[u8]) -> (u8, usize, usize, Vec<[u8; 3]>) {
        assert_eq!(&b[..4], b"OKPG");
        let (kind, w, h) = (b[4], u32::from_le_bytes(b[8..12].try_into().unwrap()) as usize, u32::from_le_bytes(b[12..16].try_into().unwrap()) as usize);
        let d = &b[HEAD..];
        let px: Vec<[u8; 3]> = match kind {
            4 => {
                assert!(d.as_chunks::<4>().0.iter().all(|p| p[3] == 255));
                d.as_chunks::<4>().0.iter().map(|p| [p[0], p[1], p[2]]).collect()
            }
            1 => d.iter().map(|&v| [v; 3]).collect(),
            2 => {
                let mut out = vec![];
                let mut i = 0;
                while i < d.len() {
                    let c = d[i] as usize;
                    match c {
                        1..=127 => {
                            out.extend(d[i + 1..i + 1 + c].iter().map(|&v| [v; 3]));
                            i += 1 + c;
                        }
                        128..=254 => {
                            out.extend(std::iter::repeat_n([d[i + 1]; 3], c - 125));
                            i += 2;
                        }
                        255 => {
                            out.extend(std::iter::repeat_n([d[i + 1]; 3], u32::from_le_bytes(d[i + 2..i + 6].try_into().unwrap()) as usize));
                            i += 6;
                        }
                        _ => panic!("a zero where a count should be"),
                    }
                }
                out
            }
            k => panic!("kind {k}"),
        };
        assert_eq!(px.len(), w * h);
        (kind, w, h, px)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `pdf_available` as the window gets it.
    fn available(dir: &Path) -> Value {
        crate::contract::run(pdf_available, dir, &json!({})).unwrap()
    }

    /// A small PDF: a line of text on each page (Helvetica; with `hebrew`, its letters a–d stand for ד ג ב א through
    /// the font's ToUnicode table, drawn left to right as a Hebrew line is), a table of contents entry for every
    /// page, a link on page 1 to the last page and one to a web address, and page 2 turned a quarter (`/Rotate 90`).
    fn test_pdf(pages: &[&str], hebrew: bool) -> Vec<u8> {
        let np = pages.len();
        let page_obj = |i: usize| 4 + i * 2;
        let after = 3 + np * 2 + 1; // the outline's root
        let links = after + np + 1;
        let cmap = "/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /T def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 4 beginbfchar <61> <05D3> <62> <05D2> <63> <05D1> <64> <05D0> endbfchar endcmap CMapName currentdict /CMap defineresource pop end end";
        let mut objs = vec![
            format!("<< /Type /Catalog /Pages 2 0 R /Outlines {after} 0 R >>"),
            format!("<< /Type /Pages /Kids [{}] /Count {np} >>", (0..np).map(|i| format!("{} 0 R", page_obj(i))).collect::<Vec<_>>().join(" ")),
            format!("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding{} >>", if hebrew { format!(" /ToUnicode {} 0 R", links + 2) } else { String::new() }),
        ];
        for (i, t) in pages.iter().enumerate() {
            let c = format!("BT /F1 20 Tf 40 300 Td ({t}) Tj ET\n1 0 0 rg 300 40 30 30 re f");
            let annots = if i == 0 { format!(" /Annots [{} 0 R {} 0 R]", links, links + 1) } else { String::new() };
            let rot = if i == 1 { " /Rotate 90" } else { "" };
            objs.push(format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 600]{rot} /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R{annots} >>", 5 + i * 2));
            objs.push(format!("<< /Length {} >>\nstream\n{c}\nendstream", c.len()));
        }
        objs.push(format!("<< /Type /Outlines /First {} 0 R /Last {} 0 R /Count {np} >>", after + 1, after + np));
        for k in 0..np {
            let prev = if k > 0 { format!(" /Prev {} 0 R", after + k) } else { String::new() };
            let next = if k + 1 < np { format!(" /Next {} 0 R", after + k + 2) } else { String::new() };
            objs.push(format!("<< /Title (Part {}) /Parent {after} 0 R{prev}{next} /Dest [{} 0 R /Fit] >>", k + 1, page_obj(k)));
        }
        objs.push(format!("<< /Type /Annot /Subtype /Link /Rect [30 280 380 330] /Border [0 0 0] /Dest [{} 0 R /Fit] >>", page_obj(np - 1)));
        objs.push("<< /Type /Annot /Subtype /Link /Rect [30 100 200 130] /Border [0 0 0] /A << /S /URI /URI (https://example.org/a) >> >>".to_string());
        objs.push(format!("<< /Length {} >>\nstream\n{cmap}\nendstream", cmap.len()));
        objs.push("<< /Title (A test) >>".to_string());
        let mut pdf = String::from("%PDF-1.4\n");
        let mut offs = vec![];
        for (i, o) in objs.iter().enumerate() {
            offs.push(pdf.len());
            pdf += &format!("{} 0 obj\n{o}\nendobj\n", i + 1);
        }
        let xref = pdf.len();
        pdf += &format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1);
        for o in offs {
            pdf += &format!("{o:010} 00000 n \n");
        }
        pdf += &format!("trailer\n<< /Size {} /Root 1 0 R /Info {} 0 R >>\nstartxref\n{xref}\n%%EOF\n", objs.len() + 1, objs.len());
        pdf.into_bytes()
    }

    /// PDFium must be there where the program is built (`OK_PDFIUM_REQUIRED`, set in CI); on a developer's machine
    /// that has not run `node scripts/get-pdfium.mjs` the tests are left out with a note.
    fn ready(dir: &Path) -> bool {
        let a = available(dir);
        if a["ok"] == true {
            return true;
        }
        if std::env::var_os("OK_PDFIUM_REQUIRED").is_some() {
            panic!("PDFium is not here: {}", a["why"]);
        }
        eprintln!("skipped: PDFium is not here ({}); run node scripts/get-pdfium.mjs", a["why"]);
        false
    }

    /// Windows' own "printer" that writes a PDF file is on the machines the program is built on: the sheets that
    /// reach it are read back: their number and their direction.
    #[cfg(windows)]
    #[test]
    fn a_document_is_printed_straight_onto_the_printer() {
        let dir = tempfile::tempdir().unwrap();
        if !ready(dir.path()) {
            return;
        }
        let p = dir.path().join("a.pdf");
        std::fs::write(&p, test_pdf(&["Alpha", "Bravo", "Charlie", "Delta"], false)).unwrap();
        let out = dir.path().join("printed.pdf");
        let printer = "Microsoft Print to PDF";
        // page 1 alone, page 2 (turned: a wide page) alone, pages 3 and 4 side by side
        let job = json!({ "path": p.to_str().unwrap(), "printer": printer, "sheets": [[1], [2], [3, 4]], "copies": 1, "color": true, "name": "a test", "out": out.to_str().unwrap() });
        if let Err(e) = print::send(dir.path(), job, 3) {
            let e = format!("{e:#}");
            // (no such printer on this machine: nothing to check here)
            if e.contains("המדפסת אינה זמינה") && std::env::var_os("OK_PDFIUM_REQUIRED").is_none() {
                eprintln!("skipped: {printer} is not on this machine");
                return;
            }
            panic!("{e}");
        }
        let st = crate::contract::run(pdf_print_state, dir.path(), &json!({})).unwrap();
        assert_eq!((st["on"].as_bool(), st["done"].as_u64(), st["total"].as_u64()), (Some(false), Some(3), Some(3)));
        // the spooler writes the file a moment after the job is handed over
        let mut info = Value::Null;
        for _ in 0..100 {
            std::thread::sleep(Duration::from_millis(200));
            if std::fs::metadata(&out).map(|m| m.len() > 500).unwrap_or(false) {
                if let Ok(i) = call(dir.path(), "pdf_open", &json!({ "path": out.to_str().unwrap() })) {
                    if i["pages"] == 3 {
                        info = i;
                        break;
                    }
                }
            }
        }
        assert_eq!(info["pages"], 3, "the printed file");
        let sz = |k: usize| (info["sizes"][k * 2].as_f64().unwrap(), info["sizes"][k * 2 + 1].as_f64().unwrap());
        assert!(sz(0).0 < sz(0).1, "an upright sheet for an upright page: {:?}", sz(0));
        assert!(sz(1).0 > sz(1).1, "a sheet on its side for a wide page: {:?}", sz(1));
        assert!(sz(2).0 > sz(2).1, "a sheet on its side for two pages: {:?}", sz(2));
    }

    #[test]
    fn a_document_opens_with_all_its_sizes_and_its_pages_are_drawn() {
        let dir = tempfile::tempdir().unwrap();
        if !ready(dir.path()) {
            return;
        }
        let p = dir.path().join("a.pdf");
        std::fs::write(&p, test_pdf(&["Alpha", "Bravo", "Charlie"], false)).unwrap();
        let path = p.to_str().unwrap();
        let info = call(dir.path(), "pdf_open", &json!({ "path": path })).unwrap();
        assert_eq!(info["pages"], 3);
        // the second page is turned a quarter: its size is as it is shown
        assert_eq!(info["sizes"], json!([400.0, 600.0, 600.0, 400.0, 400.0, 600.0]));
        // a page with a red square: four bytes a pixel, the paper white, the letters dark, the square red
        let b = page(dir.path(), &json!({ "path": path, "page": 0, "w": 201, "h": 300 })).unwrap();
        let (kind, w, h, px) = pix::read(&b);
        assert_eq!((kind, w, h, b.len()), (4, 201, 300, 16 + 201 * 300 * 4));
        assert_eq!(px[5 * w + 5], [255, 255, 255]);
        assert_eq!(px[272 * w + 157], [255, 0, 0]); // (300..330, 40..70) points from the bottom, at half size
        assert!((20..110).any(|x| (135..152).any(|y| px[y * w + x][0] < 100)), "no letters where the text is");
        // a part of a bigger picture: the same square, drawn four times as large, cut out around it
        let part = page(dir.path(), &json!({ "path": path, "page": 0, "w": 800, "h": 1200, "x": 600, "y": 1050, "cw": 100, "ch": 100 })).unwrap();
        let (kind, w2, h2, px2) = pix::read(&part);
        assert_eq!((kind, w2, h2), (4, 100, 100));
        assert_eq!(px2[50 * 100 + 30], [255, 0, 0]);
        assert_eq!(px2[50 * 100 + 90], [255, 255, 255]);
        // turned by the user: the picture is as wide as the page was high, the square now at the bottom left
        let t = page(dir.path(), &json!({ "path": path, "page": 0, "w": 300, "h": 200, "rot": 1 })).unwrap();
        let (_, w3, h3, px3) = pix::read(&t);
        assert_eq!((w3, h3), (300, 200));
        assert_eq!(px3[157 * 300 + 27], [255, 0, 0]);
        // no such page, no such file, not a PDF
        assert!(page(dir.path(), &json!({ "path": path, "page": 3, "w": 10, "h": 10 })).is_err());
        assert!(call(dir.path(), "pdf_open", &json!({ "path": dir.path().join("none.pdf").to_str().unwrap() })).is_err());
        let bad = dir.path().join("bad.pdf");
        std::fs::write(&bad, b"this is not a PDF at all").unwrap();
        assert!(call(dir.path(), "pdf_open", &json!({ "path": bad.to_str().unwrap() })).is_err());
        // the file was saved again with other pages: the open document is not used any more
        std::thread::sleep(Duration::from_millis(20));
        std::fs::write(&p, test_pdf(&["One", "Two", "Three", "Four", "Five"], false)).unwrap();
        assert_eq!(call(dir.path(), "pdf_open", &json!({ "path": path })).unwrap()["pages"], 5);
        call(dir.path(), "pdf_close", &json!({ "path": path })).unwrap();
    }

    /// A scanned book: every page is one picture of `w`×`h` pixels filling it, its stream `body(page)` (with
    /// `filter` empty, the grey pixels themselves: a byte each).
    fn scan_pdf(pages: usize, (w, h): (usize, usize), filter: &str, body: impl Fn(usize) -> Vec<u8>) -> Vec<u8> {
        let mut pdf: Vec<u8> = b"%PDF-1.5\n".to_vec();
        let mut offs = vec![];
        let mut obj = |pdf: &mut Vec<u8>, dict: String, stream: Option<&[u8]>| {
            offs.push(pdf.len());
            pdf.extend(format!("{} 0 obj\n{dict}", offs.len()).bytes());
            if let Some(b) = stream {
                pdf.extend(b"\nstream\n");
                pdf.extend(b);
                pdf.extend(b"\nendstream");
            }
            pdf.extend(b"\nendobj\n");
        };
        let kids: Vec<String> = (0..pages).map(|i| format!("{} 0 R", 3 + i * 3)).collect();
        obj(&mut pdf, "<< /Type /Catalog /Pages 2 0 R >>".into(), None);
        obj(&mut pdf, format!("<< /Type /Pages /Count {pages} /Kids [{}] >>", kids.join(" ")), None);
        for i in 0..pages {
            let o = 3 + i * 3;
            obj(&mut pdf, format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /XObject << /Im0 {} 0 R >> >> /Contents {} 0 R >>", o + 1, o + 2), None);
            let b = body(i);
            let filter = if filter.is_empty() { String::new() } else { format!(" /Filter /{filter}") };
            obj(&mut pdf, format!("<< /Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceGray /BitsPerComponent 8{filter} /Length {} >>", b.len()), Some(&b));
            let c = b"q 300 0 0 400 0 0 cm /Im0 Do Q";
            obj(&mut pdf, format!("<< /Length {} >>", c.len()), Some(c));
        }
        let xref = pdf.len();
        pdf.extend(format!("xref\n0 {}\n0000000000 65535 f \n", offs.len() + 1).bytes());
        for o in &offs {
            pdf.extend(format!("{o:010} 00000 n \n").bytes());
        }
        pdf.extend(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", offs.len() + 1).bytes());
        pdf
    }

    #[test]
    fn a_document_much_was_read_of_is_opened_anew_and_drawn_the_same() {
        let dir = tempfile::tempdir().unwrap();
        if !ready(dir.path()) {
            return;
        }
        // twelve scanned pages of 600 KB each, every page its own grey: far more than `REOPEN_AFTER` is in the tests
        let p = dir.path().join("scan.pdf");
        std::fs::write(&p, scan_pdf(12, (1000, 600), "", |i| vec![20 + 15 * i as u8; 600_000])).unwrap();
        let path = p.to_str().unwrap();
        assert_eq!(call(dir.path(), "pdf_open", &json!({ "path": path })).unwrap()["pages"], 12);
        let before = REOPENED.load(std::sync::atomic::Ordering::Relaxed);
        // the first thread alone reads every page (the text and the links are always its own)
        for round in 0..2 {
            for i in 0..12 {
                let t = call(dir.path(), "pdf_layer", &json!({ "path": path, "page": i })).unwrap();
                assert_eq!((t["w"].as_f64(), t["h"].as_f64(), round), (Some(300.0), Some(400.0), round));
            }
        }
        let again = REOPENED.load(std::sync::atomic::Ordering::Relaxed) - before;
        assert!(again >= 4, "14 MB were read of the document and it was opened again {again} times");
        // and every page is still its own picture, whichever thread draws it and whenever it opened the document
        for i in (0..12).chain(0..12) {
            let b = page(dir.path(), &json!({ "path": path, "page": i, "w": 60, "h": 80 })).unwrap();
            let (_, w, h, px) = pix::read(&b);
            assert_eq!((w, h), (60, 80));
            let want = 20 + 15 * i as u8;
            assert!(px.iter().all(|c| c[0].abs_diff(want) <= 1), "page {i} is not its own grey");
        }
        call(dir.path(), "pdf_close", &json!({ "path": path })).unwrap();
    }

    #[test]
    fn the_pages_kept_open_are_few_and_fewer_when_their_pictures_are_heavy() {
        let dir = tempfile::tempdir().unwrap();
        if !ready(dir.path()) {
            return;
        }
        let kept = |path: &str| -> Vec<(u64, u64)> {
            let v = call(dir.path(), "pdf_kept", &json!({ "path": path })).unwrap();
            v.as_array().unwrap().iter().map(|p| (p[0].as_u64().unwrap(), p[1].as_u64().unwrap())).collect()
        };
        let read = |path: &str, pages: std::ops::Range<i64>| {
            for i in pages {
                call(dir.path(), "pdf_layer", &json!({ "path": path, "page": i })).unwrap();
            }
        };
        // pages of letters weigh nothing: the last `PAGES_KEPT` stay open, the newest first
        let words: Vec<String> = (0..9).map(|i| format!("Page {i}")).collect();
        let a = dir.path().join("letters.pdf");
        std::fs::write(&a, test_pdf(&words.iter().map(String::as_str).collect::<Vec<_>>(), false)).unwrap();
        let a = a.to_str().unwrap();
        read(a, 0..9);
        assert_eq!(kept(a), [(8, 0), (7, 0), (6, 0), (5, 0)]);
        // a black and white scan at 600 dpi is a bit a pixel once decoded (the stream itself is never read here:
        // only what the page says of its picture): 3 MB a page, and four stay
        let b = dir.path().join("bw.pdf");
        std::fs::write(&b, scan_pdf(6, (4150, 5880), "JBIG2Decode", |_| vec![0; 64])).unwrap();
        let b = b.to_str().unwrap();
        read(b, 0..6);
        let one = 4150 * 5880 / 8;
        assert_eq!(kept(b), [(5, one), (4, one), (3, one), (2, one)]);
        // a scan in colour or in greys is counted three bytes a pixel: 26 MB a page at 300 dpi, and only the
        // last `PAGES_LEAST` stay
        let c = dir.path().join("colour.pdf");
        std::fs::write(&c, scan_pdf(6, (2500, 3500), "DCTDecode", |_| vec![0; 64])).unwrap();
        let c = c.to_str().unwrap();
        read(c, 0..6);
        assert_eq!(kept(c), [(5, 2500 * 3500 * 3), (4, 2500 * 3500 * 3)]);
        for p in [a, b, c] {
            call(dir.path(), "pdf_close", &json!({ "path": p })).unwrap();
        }
    }

    #[test]
    fn several_threads_draw_at_once_and_draw_the_same() {
        let dir = tempfile::tempdir().unwrap();
        if !ready(dir.path()) {
            return;
        }
        let n = available(dir.path())["workers"].as_u64().unwrap_or(0);
        assert!(n >= 1);
        let p = dir.path().join("many.pdf");
        let words: Vec<String> = (0..12).map(|i| format!("Page {i}")).collect();
        std::fs::write(&p, test_pdf(&words.iter().map(String::as_str).collect::<Vec<_>>(), false)).unwrap();
        let path = p.to_str().unwrap().to_string();
        call(dir.path(), "pdf_open", &json!({ "path": path })).unwrap();
        let one = |k: i64| page(dir.path(), &json!({ "path": path, "page": k, "w": 240, "h": 360 })).unwrap();
        let alone: Vec<Vec<u8>> = (0..12).map(one).collect();
        // many requests at once, served by every drawing thread: each answer is the page's own picture
        let d = dir.path().to_path_buf();
        let together: Vec<(i64, Vec<u8>)> = std::thread::scope(|sc| {
            let hs: Vec<_> = (0..24i64)
                .map(|i| {
                    let (d, path) = (d.clone(), path.clone());
                    sc.spawn(move || (i % 12, page(&d, &json!({ "path": path, "page": i % 12, "w": 240, "h": 360 })).unwrap()))
                })
                .collect();
            hs.into_iter().map(|h| h.join().unwrap()).collect()
        });
        for (k, b) in together {
            assert!(b == alone[k as usize], "page {k} drawn otherwise");
        }
        // a document closed is closed in every thread: the file saved again shows its new pages everywhere
        call(dir.path(), "pdf_close", &json!({ "path": path })).unwrap();
    }

    #[test]
    fn a_grey_page_comes_as_one_byte_a_pixel_in_runs() {
        let dir = tempfile::tempdir().unwrap();
        if !ready(dir.path()) {
            return;
        }
        // black text only (the red square's colour made black)
        let pdf = String::from_utf8(test_pdf(&["Alpha", "Bravo"], false)).unwrap().replace("1 0 0 rg", "0 0 0 rg");
        let p = dir.path().join("g.pdf");
        std::fs::write(&p, pdf).unwrap();
        let path = p.to_str().unwrap();
        // a page of letters is drawn in full colour every time (and sent grey): the same picture
        let mut first = None;
        for w in [200usize, 200, 203] {
            let b = page(dir.path(), &json!({ "path": path, "page": 0, "w": w, "h": 300 })).unwrap();
            let (kind, w1, h, px) = pix::read(&b);
            assert_eq!((kind, w1, h), (2, w, 300));
            assert!(b.len() < w * 300 / 8, "a page of text in {} bytes", b.len());
            assert_eq!(px[5 * w + 5], [255; 3]);
            assert_eq!(px[272 * w + 157], [0; 3]);
            assert!((20..110).any(|x| (135..152).any(|y| px[y * w + x][0] < 100)), "no letters where the text is");
            if w == 200 {
                let same = first.get_or_insert_with(|| px.clone());
                let far = same.iter().zip(&px).filter(|(a, b)| a[0].abs_diff(b[0]) > 2).count();
                assert_eq!(far, 0, "the page is another picture the second time");
            }
        }
        // a part of the grey page
        let part = page(dir.path(), &json!({ "path": path, "page": 0, "w": 800, "h": 1200, "x": 600, "y": 1050, "cw": 100, "ch": 100 })).unwrap();
        let (kind, _, _, px) = pix::read(&part);
        assert_eq!((kind, px[50 * 100 + 30], px[50 * 100 + 90]), (2, [0; 3], [255; 3]));
    }

    #[test]
    fn a_scanned_page_is_drawn_grey_from_the_start_once_it_is_known() {
        let dir = tempfile::tempdir().unwrap();
        if !ready(dir.path()) {
            return;
        }
        // one grey picture over the whole page (4×4 squares of a board), and letters that are not drawn (3 Tr)
        let img: Vec<u8> = (0..16).map(|i| if (i % 4 + i / 4) % 2 == 0 { 30 } else { 220 }).collect();
        let content = "q 400 0 0 600 0 0 cm /Im1 Do Q\nBT 3 Tr /F1 20 Tf 40 300 Td (Hidden) Tj ET";
        let objs = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 600] /Resources << /XObject << /Im1 4 0 R >> /Font << /F1 6 0 R >> >> /Contents 5 0 R >>".to_string(),
            format!("<< /Type /XObject /Subtype /Image /Width 4 /Height 4 /ColorSpace /DeviceGray /BitsPerComponent 8 /Interpolate false /Length 16 >>\nstream\n{}\nendstream", img.iter().map(|&b| b as char).collect::<String>()),
            format!("<< /Length {} >>\nstream\n{content}\nendstream", content.len()),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_string(),
        ];
        // (the picture's bytes are above 127 too: the file is written byte by byte, not as text)
        let mut pdf: Vec<u8> = b"%PDF-1.4\n".to_vec();
        let mut offs = vec![];
        for (i, o) in objs.iter().enumerate() {
            offs.push(pdf.len());
            pdf.extend(format!("{} 0 obj\n", i + 1).bytes());
            pdf.extend(o.chars().map(|c| c as u32 as u8));
            pdf.extend(b"\nendobj\n");
        }
        let xref = pdf.len();
        pdf.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1).bytes());
        for o in offs {
            pdf.extend(format!("{o:010} 00000 n \n").bytes());
        }
        pdf.extend(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objs.len() + 1).bytes());
        let p = dir.path().join("s.pdf");
        std::fs::write(&p, pdf).unwrap();
        let path = p.to_str().unwrap();
        // the first time it is found to be a grey scan; the second time it is drawn grey: the same picture
        let a = page(dir.path(), &json!({ "path": path, "page": 0, "w": 200, "h": 300 })).unwrap();
        let b = page(dir.path(), &json!({ "path": path, "page": 0, "w": 200, "h": 300 })).unwrap();
        let (ka, _, _, pa) = pix::read(&a);
        let (kb, _, _, pb) = pix::read(&b);
        assert_eq!((ka, kb), (2, 2));
        assert_eq!((pa[10 * 200 + 10], pa[10 * 200 + 60]), ([30; 3], [220; 3]));
        assert_eq!(pa.iter().zip(&pb).filter(|(a, b)| a[0].abs_diff(b[0]) > 2).count(), 0, "drawn grey, the scan is another picture");
        // a big picture of a page not seen before (the small one first tells what it is): the same squares
        std::fs::copy(&p, dir.path().join("s2.pdf")).unwrap();
        let big = page(dir.path(), &json!({ "path": dir.path().join("s2.pdf").to_str().unwrap(), "page": 0, "w": 1200, "h": 1800 })).unwrap();
        let (kc, w, _, pc) = pix::read(&big);
        assert_eq!((kc, pc[60 * w + 60], pc[60 * w + 360]), (2, [30; 3], [220; 3]));
        // the letters that are not drawn are still the page's text
        assert_eq!(call(dir.path(), "pdf_layer", &json!({ "path": path, "page": 0 })).unwrap()["runs"][0][4], "Hidden");
    }

    #[test]
    fn grey_pixels_in_runs_and_as_they_are() {
        // every kind of stretch: long runs (over 129, over 255), short ones, single bytes, different bytes
        let mut g = vec![0u8; pix::HEAD];
        g.extend(std::iter::repeat_n(255, 5000));
        g.extend((0..300).map(|x| (x % 256) as u8));
        g.extend((0..700).map(|x: usize| if x % 7 < 3 { 9 } else { (x * 31 % 251) as u8 }));
        g.extend(std::iter::repeat_n(0, 129));
        g.extend(std::iter::repeat_n(1, 130));
        g.extend([5, 5, 6, 6, 6, 7, 8, 8]);
        g.extend(std::iter::repeat_n(200, 3));
        g.extend((0..127).map(|x| x as u8));
        g.extend(std::iter::repeat_n(255, 70_000));
        g.push(3);
        let n = g.len() - pix::HEAD;
        let want: Vec<[u8; 3]> = g[pix::HEAD..].iter().map(|&v| [v; 3]).collect();
        let b = pix::grey(g, n, 1);
        assert!(b.len() < 1500, "{} bytes", b.len());
        assert_eq!(pix::read(&b), (2, n, 1, want));
        // a picture that runs do not make smaller stays as it is
        let mut noise = vec![0u8; pix::HEAD];
        noise.extend((0..90_000usize).map(|x| (x * 97 + x / 300 * 31) as u8));
        let want: Vec<[u8; 3]> = noise[pix::HEAD..].iter().map(|&v| [v; 3]).collect();
        let b = pix::grey(noise, 300, 300);
        assert_eq!(b.len(), 16 + 90_000);
        assert_eq!(pix::read(&b), (1, 300, 300, want));
    }

    #[test]
    fn the_text_of_a_page_with_its_places_its_links_and_the_table_of_contents() {
        let dir = tempfile::tempdir().unwrap();
        if !ready(dir.path()) {
            return;
        }
        let p = dir.path().join("t.pdf");
        std::fs::write(&p, test_pdf(&["Alpha Bravo", "Charlie", "Delta"], false)).unwrap();
        let path = p.to_str().unwrap();
        let t = call(dir.path(), "pdf_layer", &json!({ "path": path, "page": 0 })).unwrap();
        assert_eq!((t["w"].as_f64(), t["h"].as_f64()), (Some(400.0), Some(600.0)));
        let runs = t["runs"].as_array().unwrap();
        assert_eq!(runs.len(), 1, "{runs:?}");
        assert_eq!(runs[0][4], "Alpha Bravo");
        // 20 pt letters whose line stands 300 pt above the bottom of a 600 pt page: y down
        let (x, y, w, h) = (runs[0][0].as_f64().unwrap(), runs[0][1].as_f64().unwrap(), runs[0][2].as_f64().unwrap(), runs[0][3].as_f64().unwrap());
        assert!((38.0..44.0).contains(&x) && (275.0..290.0).contains(&y) && (95.0..125.0).contains(&w) && (15.0..30.0).contains(&h), "{runs:?}");
        // the turned page: its text is where it is seen (the line runs down the page there)
        let t2 = call(dir.path(), "pdf_layer", &json!({ "path": path, "page": 1 })).unwrap();
        assert_eq!((t2["w"].as_f64(), t2["h"].as_f64()), (Some(600.0), Some(400.0)));
        let all: String = t2["runs"].as_array().unwrap().iter().map(|r| r[4].as_str().unwrap().to_string()).collect();
        assert!(all.contains('C'), "{t2}");
        for r in t2["runs"].as_array().unwrap() {
            assert!(r[0].as_f64().unwrap() >= 0.0 && r[0].as_f64().unwrap() + r[2].as_f64().unwrap() <= 600.5 && r[1].as_f64().unwrap() + r[3].as_f64().unwrap() <= 400.5, "{r}");
        }
        // the links of page 1: to the last page, and to an address
        let l = call(dir.path(), "pdf_layer", &json!({ "path": path, "page": 0 })).unwrap();
        let links = l["links"].as_array().unwrap();
        assert_eq!(links.len(), 2, "{l}");
        let inner = links.iter().find(|x| x[4] == 2).expect("the link to page 3");
        assert_eq!((inner[0].as_f64(), inner[1].as_f64(), inner[2].as_f64(), inner[3].as_f64()), (Some(30.0), Some(270.0), Some(350.0), Some(50.0)));
        assert!(links.iter().any(|x| x[5] == "https://example.org/a"));
        assert_eq!(call(dir.path(), "pdf_layer", &json!({ "path": path, "page": 2 })).unwrap()["links"], json!([]));
        // the table of contents and the details
        let o = call(dir.path(), "pdf_outline", &json!({ "path": path })).unwrap();
        assert_eq!(o.as_array().unwrap().iter().map(|x| (x["t"].as_str().unwrap().to_string(), x["p"].as_i64().unwrap())).collect::<Vec<_>>(), vec![("Part 1".to_string(), 0), ("Part 2".to_string(), 1), ("Part 3".to_string(), 2)]);
        let m = call(dir.path(), "pdf_meta", &json!({ "path": path })).unwrap();
        assert_eq!((m["Title"].as_str(), m["version"].as_str(), m["pages"].as_i64()), (Some("A test"), Some("1.4"), Some(3)));
    }

    #[test]
    fn some_pages_exported_as_a_document_of_their_own_with_their_table_of_contents() {
        let dir = tempfile::tempdir().unwrap();
        if !ready(dir.path()) {
            return;
        }
        let p = dir.path().join("t.pdf");
        std::fs::write(&p, test_pdf(&["Alpha", "Bravo", "Charlie", "Delta"], false)).unwrap();
        let path = p.to_str().unwrap();
        let out = dir.path().join("out.pdf");
        let r = crate::contract::run(pdf_export, dir.path(), &json!({ "path": path, "out": out.to_str().unwrap(), "from": 2, "to": 3 })).unwrap();
        assert_eq!((r["pages"].as_u64(), r["outline"].as_u64()), (Some(2), Some(2)));
        assert!(!dir.path().join("out.pdf.part").exists());
        let o = out.to_str().unwrap();
        assert_eq!(call(dir.path(), "pdf_open", &json!({ "path": o })).unwrap()["pages"], 2);
        // the pages themselves (their text), not pictures of them
        let t = call(dir.path(), "pdf_layer", &json!({ "path": o, "page": 1 })).unwrap();
        assert_eq!(t["runs"][0][4], "Charlie", "{t}");
        // the table of contents of the pages kept, pointing at them in the new document; the details as they were
        let ol = call(dir.path(), "pdf_outline", &json!({ "path": o })).unwrap();
        assert_eq!(ol.as_array().unwrap().iter().map(|x| (x["t"].as_str().unwrap().to_string(), x["p"].as_i64().unwrap())).collect::<Vec<_>>(), vec![("Part 2".to_string(), 0), ("Part 3".to_string(), 1)]);
        assert_eq!(call(dir.path(), "pdf_meta", &json!({ "path": o })).unwrap()["Title"], "A test");
        // the whole document: the very file
        let all = dir.path().join("all.pdf");
        let r = crate::contract::run(pdf_export, dir.path(), &json!({ "path": path, "out": all.to_str().unwrap() })).unwrap();
        assert_eq!(r["whole"], true);
        assert_eq!(std::fs::read(&all).unwrap(), std::fs::read(&p).unwrap());
    }

    #[test]
    fn hebrew_drawn_left_to_right_is_read_in_its_own_order() {
        let dir = tempfile::tempdir().unwrap();
        if !ready(dir.path()) {
            return;
        }
        // "abcd" stands for the letters ד ג ב א drawn from the left: the line that is seen is אבגד
        let p = dir.path().join("h.pdf");
        std::fs::write(&p, test_pdf(&["abcd"], true)).unwrap();
        let t = call(dir.path(), "pdf_layer", &json!({ "path": p.to_str().unwrap(), "page": 0 })).unwrap();
        assert_eq!(t["runs"][0][4], "אבגד", "{t}");
    }

    #[test]
    fn a_pdf_kept_inside_a_pack_is_drawn_from_there() {
        let dir = tempfile::tempdir().unwrap();
        if !ready(dir.path()) {
            return;
        }
        let folder = dir.path().join("books");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("doc.pdf"), test_pdf(&["Alpha", "Bravo"], false)).unwrap();
        let pack = dir.path().join("p.okpack");
        let map = crate::packfolder::read_map("doc.pdf\tA document\tMine\n").unwrap();
        let meta = crate::okpack::PackMeta { id: "t".into(), name: "t".into(), version: "1".into(), ..Default::default() };
        crate::packfolder::build(&folder, &map, &pack, meta, &dir.path().join("cache"), "", "").unwrap();
        let book = crate::okpack::open(pack.to_str().unwrap()).unwrap();
        let id = book["books"][0]["id"].as_i64().unwrap();
        let path = format!("{}{id}:{}", crate::okpack::FILE_PREFIX, pack.to_str().unwrap());
        assert_eq!(call(dir.path(), "pdf_open", &json!({ "path": path })).unwrap()["pages"], 2);
        let b = page(dir.path(), &json!({ "path": path, "page": 1, "w": 100, "h": 150 })).unwrap();
        let (kind, w, h, _) = pix::read(&b);
        assert_eq!((kind, w, h), (4, 100, 150));
        call(dir.path(), "pdf_close", &json!({ "path": path })).unwrap();
    }
}
