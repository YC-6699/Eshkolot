//! Downloading book packs and their updates from the internet.
//!
//! A pack's `update_url` points to a manifest (JSON). A download runs in the background and is
//! watched by its job number; the file is checked against its sha256 before it is put in place,
//! so a broken or partial download never replaces a pack. Private packs come from GitHub release
//! assets and need the subscriber's token (`Authorization: Bearer …`). A big pack may be published
//! in parts (`file.parts`), downloaded one after the other into one file.
//!
//! A download that was cut off goes on from where it stopped: what came is kept beside the place of the file
//! (`<file>.part`, with a note of which file it is, `<file>.part.of`), and the server is asked for the rest. While the
//! program runs it is tried again by itself until the connection is back; after the program was closed, or the
//! computer turned off, the next download of the very same file begins from there. The sha256 is of the whole file.
//!
//! A pack file the user received is imported: copied into `<data>/packs` (in the background, with
//! its progress), and from then on the program uses and updates only its own copy. The user's file
//! is only read, never changed, moved or deleted.

use crate::{okpack, platform};
use anyhow::{anyhow, bail, Result};
use parking_lot::Mutex;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

/// Certificates are checked by the system (Windows' own store), not only by a built-in list: many
/// users sit behind an internet filter that inspects secure connections with its own root
/// certificate, installed in Windows. The in-app updater does the same.
pub(crate) fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .tls_config(ureq::tls::TlsConfig::builder().root_certs(ureq::tls::RootCerts::PlatformVerifier).build())
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .http_status_as_error(false)
        .build()
        .into()
}

/// A public GitHub address (a repository's raw files, a release's public download, GitHub's storage): never
/// sent a key. The public libraries live there; a user's library key (or an old pack's own key) sent along
/// could only be refused, if it ever expires.
fn public_github(url: &str) -> bool {
    let host = url.split("://").nth(1).unwrap_or("").split(['/', '?', '#']).next().unwrap_or("").to_ascii_lowercase();
    matches!(host.as_str(), "raw.githubusercontent.com" | "github.com" | "objects.githubusercontent.com" | "release-assets.githubusercontent.com")
}

/// The program's repositories that were renamed (`app.json` → `repoMoves`, "old=new;old=new"). GitHub
/// sends a request for the old name on to the new one, but leaves out the key on the way, so a private
/// repository answers "not found": then the same address is asked again under the new name.
pub(crate) fn moved(url: &str) -> Option<String> {
    let low = url.to_ascii_lowercase();
    env!("OK_REPO_MOVES").split(';').filter_map(|m| m.split_once('=')).find_map(|(old, new)| {
        let key = format!("/{}/", old.to_ascii_lowercase());
        low.find(&key).map(|i| format!("{}/{}/{}", &url[..i], new, &url[i + key.len()..]))
    })
}

/// A connection that broke, or a server that is busy for now: the same request may succeed later.
#[derive(Debug)]
struct Broken(String);
impl std::fmt::Display for Broken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for Broken {}

/// An error's text as it is shown to the user: without the addresses the program asks (the libraries of the
/// connection put them in some of their errors), which tell him nothing.
pub fn no_address(text: &str) -> String {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r#"(?i)https?://[^\s"'()<>]+|[\w.-]*github[\w.-]*"#).expect("a fixed pattern")).replace_all(text, "השרת").into_owned()
}

fn request(url: &str, token: Option<&str>, accept: &str) -> Result<ureq::http::Response<ureq::Body>> {
    request_from(url, token, accept, 0, None)
}

/// The file from its byte `from` on (0 = all of it), its body read for at most `within`.
fn request_from(url: &str, token: Option<&str>, accept: &str, from: u64, within: Option<Duration>) -> Result<ureq::http::Response<ureq::Body>> {
    match request1(url, token, accept, from, within) {
        Err(e) if e.to_string().contains("לא נמצא") => match moved(url) {
            Some(u) => request1(&u, token, accept, from, within),
            None => Err(e),
        },
        r => r,
    }
}

fn request1(url: &str, token: Option<&str>, accept: &str, from: u64, within: Option<Duration>) -> Result<ureq::http::Response<ureq::Body>> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        bail!("כתובת לא תקינה");
    }
    let mut r = agent().get(url).config().timeout_recv_body(within).build().header("Accept", accept).header("User-Agent", concat!("ohalei-kedem/", env!("CARGO_PKG_VERSION")));
    if let Some(t) = token.filter(|t| !t.trim().is_empty() && !public_github(url)) {
        r = r.header("Authorization", &format!("Bearer {}", t.trim()));
    }
    if from > 0 {
        // the bytes as they are kept there: a compressed answer would count others
        r = r.header("Range", &format!("bytes={from}-")).header("Accept-Encoding", "identity");
    }
    let res = r.call().map_err(|e| Broken(format!("אין חיבור לאינטרנט, או שהשרת לא ענה ({})", no_address(&e.to_string()))))?;
    match res.status().as_u16() {
        200..=299 => Ok(res),
        401 | 403 => bail!("אין הרשאה להוריד את הקובץ (מפתח הגישה חסר או אינו תקף)"),
        404 => bail!("הקובץ לא נמצא בשרת"),
        416 if from > 0 => Ok(res), // nothing after that byte: the file is all here
        s @ (408 | 429 | 500..=599) => Err(Broken(format!("השרת החזיר שגיאה {s}")).into()),
        s => bail!("השרת החזיר שגיאה {s}"),
    }
}

/// The other addresses of one of the open libraries' small files (their list, a library's manifest): a web filter may
/// refuse the one they are published at (raw.githubusercontent.com) and let the program's own site through. None for
/// any other address.
fn mirrors(url: &str) -> Vec<String> {
    let (base, list) = (env!("OK_PACKS_BASE"), env!("OK_PACKS_MIRRORS"));
    let Some(file) = url.strip_prefix(base).filter(|f| !base.is_empty() && !f.is_empty()) else { return vec![] };
    let all: Vec<String> = serde_json::from_str(list).unwrap_or_default();
    all.iter().map(|m| if m.contains("{}") { m.replace("{}", file) } else { format!("{m}{file}") }).collect()
}

/// A manifest or any small JSON file.
pub fn get_json(url: &str, token: Option<&str>) -> Result<Value> {
    get_json_of(url, &mirrors(url), token)
}

/// The file at `url`, or at the first of the `others` that gives it. A filter's own page in its place is no JSON, and
/// counts as a refusal. When none does, the error is the first address's.
fn get_json_of(url: &str, others: &[String], token: Option<&str>) -> Result<Value> {
    // the address that answered last is asked first: a refused one may take twenty seconds to say so
    static LAST: AtomicU64 = AtomicU64::new(0);
    if others.is_empty() {
        return json_at(url, token);
    }
    let all: Vec<&str> = std::iter::once(url).chain(others.iter().map(String::as_str)).collect();
    let first = LAST.load(Ordering::Relaxed) as usize % all.len();
    let mut errs: Vec<(usize, anyhow::Error)> = vec![];
    for i in std::iter::once(first).chain((0..all.len()).filter(|i| *i != first)) {
        match json_at(all[i], if i == 0 { token } else { None }) {
            Ok(v) => {
                LAST.store(i as u64, Ordering::Relaxed);
                return Ok(v);
            }
            Err(e) => errs.push((i, e)),
        }
    }
    errs.sort_by_key(|e| e.0);
    Err(errs.swap_remove(0).1)
}

fn json_at(url: &str, token: Option<&str>) -> Result<Value> {
    // a file in a GitHub repository (…/contents/…): the API sends the file itself only when asked for "raw";
    // a release asset (…/releases/assets/…) comes as bytes
    let accept = if url.contains("api.github.com") && url.contains("/contents/") {
        "application/vnd.github.raw"
    } else if url.contains("api.github.com") {
        "application/octet-stream"
    } else {
        "application/json"
    };
    let mut res = request(url, token, accept)?;
    let text = res.body_mut().with_config().limit(16 * 1024 * 1024).read_to_string()?;
    serde_json::from_str(&text).map_err(|_| anyhow!("התשובה מהשרת אינה קובץ עדכונים תקין"))
}

/// A short text file (a model's `version.txt`, mikdash.rs), at most 1 MB.
pub fn get_text(url: &str) -> Result<String> {
    let mut res = request(url, None, "text/plain")?;
    Ok(res.body_mut().with_config().limit(1024 * 1024).read_to_string()?)
}

pub(crate) struct Job {
    done: AtomicU64,
    total: AtomicU64,
    stop: AtomicBool,
    /// running | ok | error | stopped
    state: Mutex<(String, Option<String>)>,
    out: PathBuf,
    /// the sha256 of the file it brings ('' = no download)
    sha: String,
    /// the file is ready, but it could not take the old pack's place yet: it will at the next start
    deferred: AtomicBool,
    /// the connection broke, and the download waits to go on
    waiting: AtomicBool,
}

fn jobs() -> &'static Mutex<HashMap<u64, Arc<Job>>> {
    static J: OnceLock<Mutex<HashMap<u64, Arc<Job>>>> = OnceLock::new();
    J.get_or_init(|| Mutex::new(HashMap::new()))
}
static NEXT: AtomicU64 = AtomicU64::new(1);

/// A size as a manifest gives it: what is not a whole number counts as unknown (0), as it always did.
fn size<'de, D: Deserializer<'de>>(d: D) -> Result<u64, D::Error> {
    Ok(Value::deserialize(d)?.as_u64().unwrap_or(0))
}

/// One part of a file that comes in parts.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "DownloadPart"))]
pub struct Part {
    pub url: String,
    #[serde(default, deserialize_with = "size")]
    #[cfg_attr(test, ts(optional = nullable, type = "number"))]
    pub size: u64,
}

/// A file to download, as a manifest names it: one `url`, or `parts` joined in their order; its `sha256`
/// (of the whole file) and its `size`.
#[derive(Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Download {
    #[cfg_attr(test, ts(optional = nullable))]
    pub url: Option<String>,
    #[cfg_attr(test, ts(optional = nullable))]
    pub parts: Option<Vec<Part>>,
    pub sha256: String,
    #[serde(default, deserialize_with = "size")]
    #[cfg_attr(test, ts(optional = nullable, type = "number"))]
    pub size: u64,
    /// where the file goes (`pack_download`)
    #[cfg_attr(test, ts(optional = nullable))]
    pub out: Option<String>,
    /// the key of a private library
    #[cfg_attr(test, ts(optional = nullable))]
    pub token: Option<String>,
    /// the file replaces the pack that is there (an update)
    #[cfg_attr(test, ts(optional = nullable))]
    pub swap: Option<bool>,
    /// the pack's id (`pack_index_download`)
    #[cfg_attr(test, ts(optional = nullable))]
    pub id: Option<String>,
}

impl Download {
    /// The file's parts with their sizes, and the size of the whole.
    fn parts(&mut self) -> Result<(Vec<(String, u64)>, u64)> {
        let parts: Vec<(String, u64)> = match self.parts.take().filter(|p| !p.is_empty()) {
            Some(ps) => ps.into_iter().map(|p| (p.url, p.size)).collect(),
            None => vec![(self.url.take().ok_or_else(|| anyhow!("חסרה כתובת"))?, self.size)],
        };
        let total = if parts.len() > 1 { parts.iter().map(|p| p.1).sum() } else { self.size };
        Ok((parts, total))
    }
}

/// A job that began in the background: its number, for `pack_download_status`.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "JobStarted"))]
pub struct Started {
    pub job: u64,
}

/// Starts a download in the background: the file (the parts joined in their order) goes to `out` only when
/// its sha256 is right; with `swap` it replaces the pack there (an update).
pub fn start(mut d: Download) -> Result<Started> {
    let (parts, total) = d.parts()?;
    let sha = d.sha256.to_lowercase();
    let out = PathBuf::from(d.out.ok_or_else(|| anyhow!("חסר מקום לשמירה"))?);
    let (token, swap) = (d.token, d.swap.unwrap_or(false));
    if let Some(job) = under_way(&out, &sha) {
        return Ok(Started { job });
    }
    let job = begin(out.clone(), total, sha.clone(), move |job| download(job, &parts, token.as_deref(), &sha, &out, swap))?;
    Ok(Started { job })
}

/// How long a pack's books wait for its index that is being downloaded, before they are indexed here
const HOLD: Duration = Duration::from_secs(20 * 60);

/// Downloads a pack's ready search index (the manifest's `index`, with the pack's `id`) and puts it to use.
/// The file is checked by its sha256, unpacked into the data folder and checked again
/// (corpus::install_pack_index); the job's state says when it is in use.
pub fn start_index(data_dir: &Path, mut d: Download) -> Result<Started> {
    let (parts, total) = d.parts()?;
    let sha = d.sha256.to_lowercase();
    let pack = d.id.unwrap_or_default();
    let id: String = pack.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    let dir = data_dir.join("corpus-packs");
    std::fs::create_dir_all(&dir)?;
    let out = dir.join(format!("{}.okindex", if id.is_empty() { "pack" } else { &id }));
    if let Some(job) = under_way(&out, &sha) {
        return Ok(Started { job });
    }
    let token = d.token;
    let data = data_dir.to_path_buf();
    let held = Arc::new(Mutex::new(!pack.is_empty()));
    let (h, d, p) = (held.clone(), data_dir.to_path_buf(), pack.clone());
    let job = begin(out.clone(), total, sha.clone(), move |job| {
        // the pack's books wait for the index that is on its way: indexing them here meanwhile would only fill the disk
        // (as much again as the index itself) and be thrown away when it comes
        if !pack.is_empty() {
            crate::corpus::get(&data)?.hold(&pack, true);
        }
        let r = download(job, &parts, token.as_deref(), &sha, &out, true).and_then(|_| crate::corpus::install_pack_index(&data, &out).map(|_| ()));
        let mut on = held.lock();
        if std::mem::take(&mut *on) {
            crate::corpus::get(&data)?.hold(&pack, false);
        }
        r
    })?;
    if !p.is_empty() {
        let j = jobs().lock().get(&job).cloned();
        std::thread::Builder::new().name("pack-hold".into()).spawn(move || {
            // … but not for long: with a slow connection, or none, they are indexed here after all
            let until = std::time::Instant::now() + HOLD;
            while std::time::Instant::now() < until && j.as_ref().is_some_and(|j| j.state.lock().0 == "running") {
                std::thread::sleep(HOLD / 600);
            }
            let mut on = h.lock();
            if std::mem::take(&mut *on) {
                if let Ok(c) = crate::corpus::get(&d) {
                    c.hold(&p, false);
                }
            }
        })?;
    }
    Ok(Started { job })
}

/// The job that is bringing this very file to this place now: one that waits for the connection may last, and a second
/// one would write into the same file. One that brings another file there (a version that a newer one replaced
/// meanwhile) is stopped: the new one begins when it has ended (`begin`).
fn under_way(out: &Path, sha: &str) -> Option<u64> {
    let jobs = jobs().lock();
    let running = || jobs.iter().filter(|(_, j)| j.out == out && !j.stop.load(Ordering::SeqCst) && j.state.lock().0 == "running");
    let same = running().find(|(_, j)| j.sha == sha).map(|(id, _)| *id);
    if same.is_none() {
        running().filter(|(_, j)| !j.sha.is_empty()).for_each(|(_, j)| j.stop.store(true, Ordering::SeqCst));
    }
    same
}

/// Runs a job in a background thread below normal priority; its number is returned at once.
pub(crate) fn spawn(out: PathBuf, total: u64, work: impl FnOnce(&Job) -> Result<()> + Send + 'static) -> Result<u64> {
    begin(out, total, String::new(), work)
}

/// `spawn` for the download of the file `sha`: it waits first for the downloads to the same place that were stopped,
/// which may still be reading, and take what they brought away with them.
fn begin(out: PathBuf, total: u64, sha: String, work: impl FnOnce(&Job) -> Result<()> + Send + 'static) -> Result<u64> {
    let job = Arc::new(Job { done: 0.into(), total: total.into(), stop: false.into(), state: Mutex::new(("running".into(), None)), out, sha, deferred: false.into(), waiting: false.into() });
    let id = NEXT.fetch_add(1, Ordering::SeqCst);
    let before: Vec<Arc<Job>> = {
        let mut jobs = jobs().lock();
        let b = jobs.values().filter(|j| !job.sha.is_empty() && j.out == job.out && j.stop.load(Ordering::SeqCst)).cloned().collect();
        jobs.insert(id, job.clone());
        b
    };
    std::thread::Builder::new().name("pack-download".into()).spawn(move || {
        platform::background_thread();
        while before.iter().any(|j| j.state.lock().0 == "running") && !job.stop.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(50));
        }
        let r = if job.stop.load(Ordering::SeqCst) { Err(anyhow!("stopped")) } else { work(&job) };
        let mut st = job.state.lock();
        *st = match r {
            Ok(()) => ("ok".into(), None),
            Err(_) if job.stop.load(Ordering::SeqCst) => ("stopped".into(), None),
            Err(e) => ("error".into(), Some(format!("{e:#}"))),
        };
    })?;
    Ok(id)
}

fn part_of(out: &Path) -> PathBuf {
    out.with_extension(format!("{}.part", out.extension().and_then(|e| e.to_str()).unwrap_or("")))
}

/// Copies from `from` into `f`, counting the bytes on the job and hashing them, until the end or a stop. What could
/// not be read is a `Broken`; what could not be written is not.
fn pump(job: &Job, from: &mut dyn Read, f: &mut std::fs::File, h: &mut Sha256) -> Result<u64> {
    let mut buf = vec![0u8; 1024 * 1024];
    let mut got = 0u64;
    loop {
        if job.stop.load(Ordering::SeqCst) {
            bail!("stopped");
        }
        let n = match from.read(&mut buf) {
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(Broken(format!("החיבור נקטע ({e})")).into()),
        };
        if n == 0 {
            return Ok(got);
        }
        h.update(&buf[..n]);
        f.write_all(&buf[..n])?;
        got += n as u64;
        job.done.fetch_add(n as u64, Ordering::Relaxed);
    }
}

/// The note beside a file that is being downloaded: the sha256 of the whole file it is the beginning of.
fn note_of(part: &Path) -> PathBuf {
    PathBuf::from(format!("{}.of", part.display()))
}

fn drop_part(part: &Path) {
    let _ = std::fs::remove_file(note_of(part));
    let _ = std::fs::remove_file(part);
}

/// Beginnings of files that no one went on with for two weeks (a version that a newer one replaced) take no more room,
/// nor does the copy of a library's file (`import`) that the program was closed in the middle of, after a day.
pub(crate) fn sweep(dir: &Path, but: &Path) {
    let old = |p: &Path, days: u64| std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_none_or(|d| d > Duration::from_secs(days * 86400));
    for f in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let (name, path) = (f.file_name().to_string_lossy().into_owned(), f.path());
        let part = path.with_extension("");
        if name.ends_with(".okpack.copy") && old(&path, 1) {
            let _ = std::fs::remove_file(&path);
        } else if name.ends_with(".part.of") && part != but && old(&part, 14) && old(&path, 14) {
            drop_part(&part);
        }
    }
}

/// How long a broken download waits before each try, and after how many tries in a row that brought nothing it gives up
/// (about half a day; what came is kept). One that never got a byte is told of soon: the address itself may be blocked.
#[cfg(not(test))]
const PAUSES: [u64; 6] = [2_000, 5_000, 10_000, 20_000, 30_000, 60_000];
#[cfg(test)]
const PAUSES: [u64; 6] = [20, 20, 20, 20, 20, 20];
/// One answer is read for so long at most, and the next goes on from there: a connection that died without a word would
/// else be waited for for ever.
#[cfg(not(test))]
const ONE_ANSWER: Duration = Duration::from_secs(180);
#[cfg(test)]
const ONE_ANSWER: Duration = Duration::from_secs(2);
const TRIES: usize = 720;
const TRIES_AT_FIRST: usize = 3;

pub(crate) fn download(job: &Job, parts: &[(String, u64)], token: Option<&str>, sha: &str, out: &Path, swap: bool) -> Result<()> {
    let part = part_of(out);
    if let Some(d) = out.parent() {
        std::fs::create_dir_all(d)?;
        sweep(d, &part);
    }
    let r = (|| -> Result<()> {
        // what an earlier download of this very file brought
        let ours = std::fs::read_to_string(note_of(&part)).is_ok_and(|n| n.trim() == sha);
        let had = ours && bring(job, parts, token, &part, sha, true)?;
        if !had && !bring(job, parts, token, &part, sha, false)? {
            bail!("הקובץ שהורד פגום (החתימה אינה תואמת). נסו שוב מאוחר יותר.");
        }
        let _ = std::fs::remove_file(note_of(&part));
        if swap || !out.exists() {
            if !okpack::swap_or_defer(out, &part)? {
                job.deferred.store(true, Ordering::Relaxed);
            }
        } else {
            bail!("כבר קיים קובץ בשם הזה: {}", out.display());
        }
        Ok(())
    })();
    job.waiting.store(false, Ordering::Relaxed);
    if let Err(e) = &r {
        // only what a broken connection left is kept, to go on from there
        if job.stop.load(Ordering::SeqCst) || !e.is::<Broken>() {
            drop_part(&part);
        }
    }
    r
}

/// Brings the file into `part`, going on after what is there (`go_on`) or from its beginning, and again each time the
/// connection breaks. Whether what is there in the end is the file, by its sha256.
fn bring(job: &Job, parts: &[(String, u64)], token: Option<&str>, part: &Path, sha: &str, go_on: bool) -> Result<bool> {
    let mut f = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(!go_on).open(part)?;
    let mut h = Sha256::new();
    job.done.store(0, Ordering::Relaxed);
    let whole: u64 = parts.iter().map(|p| p.1).sum();
    // (where a later part begins is known only by the sizes of those before it)
    if go_on && ((parts.len() > 1 && parts.iter().any(|p| p.1 == 0)) || (whole > 0 && f.metadata()?.len() > whole)) {
        return Ok(false);
    }
    std::fs::write(note_of(part), sha)?;
    // what is here is read again, as the sha256 is of the whole file
    let (mut at, mut buf) = (0u64, vec![0u8; 1024 * 1024]);
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 || job.stop.load(Ordering::SeqCst) {
            break;
        }
        h.update(&buf[..n]);
        at += n as u64;
        job.done.store(at, Ordering::Relaxed);
    }
    drop(buf);
    f.seek(SeekFrom::Start(at))?;
    let (mut i, mut start) = (0usize, 0u64);
    let (mut tries, mut any) = (0usize, at > 0);
    let mut ranges = true; // until the server shows that it knows none
    while let Some((url, size)) = parts.get(i) {
        if *size > 0 && at >= start + size {
            (i, start) = (i + 1, start + size);
            continue;
        }
        let before = at;
        let r = one(job, url, token, at - start, if parts.len() > 1 { *size } else { 0 }, &mut ranges, &mut f, &mut h);
        // what was written, whether the piece ended or broke
        at = f.stream_position()?;
        any |= at > before;
        match r {
            Ok(()) => {
                if parts.len() > 1 && *size > 0 && at != start + size {
                    bail!("חלק {} של הקובץ לא הורד במלואו. נסו שוב מאוחר יותר.", i + 1);
                }
                (i, start) = (i + 1, at);
            }
            Err(e) if e.is::<Broken>() && !job.stop.load(Ordering::SeqCst) => {
                if at > before {
                    tries = 0; // (it goes on at once)
                    continue;
                }
                tries += 1;
                if tries >= if any { TRIES } else { TRIES_AT_FIRST } {
                    f.sync_all()?;
                    return Err(e);
                }
                job.waiting.store(true, Ordering::Relaxed);
                let until = std::time::Instant::now() + Duration::from_millis(PAUSES[(tries - 1).min(PAUSES.len() - 1)]);
                while std::time::Instant::now() < until && !job.stop.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(PAUSES[0].min(250)));
                }
            }
            Err(e) => return Err(e),
        }
    }
    f.sync_all()?;
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect::<String>() == sha)
}

/// One request for a part of the file, from its byte `from` on, written on at the place of `f`. `size`: the part's, when
/// the file comes in several (0 = the file is one).
#[allow(clippy::too_many_arguments)] // (one step of `bring`, on all that it holds)
fn one(job: &Job, url: &str, token: Option<&str>, from: u64, size: u64, ranges: &mut bool, f: &mut std::fs::File, h: &mut Sha256) -> Result<()> {
    let mut res = request_from(url, token, "application/octet-stream", from, ranges.then_some(ONE_ANSWER))?;
    job.waiting.store(false, Ordering::Relaxed);
    let status = res.status().as_u16();
    if status == 416 {
        return Ok(());
    }
    let len = res.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok());
    // a server that knows no ranges sends the file from its beginning: what is here already is passed over
    let mut skip = if status == 206 { 0 } else { from };
    *ranges &= skip == 0;
    if let Some(n) = len.filter(|_| size == 0) {
        job.total.store(if status == 206 { from + n } else { n }, Ordering::Relaxed);
    }
    let mut body = res.body_mut().with_config().limit(u64::MAX).reader();
    let mut buf = vec![0u8; if skip > 0 { 1024 * 1024 } else { 0 }];
    while skip > 0 {
        if job.stop.load(Ordering::SeqCst) {
            bail!("stopped");
        }
        let most = skip.min(buf.len() as u64) as usize;
        match body.read(&mut buf[..most]) {
            Ok(0) => bail!("הקובץ בשרת השתנה. נסו שוב."),
            Ok(n) => skip -= n as u64,
            Err(e) => return Err(Broken(format!("החיבור נקטע ({e})")).into()),
        }
    }
    let n = pump(job, &mut body, f, h)?;
    // an answer that ended early without saying so
    let due = if size > 0 { Some(size - from) } else { len.map(|l| if status == 206 { l } else { l - from.min(l) }) };
    if due.is_some_and(|d| n < d) {
        return Err(Broken("החיבור נקטע".into()).into());
    }
    Ok(())
}

/// How a background job stands (a download, an import, an export, an update from a file).
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct JobStatus {
    /// `running`, `ok`, `error`, `stopped`
    pub state: String,
    pub error: Option<String>,
    /// bytes done, and of how many (0 = not known)
    pub done: u64,
    pub total: u64,
    pub out: String,
    /// the file is ready, but takes the old pack's place only at the next start
    pub deferred: bool,
    /// the connection broke: the download goes on from where it stopped when it is back
    pub waiting: bool,
}

pub fn status(job: u64) -> Result<JobStatus> {
    let j = jobs().lock().get(&job).cloned().ok_or_else(|| anyhow!("אין הורדה כזו"))?;
    let st = j.state.lock().clone();
    Ok(JobStatus {
        state: st.0,
        error: st.1,
        done: j.done.load(Ordering::Relaxed),
        total: j.total.load(Ordering::Relaxed),
        out: j.out.to_string_lossy().into_owned(),
        deferred: j.deferred.load(Ordering::Relaxed),
        waiting: j.waiting.load(Ordering::Relaxed),
    })
}

pub fn stop(job: u64) {
    if let Some(j) = jobs().lock().get(&job) {
        j.stop.store(true, Ordering::SeqCst);
    }
}

/// Where downloaded packs are kept: `<data>/packs`.
pub fn dir(data_dir: &Path) -> PathBuf {
    data_dir.join("packs")
}

fn same_file(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => false,
    }
}

/// Whether `p` is a file inside the program's packs folder (and not the folder itself).
pub fn is_ours(data_dir: &Path, p: &Path) -> bool {
    let d = dir(data_dir);
    let _ = std::fs::create_dir_all(&d);
    let d = std::fs::canonicalize(&d).unwrap_or(d);
    let p = p.parent().and_then(|x| std::fs::canonicalize(x).ok()).map(|x| x.join(p.file_name().unwrap_or_default())).unwrap_or_else(|| p.to_path_buf());
    p.parent() == Some(d.as_path())
}

/// A file name for a pack's copy, from its id.
fn file_name_for(id: &str) -> String {
    let n: String = id.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '_' }).collect();
    let n = n.trim_matches('.').to_string();
    format!("{}.okpack", if n.is_empty() { "pack".into() } else { n })
}

/// A pack that is being imported: the job that copies it, where the copy goes, and the pack's id.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PackImported"))]
pub struct Imported {
    pub job: Option<u64>,
    pub out: String,
    pub id: String,
}

/// Imports a pack file the user received: `{src, out?}`. The file is checked to be a pack, then
/// copied in the background into the program's packs folder (to `out`, which must be there: the
/// copy of an installed pack with the same id is replaced; else `<id>.okpack`); the copy is checked
/// again and only then put in place; `job` is null when `src` already is the copy.
pub fn import_start(data_dir: &Path, src: &str, out: Option<&str>) -> Result<Imported> {
    let src = PathBuf::from(src);
    let info = okpack::version_info(&src).map_err(|_| anyhow!("הקובץ אינו חבילת ספרים"))?;
    let id = info.id().to_string();
    let out = match out.filter(|s| !s.is_empty()) {
        Some(o) => {
            let o = PathBuf::from(o);
            if !is_ours(data_dir, &o) {
                bail!("מקום לא תקין לחבילה");
            }
            o
        }
        None => dir(data_dir).join(file_name_for(&id)),
    };
    if same_file(&src, &out) {
        return Ok(Imported { job: None, out: out.to_string_lossy().into_owned(), id });
    }
    let size = std::fs::metadata(&src)?.len();
    let o2 = out.clone();
    let data = data_dir.to_path_buf();
    let job = spawn(out.clone(), size, move |job| import(job, &data, &src, &o2))?;
    Ok(Imported { job: Some(job), out: out.to_string_lossy().into_owned(), id })
}

/// A library that is being updated from a file: the job (null with `already`: the library already is that
/// version), the pack it updates, the version it gives and the library's name.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PackUpdating"))]
pub struct Updating {
    pub job: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub already: Option<bool>,
    pub out: String,
    pub version: String,
    pub name: String,
}

/// An update file (`.okdelta`) the user received, for a library installed here (a private library that is
/// never online: its maker sends only what changed, not the whole pack again). `{src, packs: [paths]}`: the
/// update is checked against the installed packs, and applied in the background to the one it was made from;
/// the result takes its place (now, or at the next start when Windows holds it open). The user's file is only read.
pub fn update_file_start(src: &str, packs: &[String]) -> Result<Updating> {
    let src = PathBuf::from(src);
    let d = okpack::version_info(&src).map_err(|_| anyhow!("הקובץ אינו קובץ עדכון של ספרייה"))?;
    let g = |v: &Option<String>| v.clone().unwrap_or_default();
    if g(&d.delta_from).is_empty() && g(&d.delta_from_hash).is_empty() {
        bail!("הקובץ אינו קובץ עדכון, אלא ספרייה שלמה. ייבאו אותו כקובץ ספרייה.");
    }
    let (id, name) = (g(&d.id), g(&d.name));
    let mine: Vec<(PathBuf, okpack::PackInfo)> = packs.iter().map(PathBuf::from).filter_map(|p| okpack::version_info(&p).ok().map(|v| (p, v))).filter(|(_, v)| v.id() == id).collect();
    if mine.is_empty() {
        bail!("העדכון הזה שייך לספרייה \"{name}\", והיא אינה מותקנת בתוכנה. ייבאו קודם את הספרייה עצמה.");
    }
    let to = g(&d.target_hash);
    if let Some((p, v)) = mine.iter().find(|(_, v)| !to.is_empty() && g(&v.books_hash) == to) {
        return Ok(Updating { job: None, already: Some(true), out: p.to_string_lossy().into_owned(), version: g(&v.version), name });
    }
    let from = g(&d.delta_from_hash);
    let Some((target, _)) = mine.iter().find(|(_, v)| g(&v.books_hash) == from) else {
        let have = mine.iter().map(|(_, v)| g(&v.version)).collect::<Vec<_>>().join(", ");
        bail!("העדכון הזה מעדכן את \"{name}\" מגרסה {} לגרסה {}, ואצלכם מותקנת גרסה {have}. בקשו את קובץ העדכון שמתאים לגרסה שלכם, או את הספרייה השלמה.", g(&d.delta_from), g(&d.version));
    };
    let target = target.clone();
    let shown = target.to_string_lossy().to_string();
    let version = g(&d.version);
    // how far it came is told by the size of the new version as it is written, against the installed pack's
    // and the update's (the new one is about that size); the last part of the bar is the check of the result
    // and its taking the old one's place, which the size does not show
    let total = [&target, &src].iter().map(|p| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0)).sum::<u64>();
    let job = spawn(target.clone(), total, move |job| {
        let out = target.with_extension("okpack.new");
        let r = applying_shown(job, &out, total, || okpack::apply_delta(&target, &src, &out)).and_then(|_| {
            if !okpack::swap_or_defer(&target, &out)? {
                job.deferred.store(true, Ordering::Relaxed);
            }
            Ok(())
        });
        if r.is_err() {
            let _ = std::fs::remove_file(&out);
        } else {
            job.done.store(total, Ordering::Relaxed);
        }
        r
    })?;
    Ok(Updating { job: Some(job), already: None, out: shown, version, name })
}

/// Runs `work`, which writes the file `out`, while the job's `done` follows that file's size: up to 95% of
/// `total`, its expected size, so the user sees the update move and never a bar that is full before the end.
fn applying_shown<T>(job: &Job, out: &Path, total: u64, work: impl FnOnce() -> Result<T>) -> Result<T> {
    let over = AtomicBool::new(false);
    std::thread::scope(|s| {
        s.spawn(|| {
            while !over.load(Ordering::Relaxed) {
                if let Ok(m) = std::fs::metadata(out) {
                    job.done.store(m.len().min(total) / 20 * 19, Ordering::Relaxed);
                }
                std::thread::sleep(std::time::Duration::from_millis(300));
            }
        });
        let r = work();
        over.store(true, Ordering::Relaxed);
        r
    })
}

fn import(job: &Job, data_dir: &Path, src: &Path, out: &Path) -> Result<()> {
    std::fs::create_dir_all(out.parent().unwrap_or(Path::new(".")))?;
    // (not the name of a download's file, which may be waiting there to go on)
    let part = out.with_extension("okpack.copy");
    if let Some(d) = out.parent() {
        sweep(d, &part_of(out));
    }
    let r = (|| -> Result<()> {
        let mut from = std::fs::File::open(src)?;
        let mut f = std::fs::File::create(&part)?;
        let mut h = Sha256::new();
        let n = pump(job, &mut from, &mut f, &mut h).map_err(|e| if job.stop.load(Ordering::SeqCst) { e } else { anyhow!("העתקת הקובץ נכשלה (אולי אין מספיק מקום בדיסק): {e}") })?;
        if n != std::fs::metadata(src)?.len() {
            bail!("הקובץ השתנה בזמן ההעתקה. נסו שוב.");
        }
        f.sync_all()?;
        drop(f);
        okpack::version_info(&part).map_err(|_| anyhow!("העותק של החבילה פגום. נסו שוב."))?;
        // a ready search index that came inside the file (an exported pack) is taken out, and put to use
        let arch = crate::packindex::import_archive(data_dir, out);
        let _ = std::fs::create_dir_all(arch.parent().unwrap_or(Path::new(".")));
        let had = crate::packindex::take_out(&part, &arch).unwrap_or_else(|e| {
            eprintln!("pack import: the ready index could not be read: {e:#}");
            false
        });
        crate::packindex::cancel(out); // a build of the copy this one replaces
        if !okpack::swap_or_defer(out, &part)? {
            job.deferred.store(true, Ordering::Relaxed);
        }
        if had {
            // of an older version of the program, or broken: the program builds one itself instead
            if let Err(e) = crate::corpus::install_pack_index(data_dir, &arch) {
                eprintln!("pack import: the ready index was not used: {e:#}");
            }
        }
        Ok(())
    })();
    if r.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    r
}

/// A pack that is being exported: the job, the file it makes, and whether its search index goes with it.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PackExporting"))]
pub struct Exporting {
    pub job: u64,
    pub out: String,
    pub index: bool,
}

/// Exports the program's own copy of a pack to a file the user chose (`{path, dest}`), to carry it to
/// another computer without the internet; there it is imported as usual (`pack_import`). The copy is made
/// in the background beside the destination (`<dest>.part`), checked, and only then given its name.
/// Only a pack inside the program's packs folder is read.
pub fn export_start(data_dir: &Path, path: &str, dest: &str) -> Result<Exporting> {
    let src = PathBuf::from(path);
    let dest = PathBuf::from(Some(dest).filter(|s| !s.is_empty()).ok_or_else(|| anyhow!("לא נבחר מקום לשמירה"))?);
    if !is_ours(data_dir, &src) {
        bail!("אפשר לייצא רק מאגר שמותקן בתוכנה");
    }
    if same_file(&src, &dest) || is_ours(data_dir, &dest) {
        bail!("יש לבחור מקום מחוץ לתיקיית המאגרים של התוכנה");
    }
    // an update that waits for the next start (Windows held the pack open) is the newest version: that is what is exported
    let next = okpack::pending_of(&src);
    let src = if next.is_file() && okpack::version_info(&next).is_ok() { next } else { src };
    let info = okpack::version_info(&src).map_err(|_| anyhow!("המאגר פגום"))?;
    // a library that is never exported whole (meta `export` = "no"; no published library is, since Dec 30 2026; its books are, one by one)
    if info.export.as_deref() == Some("no") {
        bail!("את המאגר הזה אי אפשר לייצא");
    }
    let size = std::fs::metadata(&src)?.len();
    // the pack's ready search index goes with it, so the other computer can search it at once
    // (never one from before a lock was put on some of the pack's books: it holds their words)
    let ix = info.id.as_deref().and_then(|id| {
        let c = crate::corpus::get(data_dir).ok()?;
        c.pack_index_dir(id).filter(|_| !c.index_holds_guarded(&src.to_string_lossy(), id))
    });
    let ix_size: u64 = ix.as_ref().map(|d| dir_size(d)).unwrap_or(0);
    let d2 = dest.clone();
    let job = spawn(dest.clone(), size + ix_size / 2, move |job| export(job, &src, &d2, ix.as_deref()))?;
    Ok(Exporting { job, out: dest.to_string_lossy().into_owned(), index: ix_size > 0 })
}

fn dir_size(d: &Path) -> u64 {
    std::fs::read_dir(d)
        .map(|r| {
            r.flatten()
                .map(|e| match e.file_type() {
                    Ok(t) if t.is_dir() => dir_size(&e.path()),
                    _ => e.metadata().map(|m| m.len()).unwrap_or(0),
                })
                .sum()
        })
        .unwrap_or(0)
}

fn export(job: &Job, src: &Path, dest: &Path, ix: Option<&Path>) -> Result<()> {
    let part = PathBuf::from(format!("{}.part", dest.display()));
    let r = (|| -> Result<()> {
        let mut from = std::fs::File::open(src)?;
        let mut f = std::fs::File::create(&part).map_err(|e| anyhow!("אי אפשר לכתוב במקום שנבחר: {e}"))?;
        let mut h = Sha256::new();
        let n = pump(job, &mut from, &mut f, &mut h).map_err(|e| if job.stop.load(Ordering::SeqCst) { e } else { anyhow!("ההעתקה נכשלה (אולי אין מספיק מקום בדיסק): {e}") })?;
        if n != std::fs::metadata(src)?.len() {
            bail!("המאגר השתנה בזמן ההעתקה (אולי התעדכן). נסו שוב.");
        }
        f.sync_all()?;
        drop(f);
        if let Some(ix) = ix {
            let tmp = PathBuf::from(format!("{}.index.part", dest.display()));
            crate::packindex::embed(ix, &part, &tmp, &|n| {
                job.done.fetch_add(n, Ordering::Relaxed);
            })
            .map_err(|e| anyhow!("צירוף אינדקס החיפוש לקובץ נכשל (אולי אין מספיק מקום בדיסק): {e}"))?;
            let t = job.total.load(Ordering::Relaxed).max(job.done.load(Ordering::Relaxed));
            job.total.store(t, Ordering::Relaxed);
        }
        okpack::version_info(&part).map_err(|_| anyhow!("העותק פגום. נסו שוב."))?;
        let _ = std::fs::remove_file(dest);
        std::fs::rename(&part, dest)?;
        Ok(())
    })();
    if r.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    r
}

/// Deletes the program's own copy of a pack (`{path}`), with what an update may have left beside it.
/// Only a file inside the program's packs folder: the user's own files are never deleted.
pub fn remove(data_dir: &Path, path: &str) -> Result<bool> {
    let p = PathBuf::from(path);
    if !is_ours(data_dir, &p) {
        return Ok(false);
    }
    let id = okpack::version_info(&p).ok().and_then(|v| v.id);
    okpack::forget(&p);
    crate::packindex::cancel(&p);
    // its ready search index goes with it (one of a library that is removed takes room for nothing)
    if let (Some(id), Ok(c)) = (id, crate::corpus::get(data_dir)) {
        c.remove_pack_index(&id);
    }
    for x in [part_of(&p), note_of(&part_of(&p)), p.with_extension("okpack.copy"), p.with_extension("okpack.bak"), okpack::pending_of(&p), PathBuf::from(format!("{}.delta", p.display())), PathBuf::from(format!("{}.new", p.display()))] {
        let _ = std::fs::remove_file(x);
    }
    match std::fs::remove_file(&p) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(true),
        Err(e) => Err(e.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn an_update_applied_from_a_file_shows_how_far_it_came_by_the_size_written() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("new.okpack");
        let job = Job { done: 0.into(), total: 1000.into(), stop: false.into(), state: Mutex::new(("running".into(), None)), out: out.clone(), sha: String::new(), deferred: false.into(), waiting: false.into() };
        let mut seen = vec![];
        applying_shown(&job, &out, 1000, || {
            for n in [200usize, 600, 1400] {
                std::fs::write(&out, vec![0u8; n])?;
                std::thread::sleep(std::time::Duration::from_millis(1000));
                seen.push(job.done.load(Ordering::Relaxed));
            }
            Ok(())
        })
        .unwrap();
        // it moves with the file, and stops short of the end: the check of the result is still to come
        assert_eq!(seen, vec![190, 570, 950]);
    }

    #[test]
    fn the_libraries_list_is_asked_of_another_address_when_a_filter_refuses_it() {
        let of = mirrors("https://raw.githubusercontent.com/YC-6699/Eshkolot/library/otzaria/manifest.json");
        assert_eq!(of, vec!["https://eshkolot.vercel.app/api/library?f=otzaria/manifest.json", "https://api.github.com/repos/YC-6699/Eshkolot/contents/otzaria/manifest.json?ref=library"]);
        assert!(mirrors("https://example.com/library/index.json").is_empty());
        // the filter's own page in the file's place, and an address that does not answer at all
        let page = serve(b"<html>blocked</html>".to_vec(), None);
        let good = serve(br#"{"packs": [1]}"#.to_vec(), None);
        let v = get_json_of(&page, &["http://127.0.0.1:9/x".into(), good], None).unwrap();
        assert_eq!(v["packs"][0], 1);
        // none answers: the error is the first address's
        let page = serve(b"<html>blocked</html>".to_vec(), None);
        let e = get_json_of(&page, &["http://127.0.0.1:9/x".into(), "http://127.0.0.1:9/y".into()], None).unwrap_err().to_string();
        assert!(e.contains("אינה קובץ"), "{e}");
    }

    #[test]
    fn what_an_update_that_did_not_end_left_is_cleared_at_the_start() {
        let d = tempfile::tempdir().unwrap();
        let p = |n: &str| d.path().join(n);
        for n in ["a.okpack", "a.okpack.bak", "a.okpack.new", "a.okpack.delta", "b.okpack.bak", "a.okpack.part"] {
            std::fs::write(p(n), n).unwrap();
        }
        okpack::finish_pending(d.path());
        assert_eq!(std::fs::read_to_string(p("a.okpack")).unwrap(), "a.okpack");
        assert!(!p("a.okpack.bak").exists() && !p("a.okpack.new").exists() && !p("a.okpack.delta").exists());
        // the only copy there is takes its place back, and a download that goes on is left
        assert_eq!(std::fs::read_to_string(p("b.okpack")).unwrap(), "b.okpack.bak");
        assert!(p("a.okpack.part").exists());
    }

    #[test]
    fn renamed_repositories() {
        assert_eq!(moved("https://api.github.com/repos/YC-6699/Aholei-Kedem-Books/releases/assets/5").as_deref(), Some("https://api.github.com/repos/YC-6699/Eshkolot-Books/releases/assets/5"));
        assert_eq!(moved("https://github.com/yc-6699/aholei-kedem-software/releases/latest/download/x").as_deref(), Some("https://github.com/YC-6699/Eshkolot/releases/latest/download/x"));
        assert_eq!(moved("https://example.com/YC-6699/Other/x"), None);
    }

    /// a tiny web server that serves one file, for the tests
    fn serve(body: Vec<u8>, need_token: Option<&'static str>) -> String {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        std::thread::spawn(move || {
            for s in l.incoming().take(8) {
                let mut s = s.unwrap();
                let mut req = vec![0u8; 8192];
                let n = s.read(&mut req).unwrap_or(0);
                let req = String::from_utf8_lossy(&req[..n]).to_string();
                let ok = need_token.map(|t| req.contains(&format!("Bearer {t}"))).unwrap_or(true);
                if ok {
                    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                    let _ = s.write_all(&body);
                } else {
                    let _ = write!(s, "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                }
            }
        });
        format!("http://{addr}/f")
    }

    /// a download as the window asks for it
    fn dl(v: Value) -> Download {
        serde_json::from_value(v).unwrap()
    }

    fn wait(job: u64) -> JobStatus {
        let t0 = std::time::Instant::now();
        loop {
            let s = status(job).unwrap();
            if s.state != "running" {
                return s;
            }
            assert!(t0.elapsed() < Duration::from_secs(20));
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn downloads_checks_and_replaces() {
        let d = tempfile::tempdir().unwrap();
        let body = b"new pack bytes".to_vec();
        let sha: String = Sha256::digest(&body).iter().map(|b| format!("{b:02x}")).collect();
        let out = d.path().join("p.okpack");
        std::fs::write(&out, b"old").unwrap();
        // a wrong signature never touches the pack
        let url = serve(body.clone(), None);
        let j = start(dl(json!({ "url": url, "sha256": "00", "out": out.to_string_lossy(), "swap": true }))).unwrap();
        assert_eq!(wait(j.job).state, "error");
        assert_eq!(std::fs::read(&out).unwrap(), b"old");
        // the right one replaces it
        let url = serve(body.clone(), None);
        let j = start(dl(json!({ "url": url, "sha256": sha, "out": out.to_string_lossy(), "swap": true }))).unwrap();
        let s = wait(j.job);
        assert_eq!(s.state, "ok", "{:?}", s.error);
        assert_eq!(s.done, body.len() as u64);
        assert_eq!(std::fs::read(&out).unwrap(), body);
        assert!(!d.path().join("p.okpack.part").exists());
    }

    /// a server that answers by a rule on the whole request (headers included)
    fn serve_by(rule: impl Fn(&str) -> String + Send + 'static) -> String {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        std::thread::spawn(move || {
            for s in l.incoming().take(8) {
                let mut s = s.unwrap();
                let mut req = vec![0u8; 8192];
                let n = s.read(&mut req).unwrap_or(0);
                let _ = s.write_all(rule(&String::from_utf8_lossy(&req[..n]).to_lowercase()).as_bytes());
            }
        });
        format!("http://{addr}")
    }

    #[test]
    fn the_token_is_not_sent_on_to_the_storage_server() {
        // GitHub answers a release asset with a redirect to its storage, which refuses requests that carry the token
        let body = b"pack".to_vec();
        let sha: String = Sha256::digest(&body).iter().map(|b| format!("{b:02x}")).collect();
        let store =
            serve_by(|r| if r.contains("authorization") { "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into() } else { "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\npack".into() });
        let api = serve_by(move |r| {
            if r.contains("bearer secret") {
                format!("HTTP/1.1 302 Found\r\nLocation: {store}/blob\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            } else {
                "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into()
            }
        });
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("p.okpack");
        let j = start(dl(json!({ "url": format!("{api}/asset"), "sha256": sha, "out": out.to_string_lossy(), "token": "secret" }))).unwrap();
        let s = wait(j.job);
        assert_eq!(s.state, "ok", "{:?}", s.error);
        assert_eq!(std::fs::read(&out).unwrap(), body);
    }

    #[test]
    fn an_error_shows_no_address() {
        assert_eq!(no_address("error sending request for url (https://github.com/a/b/latest.json)"), "error sending request for url (השרת)");
        assert_eq!(no_address("certificate not valid for name \"raw.githubusercontent.com\""), "certificate not valid for name \"השרת\"");
        assert_eq!(no_address("השרת החזיר שגיאה 500"), "השרת החזיר שגיאה 500");
    }

    #[test]
    fn public_github_addresses_get_no_key() {
        assert!(public_github("https://raw.githubusercontent.com/YC-6699/Aholei-Kedem-Library/main/index.json"));
        assert!(public_github("https://github.com/YC-6699/Aholei-Kedem-Library/releases/download/otzaria-1/otzaria.okpack"));
        assert!(public_github("https://objects.githubusercontent.com/x?y"));
        assert!(!public_github("https://api.github.com/repos/YC-6699/Aholei-Kedem-Books/contents/index.json"));
        assert!(!public_github("http://127.0.0.1:8792/file"));
    }

    #[test]
    fn a_private_pack_needs_its_token() {
        let d = tempfile::tempdir().unwrap();
        let body = br#"{"version":"2"}"#.to_vec();
        let url = serve(body.clone(), Some("secret"));
        assert!(get_json(&url, None).unwrap_err().to_string().contains("הרשאה"));
        let url = serve(body, Some("secret"));
        assert_eq!(get_json(&url, Some("secret")).unwrap()["version"], "2");
        let _ = d;
    }

    /// A server of one file that breaks: the n-th answer sends only `cuts[n]` bytes of what was asked for, and then the
    /// connection is closed (`stall`: stays open, silent); after the last of them it sends all. What was asked is kept.
    fn serve_broken(body: Vec<u8>, cuts: Vec<usize>, ranges: bool, stall: bool) -> (String, Arc<Mutex<Vec<String>>>) {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        let asked = Arc::new(Mutex::new(vec![]));
        let a2 = asked.clone();
        std::thread::spawn(move || {
            let mut open = vec![];
            for (i, s) in l.incoming().enumerate() {
                let mut s = s.unwrap();
                let mut req = vec![0u8; 8192];
                let n = s.read(&mut req).unwrap_or(0);
                let req = String::from_utf8_lossy(&req[..n]).to_lowercase();
                let range = req.lines().find_map(|l| l.strip_prefix("range: bytes=")).unwrap_or("").to_string();
                let from: usize = range.trim_end_matches('-').parse().unwrap_or(0);
                a2.lock().push(range);
                let from = if ranges { from } else { 0 };
                let rest = &body[from..];
                let head = if from > 0 { format!("206 Partial Content\r\nContent-Range: bytes {from}-{}/{}", body.len() - 1, body.len()) } else { "200 OK".into() };
                let _ = write!(s, "HTTP/1.1 {head}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", rest.len());
                let _ = s.write_all(&rest[..cuts.get(i).copied().unwrap_or(rest.len()).min(rest.len())]);
                let _ = s.flush();
                if stall && i < cuts.len() {
                    open.push(s);
                }
            }
        });
        (format!("http://{addr}/f"), asked)
    }

    fn sha_of(b: &[u8]) -> String {
        Sha256::digest(b).iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn a_download_that_was_cut_off_goes_on_from_where_it_stopped() {
        let d = tempfile::tempdir().unwrap();
        let body: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        let out = d.path().join("p.okpack");
        // cut twice, once with nothing coming at all
        let (url, asked) = serve_broken(body.clone(), vec![70_000, 0, 50_000], true, false);
        let s = wait(start(dl(json!({ "url": url, "sha256": sha_of(&body), "size": body.len(), "out": out.to_string_lossy() }))).unwrap().job);
        assert_eq!((s.state.as_str(), s.done, s.total, s.waiting), ("ok", 200_000, 200_000, false), "{:?}", s.error);
        assert_eq!(std::fs::read(&out).unwrap(), body);
        assert_eq!(*asked.lock(), ["", "70000-", "70000-", "120000-"]);
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 1, "nothing is left beside the file");
        // a server that knows no ranges: what is here already is passed over
        let (url, _) = serve_broken(body.clone(), vec![70_000, 90_000], false, false);
        let s = wait(start(dl(json!({ "url": url, "sha256": sha_of(&body), "out": out.to_string_lossy(), "swap": true }))).unwrap().job);
        assert_eq!((s.state.as_str(), s.done), ("ok", 200_000), "{:?}", s.error);
        // a connection that died without a word
        let (url, asked) = serve_broken(body.clone(), vec![70_000], true, true);
        let s = wait(start(dl(json!({ "url": url, "sha256": sha_of(&body), "out": out.to_string_lossy(), "swap": true }))).unwrap().job);
        assert_eq!((s.state.as_str(), asked.lock().len()), ("ok", 2), "{:?}", s.error);
    }

    #[test]
    fn a_newer_version_takes_the_place_of_a_download_that_waits() {
        let d = tempfile::tempdir().unwrap();
        let (old, new) = (vec![1u8; 90_000], vec![2u8; 80_000]);
        let out = d.path().join("p.okpack");
        let ask = |url: &str, b: &[u8]| start(dl(json!({ "url": url, "sha256": sha_of(b), "out": out.to_string_lossy(), "swap": true }))).unwrap().job;
        let (u1, asked) = serve_broken(old.clone(), vec![40_000], true, true); // (it stands still in the middle)
        let (u2, _) = serve_broken(new.clone(), vec![], true, false);
        let a = ask(&u1, &old);
        while asked.lock().is_empty() {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(ask(&u1, &old), a, "the same file: the job there is");
        let b = ask(&u2, &new);
        assert_ne!(a, b);
        assert_eq!((wait(b).state.as_str(), wait(a).state.as_str()), ("ok", "stopped"));
        assert_eq!(std::fs::read(&out).unwrap(), new);
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_copy_that_was_cut_off_is_cleared_away_after_a_day() {
        let d = tempfile::tempdir().unwrap();
        let (was, now) = (d.path().join("a.okpack.copy"), d.path().join("b.okpack.copy"));
        for p in [&was, &now] {
            std::fs::write(p, "x").unwrap();
        }
        let f = std::fs::File::options().write(true).open(&was).unwrap();
        f.set_modified(std::time::SystemTime::now() - Duration::from_secs(2 * 86400)).unwrap();
        drop(f);
        sweep(d.path(), Path::new(""));
        assert_eq!((was.exists(), now.exists()), (false, true));
    }

    #[test]
    fn a_download_goes_on_also_after_the_program_was_closed() {
        let d = tempfile::tempdir().unwrap();
        let body: Vec<u8> = (0..100_000u32).map(|i| (i % 241) as u8).collect();
        let (a, b) = body.split_at(60_000);
        let (out, sha) = (d.path().join("p.okpack"), sha_of(&body));
        let part = part_of(&out);
        let get = |parts: Value| wait(start(dl(json!({ "parts": parts, "sha256": sha, "out": out.to_string_lossy(), "swap": true }))).unwrap().job);
        // what was here when it was closed: the first part and some of the second
        std::fs::write(&part, &body[..75_000]).unwrap();
        std::fs::write(note_of(&part), &sha).unwrap();
        let ((ua, aa), (ub, ab)) = (serve_broken(a.to_vec(), vec![], true, false), serve_broken(b.to_vec(), vec![], true, false));
        let s = get(json!([{ "url": ua, "size": a.len() }, { "url": ub, "size": b.len() }]));
        assert_eq!((s.state.as_str(), s.done), ("ok", 100_000), "{:?}", s.error);
        assert_eq!(std::fs::read(&out).unwrap(), body);
        assert_eq!((aa.lock().len(), ab.lock().clone()), (0, vec!["15000-".to_string()]));
        // the beginning of another version, or one that was spoilt, is not gone on with: the file is brought anew
        for (was, note) in [(&b"another version"[..], "00"), (&[7u8; 5000][..], &sha)] {
            std::fs::write(&part, was).unwrap();
            std::fs::write(note_of(&part), note).unwrap();
            let s = get(json!([{ "url": ua, "size": a.len() }, { "url": ub, "size": b.len() }]));
            assert_eq!(s.state, "ok", "{:?}", s.error);
            assert_eq!(std::fs::read(&out).unwrap(), body);
        }
        // a server that is not there at all is told of soon
        let s = get(json!([{ "url": "http://127.0.0.1:9/f", "size": 5 }]));
        assert_eq!(s.state, "error");
        assert!(s.error.unwrap().contains("אין חיבור"));
    }

    #[test]
    fn a_pack_in_parts_is_joined_and_checked_as_one_file() {
        let d = tempfile::tempdir().unwrap();
        let body = b"first part|second part".to_vec();
        let sha: String = Sha256::digest(&body).iter().map(|b| format!("{b:02x}")).collect();
        let (a, b) = body.split_at(11);
        let parts = json!([{ "url": serve(a.to_vec(), None), "size": a.len() }, { "url": serve(b.to_vec(), None), "size": b.len() }]);
        let out = d.path().join("p.okpack");
        let s = wait(start(dl(json!({ "parts": parts, "sha256": sha, "out": out.to_string_lossy() }))).unwrap().job);
        assert_eq!(s.state, "ok", "{:?}", s.error);
        assert_eq!(s.total, body.len() as u64);
        assert_eq!(std::fs::read(&out).unwrap(), body);
    }

    #[test]
    fn an_update_that_waited_takes_the_packs_place_at_the_next_start() {
        let d = tempfile::tempdir().unwrap();
        let packs = dir(d.path());
        std::fs::create_dir_all(&packs).unwrap();
        let target = packs.join("p.okpack");
        make_pack(&target, "p", "1");
        // a finished update that could not replace the pack (on Windows: the pack was held open)
        make_pack(&okpack::pending_of(&target), "p", "2");
        // and a broken one of another pack, which is only removed
        std::fs::write(packs.join("q.okpack.next"), b"not a pack").unwrap();
        let _ = crate::engine::Engine::open(d.path()).unwrap();
        assert_eq!(okpack::version_info(&target).unwrap().version.as_deref(), Some("2"));
        assert!(!okpack::pending_of(&target).exists());
        assert!(!packs.join("q.okpack.next").exists() && !packs.join("q.okpack").exists());
        // when nothing holds the pack, an update takes its place at once
        let new = packs.join("p.okpack.part");
        make_pack(&new, "p", "3");
        assert!(okpack::swap_or_defer(&target, &new).unwrap());
        assert_eq!(okpack::version_info(&target).unwrap().version.as_deref(), Some("3"));
    }

    fn make_pack(p: &Path, id: &str, version: &str) {
        let mut w = okpack::Writer::create(p, okpack::PackMeta { id: id.into(), name: "שם".into(), version: version.into(), ..Default::default() }).unwrap();
        w.add(okpack::BookIn { work: "w".into(), title: "ספר".into(), category: vec!["ק".into()], lines: vec!["<h1>ספר</h1>".into(), "שורה".into()], ..Default::default() }).unwrap();
        w.finish().unwrap();
    }

    #[test]
    fn a_received_pack_is_copied_into_the_program_and_the_original_is_left_alone() {
        let data = tempfile::tempdir().unwrap();
        let user = tempfile::tempdir().unwrap();
        let src = user.path().join("ספרייה פרטית.okpack");
        make_pack(&src, "my lib", "1");
        let before = std::fs::read(&src).unwrap();
        let r = import_start(data.path(), &src.to_string_lossy(), None).unwrap();
        let out = PathBuf::from(&r.out);
        assert_eq!(out, dir(data.path()).join("my_lib.okpack"));
        assert_eq!(r.id, "my lib");
        assert_eq!(wait(r.job.unwrap()).state, "ok");
        assert_eq!(std::fs::read(&out).unwrap(), before);
        assert_eq!(std::fs::read(&src).unwrap(), before);
        assert!(is_ours(data.path(), &out) && !is_ours(data.path(), &src));
        // importing the copy itself does nothing
        assert!(import_start(data.path(), &out.to_string_lossy(), None).unwrap().job.is_none());
        // a newer file of the same pack replaces the copy
        let src2 = user.path().join("חדש.okpack");
        make_pack(&src2, "my lib", "2");
        let r = import_start(data.path(), &src2.to_string_lossy(), Some(&out.to_string_lossy())).unwrap();
        assert_eq!(wait(r.job.unwrap()).state, "ok");
        assert_eq!(okpack::version_info(&out).unwrap().version.as_deref(), Some("2"));
        // a copy can only be put in the program's own folder
        assert!(import_start(data.path(), &src2.to_string_lossy(), Some(&user.path().join("x.okpack").to_string_lossy())).is_err());
        // a file that is not a pack is refused
        let bad = user.path().join("bad.okpack");
        std::fs::write(&bad, b"not a pack").unwrap();
        assert!(import_start(data.path(), &bad.to_string_lossy(), None).is_err());
        // exporting the program's copy to a place the user chose (to carry it without the internet)
        let dest = user.path().join("לדיסק און קי.okpack");
        let r = export_start(data.path(), &out.to_string_lossy(), &dest.to_string_lossy()).unwrap();
        assert_eq!(wait(r.job).state, "ok");
        assert_eq!(std::fs::read(&dest).unwrap(), std::fs::read(&out).unwrap());
        assert!(!PathBuf::from(format!("{}.part", dest.display())).exists());
        // only a pack of the program's own, and never into the program's own folder
        assert!(export_start(data.path(), &src2.to_string_lossy(), &user.path().join("y.okpack").to_string_lossy()).is_err());
        assert!(export_start(data.path(), &out.to_string_lossy(), &dir(data.path()).join("z.okpack").to_string_lossy()).is_err());
        // removing: the program's copy is deleted, the user's file never
        assert!(!remove(data.path(), &src.to_string_lossy()).unwrap());
        assert!(src.exists());
        assert!(remove(data.path(), &out.to_string_lossy()).unwrap());
        assert!(!out.exists());
    }

    /// a real secure connection, checked by the system's certificates (needs the internet: `cargo test -- --ignored`)
    #[test]
    #[ignore]
    fn a_secure_site_is_trusted_by_the_system_certificates() {
        let j = get_json("https://api.github.com/repos/YC-6699/Aholei-Kedem-Software/contents/app.json", None).unwrap();
        assert!(j["name"].is_string(), "{j}");
    }
}
