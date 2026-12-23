//! Direct folder and file access for the reader (the desktop app needs no browser permissions).

use anyhow::Result;
use serde::Serialize;
use std::io::{Read, Seek, SeekFrom};

fn ms(m: &std::fs::Metadata) -> i64 {
    m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "FsKind"))]
pub enum Kind {
    Directory,
    File,
}

/// One name in a folder; a file also has its size and when it was changed (ms).
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "FsListed"))]
pub struct Listed {
    pub name: String,
    pub kind: Kind,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub mtime: Option<i64>,
}

pub fn list(path: &str) -> Result<Vec<Listed>> {
    let mut out = vec![];
    for e in std::fs::read_dir(path)? {
        let Ok(e) = e else { continue };
        let name = e.file_name().to_string_lossy().to_string();
        let Ok(ft) = e.file_type() else { continue };
        let m = e.metadata().ok();
        if ft.is_dir() {
            out.push(Listed { name, kind: Kind::Directory, size: None, mtime: None });
        } else if ft.is_file() {
            out.push(Listed { name, kind: Kind::File, size: Some(m.as_ref().map(|m| m.len()).unwrap_or(0)), mtime: Some(m.as_ref().map(ms).unwrap_or(0)) });
        }
    }
    Ok(out)
}

/// Whether a path is there and, when it is, what it is.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "FsStat"))]
pub struct Stat {
    pub exists: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub kind: Option<Kind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub mtime: Option<i64>,
}

pub fn stat(path: &str) -> Stat {
    match std::fs::metadata(path) {
        Ok(m) => Stat { exists: true, kind: Some(if m.is_dir() { Kind::Directory } else { Kind::File }), size: Some(m.len()), mtime: Some(ms(&m)) },
        Err(_) => Stat { exists: false, kind: None, size: None, mtime: None },
    }
}

/// The largest single read the window may ask for.
pub const MAX_READ: u64 = 200 * 1024 * 1024;

pub fn read_range(path: &str, start: u64, end: Option<u64>) -> Result<Vec<u8>> {
    // a book's own file inside a pack (a PDF): `okpack-file:<book id>:<pack path>`
    if let Some(r) = crate::okpack::read_virtual(path, start, end) {
        return r;
    }
    let mut f = std::fs::File::open(path)?;
    let len = f.metadata()?.len();
    let end = end.unwrap_or(len).min(len);
    let start = start.min(end);
    // one request never takes more than this much memory (the reader reads big files in parts)
    if end - start > MAX_READ {
        anyhow::bail!("הקובץ גדול מדי לקריאה בבת אחת ({} מ\"ב)", (end - start) / (1024 * 1024));
    }
    f.seek(SeekFrom::Start(start))?;
    let mut buf = vec![0u8; (end - start) as usize];
    f.read_exact(&mut buf)?;
    Ok(buf)
}

/// A file whose contents are only in the cloud (OneDrive / Dropbox "online only"):
/// reading it starts a download and can block for a long time, so it is not read in the background.
pub fn is_cloud(m: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const OFFLINE: u32 = 0x1000;
        const RECALL_ON_OPEN: u32 = 0x40000;
        const RECALL_ON_DATA_ACCESS: u32 = 0x400000;
        m.file_attributes() & (OFFLINE | RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS) != 0
    }
    #[cfg(not(windows))]
    {
        let _ = m;
        false
    }
}

/// A file under a walked folder.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "FsWalked"))]
pub struct Walked {
    /// its path under the folder, with `/`: "sub/dir/name.ext"
    pub p: String,
    pub size: u64,
    pub mtime: i64,
    /// only in the cloud (not downloaded to this computer)
    pub cloud: bool,
}

/// All files under a folder in one call.
pub fn walk(path: &str) -> Result<Vec<Walked>> {
    let root = std::path::Path::new(path);
    let mut out = vec![];
    for e in walkdir::WalkDir::new(root).follow_links(false).into_iter().filter_entry(|e| e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.')).filter_map(|e| e.ok()) {
        if !e.file_type().is_file() {
            continue;
        }
        let Ok(rel) = e.path().strip_prefix(root) else { continue };
        let rel = rel.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/");
        let m = e.metadata().ok();
        out.push(Walked { p: rel, size: m.as_ref().map(|m| m.len()).unwrap_or(0), mtime: m.as_ref().map(ms).unwrap_or(0), cloud: m.as_ref().map(is_cloud).unwrap_or(false) });
    }
    Ok(out)
}

/// One file of a folder as [`walk`] lists it, or nothing when it is not there.
pub fn walked_file(dir: &str, name: &str) -> Option<Walked> {
    let m = std::fs::metadata(std::path::Path::new(dir).join(name)).ok()?;
    m.is_file().then(|| Walked { p: name.to_string(), size: m.len(), mtime: ms(&m), cloud: is_cloud(&m) })
}

/// The beginning of many files at once (for book titles). Files that are only in the cloud,
/// or that do not answer within the time limit, come back as null instead of stopping everything.
pub fn heads(paths: Vec<String>, n: usize) -> Vec<Option<String>> {
    use rayon::prelude::*;
    use std::sync::mpsc;
    let (tx, rx) = mpsc::channel::<(usize, Option<String>)>();
    let total = paths.len();
    let list = paths.clone();
    std::thread::spawn(move || {
        list.par_iter().enumerate().for_each_with(tx, |tx, (i, p)| {
            let r = (|| -> Option<String> {
                let m = std::fs::metadata(p).ok()?;
                if is_cloud(&m) {
                    return None;
                }
                let mut f = std::fs::File::open(p).ok()?;
                let mut buf = vec![0u8; n];
                let mut got = 0;
                while got < n {
                    match f.read(&mut buf[got..]) {
                        Ok(0) => break,
                        Ok(k) => got += k,
                        Err(_) => return None,
                    }
                }
                buf.truncate(got);
                Some(String::from_utf8_lossy(&buf).to_string())
            })();
            let _ = tx.send((i, r));
        });
    });
    let mut out: Vec<Option<String>> = vec![None; total];
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    let mut done = 0;
    while done < total {
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        match rx.recv_timeout(left) {
            Ok((i, r)) => {
                out[i] = r;
                done += 1;
            }
            Err(_) => break, // a file that hangs (e.g. a stuck cloud download) does not stop the scan
        }
    }
    out
}

/// What `sig` answers: the signature and how many books it is of.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "FsSig"))]
pub struct Sig {
    pub sig: String,
    pub n: usize,
}

/// A short signature of the books in a folder and all its subfolders (names, sizes and times), so the
/// window can tell in one call whether something came, went or changed (the inbox and watched folders).
pub fn sig(path: &str) -> Result<Sig> {
    let root = std::path::Path::new(path);
    if !root.is_dir() {
        anyhow::bail!("התיקייה לא נמצאה");
    }
    let hidden = |n: &str| n.starts_with('.') || n.starts_with("~$");
    let ext_ok = |n: &str| {
        let l = n.to_lowercase();
        ["txt", "docx", "doc", "odt", "pdf", "json", "xlsx"].iter().any(|x| l.ends_with(&format!(".{x}")))
    };
    let mut rows = vec![];
    for e in walkdir::WalkDir::new(root).follow_links(false).into_iter().filter_entry(|e| e.depth() == 0 || !hidden(&e.file_name().to_string_lossy())).filter_map(|e| e.ok()) {
        let name = e.file_name().to_string_lossy().to_string();
        if !e.file_type().is_file() || !ext_ok(&name) {
            continue;
        }
        let Ok(rel) = e.path().strip_prefix(root) else { continue };
        let m = e.metadata().ok();
        rows.push(format!("{}|{}|{}", rel.to_string_lossy(), m.as_ref().map(|m| m.len()).unwrap_or(0), m.as_ref().map(ms).unwrap_or(0)));
    }
    rows.sort();
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    for r in &rows {
        h.update(r.as_bytes());
        h.update(b"\n");
    }
    let d = h.finalize();
    Ok(Sig { sig: d.iter().take(12).map(|b| format!("{b:02x}")).collect::<String>(), n: rows.len() })
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_folders_signature_changes_when_a_book_comes_or_changes() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().to_string_lossy().to_string();
        std::fs::create_dir_all(t.path().join("sub")).unwrap();
        std::fs::write(t.path().join("sub").join("a.txt"), "x").unwrap();
        std::fs::write(t.path().join("~$a.docx"), "lock").unwrap();
        std::fs::write(t.path().join("pic.png"), "img").unwrap();
        let a = super::sig(&p).unwrap();
        assert_eq!(a.n, 1);
        assert_eq!(super::sig(&p).unwrap().sig, a.sig);
        std::fs::write(t.path().join("b.docx"), "y").unwrap();
        let b = super::sig(&p).unwrap();
        assert_eq!(b.n, 2);
        assert_ne!(b.sig, a.sig);
        std::fs::write(t.path().join("b.docx"), "yy").unwrap();
        assert_ne!(super::sig(&p).unwrap().sig, b.sig);
    }
}
