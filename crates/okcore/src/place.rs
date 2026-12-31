//! Where the libraries are kept. The packs and their search indexes are by far the most of what the program
//! holds (many GB); they are in its data folder, on the system's drive, and the user may keep them on another.
//!
//! Nothing else in the program knows of it: `<data>/packs` and `<data>/corpus-packs` then are links (on Windows
//! junctions, which need no administrator) to a folder of the program's own inside the folder he chose, so every
//! path stays as it was. The files are copied in the background while the program is used; at the next start,
//! before anything opens them, what changed meanwhile is copied too, the links take the folders' places, and only
//! then the files at the old place are deleted. `<data>/place.json` notes a move under way, so a program that was
//! closed in the middle of one goes on with it.
//!
//! What must never happen is that the libraries in use are deleted. So the two folders are exchanged together or not at
//! all (`switch`); while they are, what was there waits as `<part>.old`, and is put back whenever its place is empty
//! (`heal`); it is deleted only after both are in the new place, under a name of its own, `<part>.gone-N` (`clear`); and a
//! copy that a folder of the program already leads to is not taken away (`give_up`).

use crate::contract::Nothing;
use anyhow::{anyhow, bail, Result};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

const PARTS: [&str; 2] = ["packs", "corpus-packs"];
/// What may be left to copy at the start of the program, when its window waits for it; more is copied in the background again.
const AT_START: u64 = 400 << 20;

/// A move under way: from one place to another (each the folder that holds the two; `""` = the program's own data folder).
#[derive(Serialize, Deserialize, Clone, Debug)]
struct Note {
    from: String,
    to: String,
    /// all is copied: the next start puts the new place to use
    ready: bool,
}

#[derive(Default)]
struct Job {
    done: AtomicU64,
    total: AtomicU64,
    stop: AtomicBool,
    /// None while it runs
    end: Mutex<Option<Result<(), String>>>,
}
/// (the data folder, its move): one at a time
static JOB: Mutex<Option<(PathBuf, Arc<Job>)>> = Mutex::new(None);

fn note_file(data: &Path) -> PathBuf {
    data.join("place.json")
}
fn note(data: &Path) -> Option<Note> {
    serde_json::from_slice(&std::fs::read(note_file(data)).ok()?).ok()
}
fn write_note(data: &Path, n: &Note) -> Result<()> {
    let part = data.join("place.json.part");
    std::fs::write(&part, serde_json::to_vec(n)?)?;
    std::fs::rename(&part, note_file(data))?;
    Ok(())
}
fn root(data: &Path, place: &str) -> PathBuf {
    if place.is_empty() {
        data.to_path_buf()
    } else {
        PathBuf::from(place)
    }
}
/// Is anything there, even a link that leads nowhere now?
fn there(p: &Path) -> bool {
    std::fs::symlink_metadata(p).is_ok()
}
fn is_link(p: &Path) -> bool {
    std::fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_symlink())
}
/// Where the libraries are now (`""` = in the data folder).
fn now(data: &Path) -> String {
    PARTS.iter().find_map(|p| std::fs::read_link(data.join(p)).ok()?.parent().map(|d| d.to_string_lossy().trim_start_matches(r"\\?\").to_string())).unwrap_or_default()
}

#[cfg(windows)]
fn link(at: &Path, to: &Path) -> Result<()> {
    Ok(junction::create(to, at)?)
}
#[cfg(not(windows))]
fn link(at: &Path, to: &Path) -> Result<()> {
    Ok(std::os::unix::fs::symlink(to, at)?)
}
/// A link of ours whose drive is not connected.
fn away(data: &Path) -> bool {
    PARTS.iter().map(|p| data.join(p)).any(|p| is_link(&p) && !p.exists())
}
/// Takes the link away; what it leads to is not touched.
fn unlink(at: &Path) -> Result<()> {
    if cfg!(windows) {
        std::fs::remove_dir(at)?;
    } else {
        std::fs::remove_file(at)?;
    }
    Ok(())
}

/// The files of a folder, each by its place in it → (its size, when it changed).
fn files(dir: &Path) -> Result<Vec<(PathBuf, u64, SystemTime)>> {
    let mut out = Vec::new();
    let mut todo = vec![PathBuf::new()];
    while let Some(d) = todo.pop() {
        let at = dir.join(&d);
        if !at.exists() {
            continue;
        }
        for e in std::fs::read_dir(&at)? {
            let e = e?;
            // (a file the user himself put there as a link is brought too)
            let m = std::fs::metadata(e.path())?;
            let rel = d.join(e.file_name());
            if m.is_dir() {
                todo.push(rel);
            } else if m.is_file() {
                out.push((rel, m.len(), m.modified()?));
            }
        }
    }
    Ok(out)
}
fn same(at: &Path, size: u64, changed: SystemTime) -> bool {
    // (two seconds: what the times of a FAT drive are kept by)
    let near = |a: SystemTime| a.duration_since(changed).or_else(|_| changed.duration_since(a)).is_ok_and(|d| d <= Duration::from_secs(2));
    std::fs::metadata(at).is_ok_and(|m| m.is_file() && m.len() == size && m.modified().is_ok_and(near))
}
fn part_of(at: &Path) -> PathBuf {
    let mut n = at.file_name().unwrap_or_default().to_os_string();
    n.push(".moving");
    at.with_file_name(n)
}

fn copy_one(from: &Path, to: &Path, changed: SystemTime, job: &Job) -> Result<()> {
    if let Some(d) = to.parent() {
        std::fs::create_dir_all(d)?;
    }
    let part = part_of(to);
    let mut r = std::fs::File::open(from)?;
    let mut w = std::fs::File::create(&part)?;
    let mut buf = vec![0u8; 4 << 20];
    loop {
        if job.stop.load(Ordering::SeqCst) {
            bail!("stopped");
        }
        let n = r.read(&mut buf)?;
        if n == 0 {
            break;
        }
        w.write_all(&buf[..n])?;
        job.done.fetch_add(n as u64, Ordering::Relaxed);
    }
    w.set_modified(changed)?;
    w.sync_all()?;
    drop(w);
    std::fs::rename(&part, to)?;
    Ok(())
}

/// The place that a part is copied to. Back in the data folder, where its link still stands, it waits beside it.
fn target(data: &Path, n: &Note, part: &str) -> PathBuf {
    if n.to.is_empty() {
        data.join(format!("{part}.back"))
    } else {
        Path::new(&n.to).join(part)
    }
}

/// Is this part in the new place already?
fn moved(data: &Path, n: &Note, part: &str) -> bool {
    let at = data.join(part);
    if n.to.is_empty() {
        there(&at) && !is_link(&at)
    } else {
        is_link(&at) && same_dir(&at, &target(data, n, part))
    }
}

const AWAY: &str = "הכונן שהספריות שמורות בו אינו מחובר";
type Left = Vec<(PathBuf, PathBuf, u64, SystemTime)>;
/// What is still to be copied: (from, to, size, changed), and the files at the new place that the old one has no more.
fn left(data: &Path, n: &Note) -> Result<(Left, Vec<PathBuf>)> {
    let (mut todo, mut gone) = (Vec::new(), Vec::new());
    if away(data) {
        bail!("{AWAY}");
    }
    for p in PARTS.into_iter().filter(|p| !moved(data, n, p)) {
        let (a, b) = (data.join(p), target(data, n, p));
        let have = files(&a)?;
        gone.extend(files(&b)?.into_iter().filter(|f| !have.iter().any(|h| h.0 == f.0)).map(|f| b.join(f.0)));
        todo.extend(have.into_iter().map(|(r, s, t)| (a.join(&r), b.join(&r), s, t)).filter(|(_, to, s, t)| !same(to, *s, *t)));
    }
    Ok((todo, gone))
}
fn bring(data: &Path, n: &Note, job: &Job) -> Result<()> {
    let (todo, gone) = left(data, n)?;
    for g in gone {
        std::fs::remove_file(g)?;
    }
    for (a, b, _, t) in todo {
        match copy_one(&a, &b, t, job) {
            // (a file that went while the others were copied: an update took its place, the next round sees it)
            Err(_) if !a.exists() => {}
            r => r?,
        }
    }
    Ok(())
}
fn said(e: &anyhow::Error) -> String {
    let io = e.downcast_ref::<std::io::Error>();
    match io.and_then(|i| i.raw_os_error()) {
        Some(112) if cfg!(windows) => "אין די מקום פנוי בכונן שנבחר".into(),
        Some(223) if cfg!(windows) => "הכונן שנבחר אינו יכול להחזיק קבצים גדולים (מבנה FAT32)".into(),
        _ => format!("{e:#}"),
    }
}

/// Copies in the background; at its end the note says that the next start may put the new place to use.
fn run(data: &Path, n: Note) -> Arc<Job> {
    let job = Arc::new(Job::default());
    *JOB.lock() = Some((data.to_path_buf(), job.clone()));
    let (d, j) = (data.to_path_buf(), job.clone());
    std::thread::spawn(move || {
        crate::platform::background_thread();
        let work = || -> Result<()> {
            let (todo, _) = left(&d, &n)?;
            j.total.store(todo.iter().map(|t| t.2).sum(), Ordering::Relaxed);
            // (what an update changed while the first round went on is brought by the second)
            bring(&d, &n, &j)?;
            bring(&d, &n, &j)?;
            write_note(&d, &Note { ready: true, ..n.clone() })
        };
        let r = work();
        if r.is_err() && j.stop.load(Ordering::SeqCst) {
            let _ = give_up(&d, &n);
        }
        *j.end.lock() = Some(r.map_err(|e| said(&e)));
    });
    job
}
/// The copy that was begun is taken away; the place in use is not touched. When a part of the libraries is in the new
/// place already, nothing is deleted: the next start ends the move.
fn give_up(data: &Path, n: &Note) -> Result<()> {
    let here = PARTS.iter().filter(|p| !n.to.is_empty() && moved(data, n, p)).count();
    if here == PARTS.len() {
        return settle(data);
    }
    if here > 0 {
        bail!("חלק מהספריות כבר עבר למקום החדש. ההעברה תושלם בהפעלה הבאה של התוכנה.");
    }
    let _ = std::fs::remove_file(note_file(data));
    for p in PARTS {
        let _ = std::fs::remove_dir_all(target(data, n, p));
    }
    if !n.to.is_empty() {
        let _ = std::fs::remove_dir(&n.to);
    }
    Ok(())
}

/// Tried again for a while: Windows refuses to rename or delete what another program (an antivirus) holds open.
fn again(f: impl Fn() -> Result<()>) -> Result<()> {
    let until = std::time::Instant::now() + Duration::from_secs(10);
    loop {
        match f() {
            Err(e) if std::time::Instant::now() >= until => return Err(e),
            Err(_) => std::thread::sleep(Duration::from_millis(200)),
            ok => return ok,
        }
    }
}

fn old_of(data: &Path, part: &str) -> PathBuf {
    data.join(format!("{part}.old"))
}
/// An exchange that was cut off in its middle left a part with nothing in its place: what was there is put back.
fn heal(data: &Path) {
    for p in PARTS {
        let (at, old) = (data.join(p), old_of(data, p));
        if there(&old) {
            if !is_link(&at) {
                let _ = std::fs::remove_dir(&at); // (only an empty one: a link that was being made)
            }
            if !there(&at) {
                let _ = again(|| Ok(std::fs::rename(&old, &at)?));
            }
        }
    }
}
/// One part goes to the new place; what was there waits beside it. When it cannot, it is as it was.
fn exchange(data: &Path, n: &Note, part: &str) -> Result<()> {
    let (at, to, old) = (data.join(part), target(data, n, part), old_of(data, part));
    std::fs::create_dir_all(&to)?;
    if there(&old) {
        bail!("{} קיים", old.display());
    }
    if there(&at) {
        again(|| Ok(std::fs::rename(&at, &old)?))?;
    }
    let put = if n.to.is_empty() { again(|| Ok(std::fs::rename(&to, &at)?)) } else { link(&at, &to) };
    if put.is_err() {
        heal(data);
    }
    put
}
/// A part goes back to where it was.
fn back(data: &Path, n: &Note, part: &str) -> Result<()> {
    let at = data.join(part);
    if n.to.is_empty() {
        again(|| Ok(std::fs::rename(&at, target(data, n, part))?))?;
    } else {
        unlink(&at)?;
    }
    heal(data);
    Ok(())
}
/// The new place takes the old one's, the two parts together or neither.
fn switch(data: &Path, n: &Note) -> Result<()> {
    let mut went = vec![];
    for p in PARTS.into_iter().filter(|p| !moved(data, n, p)) {
        if let Err(e) = exchange(data, n, p) {
            for w in went {
                let _ = back(data, n, w);
            }
            return Err(e);
        }
        went.push(p);
    }
    settle(data)
}
/// All is in the new place, and in use there: only now what was at the old one is deleted.
fn settle(data: &Path) -> Result<()> {
    for p in PARTS {
        let old = old_of(data, p);
        if there(&old) {
            let to = gone_of(data, p).find(|g| !there(g)).ok_or_else(|| anyhow!("{} קיים", old.display()))?;
            again(|| Ok(std::fs::rename(&old, &to)?))?;
        }
    }
    let _ = std::fs::remove_file(note_file(data));
    clear(data);
    Ok(())
}
fn gone_of(data: &Path, part: &str) -> impl Iterator<Item = PathBuf> {
    let at = data.join(part);
    (1..10).map(move |i| at.with_extension(format!("gone-{i}")))
}
/// Deletes what a move that ended left at the old place; what cannot be deleted now is deleted at one of the next starts.
fn clear(data: &Path) {
    for g in PARTS.iter().flat_map(|p| gone_of(data, p)).filter(|g| there(g)) {
        let Ok(to) = std::fs::read_link(&g) else {
            let _ = std::fs::remove_dir_all(&g);
            continue;
        };
        let folder = to.parent().filter(|f| f.is_dir());
        if folder.is_none() {
            continue; // its drive is not connected now
        }
        let used = PARTS.iter().any(|p| same_dir(&data.join(p), &to));
        if !used && to.exists() && std::fs::remove_dir_all(&to).is_err() {
            continue;
        }
        let _ = unlink(&g);
        if let Some(f) = folder.filter(|f| f.file_name().is_some_and(|n| n.to_string_lossy().starts_with(FOLDER))) {
            let _ = std::fs::remove_dir(f); // (only when nothing else is in it)
        }
    }
}
fn same_dir(a: &Path, b: &Path) -> bool {
    matches!((std::fs::canonicalize(a), std::fs::canonicalize(b)), (Ok(x), Ok(y)) if x == y)
}

/// At the start of the program, before anything opens a library: a move whose files are all there is done, and one
/// that was cut off goes on in the background.
pub fn finish(data: &Path) {
    heal(data);
    clear(data);
    let Some(n) = note(data) else { return };
    if n.from == n.to {
        let _ = std::fs::remove_file(note_file(data));
        return;
    }
    let end = || -> Result<()> {
        if !n.ready || left(data, &n)?.0.iter().map(|x| x.2).sum::<u64>() > AT_START {
            bail!("not yet");
        }
        bring(data, &n, &Job::default())?;
        // (nothing is deleted at the old place before the new one was seen to hold all of it)
        if !left(data, &n)?.0.is_empty() {
            bail!("not all");
        }
        switch(data, &n)
    };
    if end().is_err() {
        let n = Note { ready: false, ..n };
        let _ = write_note(data, &n);
        run(data, n);
    }
}

/// How the libraries are kept, for the window.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PlaceStatus {
    /// the folder they are in
    dir: String,
    /// another folder than the program's own
    moved: bool,
    /// that folder is not there now: its drive is not connected
    missing: bool,
    /// bytes
    #[cfg_attr(test, ts(type = "number"))]
    size: u64,
    /// where they are being moved to
    to: Option<String>,
    /// all is copied: the next start of the program ends the move
    ready: bool,
    running: bool,
    #[cfg_attr(test, ts(type = "number"))]
    done: u64,
    #[cfg_attr(test, ts(type = "number"))]
    total: u64,
    error: Option<String>,
}

/// `place_status`
pub(crate) fn place_status(data: &Path, _: Nothing) -> Result<PlaceStatus> {
    let at = now(data);
    let (dir, missing) = (root(data, &at), away(data));
    let n = note(data);
    let job = JOB.lock().as_ref().filter(|j| j.0 == data).map(|j| j.1.clone());
    let end = job.as_ref().map(|j| j.end.lock().clone());
    Ok(PlaceStatus {
        missing,
        moved: !at.is_empty(),
        size: PARTS.iter().filter_map(|p| files(&data.join(p)).ok()).flatten().map(|f| f.1).sum(),
        dir: dir.to_string_lossy().into_owned(),
        to: n.as_ref().map(|n| root(data, &n.to).to_string_lossy().into_owned()),
        ready: n.is_some_and(|n| n.ready),
        running: matches!(end, Some(None)),
        done: job.as_ref().map_or(0, |j| j.done.load(Ordering::Relaxed)),
        total: job.as_ref().map_or(0, |j| j.total.load(Ordering::Relaxed)),
        error: end.flatten().and_then(|e| e.err()).filter(|e| e != "stopped"),
    })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct PlaceMove {
    /// the folder the user chose; none = back to the program's own
    #[serde(default)]
    dir: Option<String>,
}

/// `place_move`: begins to copy the libraries to a folder of the program's own inside the one chosen.
pub(crate) fn place_move(data: &Path, a: PlaceMove) -> Result<PlaceStatus> {
    if note(data).is_some() {
        bail!("העברה אחת כבר מתבצעת");
    }
    let from = now(data);
    if away(data) {
        bail!("{AWAY}");
    }
    let to = match a.dir.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        None => String::new(),
        Some(d) => new_folder(data, Path::new(d))?.to_string_lossy().into_owned(),
    };
    if from == to {
        bail!("הספריות כבר שמורות שם");
    }
    let n = Note { from, to, ready: false };
    let begin = || -> Result<()> {
        let (todo, _) = left(data, &n)?;
        let need: u64 = todo.iter().map(|t| t.2).sum();
        if let Some(free) = crate::platform::free_space(&root(data, &n.to)).filter(|f| *f < need + (200 << 20)) {
            let gb = |b: u64| format!("{:.1}", b as f64 / (1u64 << 30) as f64);
            bail!("אין די מקום פנוי בכונן שנבחר: דרושים {} ג\"ב, ופנויים {} ג\"ב", gb(need), gb(free));
        }
        write_note(data, &n)
    };
    if let Err(e) = begin() {
        let _ = give_up(data, &n);
        return Err(e);
    }
    let empty = PARTS.iter().all(|p| files(&data.join(p)).is_ok_and(|f| f.is_empty()));
    if empty {
        // no library yet: the place is changed at once, before the first is downloaded
        write_note(data, &Note { ready: true, ..n.clone() })?;
        if let Err(e) = switch(data, &n) {
            let _ = give_up(data, &n);
            return Err(e);
        }
    } else {
        run(data, n);
    }
    place_status(data, Nothing {})
}

/// The name of our folder in the place the user chose.
const FOLDER: &str = concat!(env!("OK_APP_NAME"), " - ספריות");
/// A folder that a cloud service sends on: gigabytes would be sent, and its files taken off the computer to save room.
fn in_cloud(p: &Path) -> bool {
    let names = ["onedrive", "dropbox", "google drive", "googledrive", "my drive", "האחסון שלי", "icloud"];
    p.components().any(|c| {
        let c = c.as_os_str().to_string_lossy().to_lowercase();
        names.iter().any(|n| c.starts_with(n))
    })
}
/// A new folder of ours inside the one chosen, tried: a link to it works, and it can be written.
fn new_folder(data: &Path, chosen: &Path) -> Result<PathBuf> {
    if !chosen.is_dir() {
        bail!("התיקייה שנבחרה לא נמצאה");
    }
    let real = std::fs::canonicalize(chosen)?;
    if in_cloud(chosen) || in_cloud(&real) {
        bail!("התיקייה שנבחרה מסונכרנת לענן (כמו OneDrive או Dropbox), והספריות היו נשלחות אליו. יש לבחור תיקייה אחרת.");
    }
    if PARTS.iter().any(|p| std::fs::canonicalize(data.join(p)).is_ok_and(|d| real.starts_with(d))) {
        bail!("יש לבחור תיקייה אחרת: זו התיקייה שהספריות שמורות בה עכשיו");
    }
    let to = std::iter::once(FOLDER.to_string()).chain((2..100).map(|i| format!("{FOLDER} {i}"))).map(|n| chosen.join(n)).find(|p| !p.exists()).ok_or_else(|| anyhow!("לא ניתן היה ליצור שם תיקייה"))?;
    std::fs::create_dir(&to).map_err(|e| anyhow!("אי אפשר לכתוב בתיקייה שנבחרה ({e})"))?;
    let at = data.join("place.try");
    let _ = unlink(&at);
    let works = link(&at, &to).and_then(|()| Ok(std::fs::write(at.join("try"), "1")?)).is_ok() && to.join("try").is_file();
    let _ = std::fs::remove_file(to.join("try"));
    let _ = unlink(&at);
    if !works {
        let _ = std::fs::remove_dir(&to);
        bail!("אי אפשר לשמור שם את הספריות. יש לבחור תיקייה בכונן של המחשב הזה, ולא בכונן רשת.");
    }
    Ok(to)
}

/// `place_stop`: the move is called off, and what was copied is deleted.
pub(crate) fn place_stop(data: &Path, _: Nothing) -> Result<()> {
    let job = JOB.lock().as_ref().filter(|j| j.0 == data).map(|j| j.1.clone());
    if let Some(j) = job.filter(|j| j.end.lock().is_none()) {
        j.stop.store(true, Ordering::SeqCst);
        let until = std::time::Instant::now() + Duration::from_secs(10);
        while j.end.lock().is_none() && std::time::Instant::now() < until {
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    if let Some(n) = note(data) {
        give_up(data, &n)?;
    }
    *JOB.lock() = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(d: &Path, rel: &str, text: &str) {
        let p = d.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }
    fn read(d: &Path, rel: &str) -> String {
        std::fs::read_to_string(d.join(rel)).unwrap()
    }
    fn wait(d: &Path) -> PlaceStatus {
        let t0 = std::time::Instant::now();
        loop {
            let s = place_status(d, Nothing {}).unwrap();
            if !s.running {
                return s;
            }
            assert!(t0.elapsed() < Duration::from_secs(20));
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    fn move_to(d: &Path, to: Option<&Path>) -> Result<PlaceStatus> {
        place_move(d, PlaceMove { dir: to.map(|t| t.to_string_lossy().into_owned()) })
    }

    // one test: a move is one at a time in the program (`JOB`)
    #[test]
    fn the_libraries_move_to_another_folder_and_back() {
        let (data, other) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (d, o) = (data.path(), other.path());
        put(d, "packs/a.okpack", "first");
        put(d, "packs/b.okpack", "second");
        put(d, "corpus-packs/a-1/x.idx", "index");
        put(o, "שלי.txt", "the user's own");

        // copied while the old place is in use, and nothing changes until the next start
        move_to(d, Some(o)).unwrap();
        let s = wait(d);
        assert!(s.ready && !s.moved && s.error.is_none(), "{:?}", s.error);
        assert!(move_to(d, Some(o)).is_err());
        // an update came after the copy, and a library was removed
        std::thread::sleep(Duration::from_millis(20));
        put(d, "packs/a.okpack", "first, updated");
        std::fs::remove_file(d.join("packs/b.okpack")).unwrap();
        finish(d);
        let s = place_status(d, Nothing {}).unwrap();
        assert!(s.moved && !s.missing && s.to.is_none());
        let ours = PathBuf::from(&s.dir);
        assert!(is_link(&d.join("packs")) && ours.starts_with(std::fs::canonicalize(o).unwrap()) || ours.starts_with(o));
        assert_eq!((read(d, "packs/a.okpack"), read(d, "corpus-packs/a-1/x.idx")), ("first, updated".into(), "index".into()));
        assert!(!d.join("packs/b.okpack").exists() && !d.join("packs.old").exists() && !d.join("corpus-packs.old").exists());
        // what is written from now on is written there
        put(d, "packs/c.okpack", "third");
        assert_eq!(read(&ours, "packs/c.okpack"), "third");
        assert!(crate::packget::is_ours(d, &d.join("packs/c.okpack")));

        // the drive is not connected: said, and nothing is made in its place
        std::fs::rename(&ours, o.join("away")).unwrap();
        let s = place_status(d, Nothing {}).unwrap();
        assert!(s.moved && s.missing);
        assert!(move_to(d, None).is_err());
        finish(d);
        std::fs::rename(o.join("away"), &ours).unwrap();
        assert_eq!(read(d, "packs/c.okpack"), "third");

        // called off: the copy goes, the place in use stays
        let third = tempfile::tempdir().unwrap();
        move_to(d, Some(third.path())).unwrap();
        place_stop(d, Nothing {}).unwrap();
        assert_eq!(std::fs::read_dir(third.path()).unwrap().count(), 0);
        assert_eq!(read(d, "packs/c.okpack"), "third");

        // the program was closed in the middle of the copy: it goes on by itself
        move_to(d, None).unwrap();
        wait(d);
        write_note(d, &Note { ready: false, ..note(d).unwrap() }).unwrap();
        finish(d);
        assert!(wait(d).ready);
        // and the computer was turned off in the middle of the exchange itself
        std::fs::rename(d.join("packs"), d.join("packs.old")).unwrap();
        finish(d);
        let s = place_status(d, Nothing {}).unwrap();
        assert!(!s.moved && !is_link(&d.join("packs")) && !is_link(&d.join("corpus-packs")));
        assert_eq!((read(d, "packs/c.okpack"), read(d, "corpus-packs/a-1/x.idx")), ("third".into(), "index".into()));
        assert!(!ours.exists(), "our folder there is gone, and only it");
        assert_eq!(read(o, "שלי.txt"), "the user's own");

        // one of the two folders cannot be exchanged: neither is, nothing is lost, and the move may be called off
        let half = tempfile::tempdir().unwrap();
        let h = half.path();
        put(h, "packs/a.okpack", "first");
        put(h, "corpus-packs/a-1/x.idx", "index");
        put(h, "corpus-packs.old/held", "x");
        let has = |d: &Path| (read(d, "packs/a.okpack"), read(d, "corpus-packs/a-1/x.idx")) == ("first".into(), "index".into());
        move_to(h, Some(o)).unwrap();
        wait(h);
        finish(h);
        assert!(wait(h).ready && has(h) && !is_link(&h.join("packs")) && !there(&h.join("packs.old")));
        // (and were one of them in the new place all the same, it is not deleted with the copy)
        let n = note(h).unwrap();
        exchange(h, &n, "packs").unwrap();
        assert!(place_stop(h, Nothing {}).is_err() && has(h) && h.join("packs.old/a.okpack").exists());
        std::fs::remove_dir_all(h.join("corpus-packs.old")).unwrap();
        finish(h);
        assert!(has(h) && note(h).is_none() && is_link(&h.join("packs")) && is_link(&h.join("corpus-packs")));
        assert_eq!(std::fs::read_dir(h).unwrap().count(), 2, "nothing is left of the old place");

        // the user himself had put one of the two elsewhere: each is brought from where it is
        let (mine, theirs) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let m = mine.path();
        put(theirs.path(), "books/a.okpack", "first");
        put(m, "corpus-packs/a-1/x.idx", "index");
        link(&m.join("packs"), &theirs.path().join("books")).unwrap();
        move_to(m, Some(o)).unwrap();
        assert!(wait(m).ready);
        finish(m);
        assert!(has(m) && is_link(&m.join("corpus-packs")) && !theirs.path().join("books").exists() && theirs.path().exists());

        // a folder that is sent to a cloud
        std::fs::create_dir(o.join("OneDrive - x")).unwrap();
        assert!(move_to(m, Some(&o.join("OneDrive - x"))).is_err() && note(m).is_none());

        // no library yet: the place is changed at once
        let fresh = tempfile::tempdir().unwrap();
        let s = move_to(fresh.path(), Some(o)).unwrap();
        assert!(s.moved && s.to.is_none());
        put(fresh.path(), "packs/n.okpack", "new");
        assert_eq!(read(Path::new(&s.dir), "packs/n.okpack"), "new");
        assert!(move_to(fresh.path(), Some(&Path::new(&s.dir).join("packs"))).is_err());
    }
}
