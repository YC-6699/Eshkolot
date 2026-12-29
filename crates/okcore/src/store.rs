//! The user's own data, kept by the program: the reader's settings, notes, highlights, bookmarks,
//! work desks, history, and the library's places — in `<data>/user.sqlite`, one row for every
//! top-level key of the reader's settings object (and `@name` for the desktop keys, such as `@extra`).
//!
//! The window keeps a copy in its own storage, to read at once while the page loads, and sends the
//! keys that changed here (`user_put`). At start (`user_all`) the newer of the two wins: the window's
//! copy, or — when the window's storage was lost — this one, which the window then puts back.
//! The values are the window's JSON text, kept as they came.
//!
//! A long text of the user's own — a passage pasted into the tool השוואת נוסחים — is NOT a part of the settings: the
//! window's storage holds a few million letters in all, and the settings are written whole at every change. Such a
//! text is kept here by a key (`user_text_put`, table `texts`), the settings hold only the key, and the window asks
//! for it when it is needed (`user_texts`). `user_all` never reads them.
use anyhow::Result;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::Path;
use std::sync::Mutex;

/// Every write goes through one lock: two windows may save at the same moment.
static LOCK: Mutex<()> = Mutex::new(());

fn open(data: &Path) -> Result<Connection> {
    std::fs::create_dir_all(data)?;
    let db = Connection::open(data.join("user.sqlite"))?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    db.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
         CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL, t INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS texts(k TEXT PRIMARY KEY, v TEXT NOT NULL, t INTEGER NOT NULL);",
    )?;
    Ok(db)
}

fn stamp(db: &Connection) -> i64 {
    db.query_row("SELECT v FROM meta WHERE k='t'", [], |r| r.get::<_, String>(0)).ok().and_then(|v| v.parse().ok()).unwrap_or(0)
}

/// Everything kept.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "UserAll"))]
pub struct All {
    /// when the window last changed it (its own clock, ms)
    pub t: i64,
    /// each key's value, as the JSON text the window gave (in the order they were first kept)
    #[cfg_attr(test, ts(type = "Record<string, string>"))]
    pub data: Map<String, Value>,
}

pub fn all(data: &Path) -> Result<All> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let db = open(data)?;
    let mut st = db.prepare("SELECT k, v FROM kv")?;
    let mut out = Map::new();
    for r in st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (k, v) = r?;
        out.insert(k, Value::String(v));
    }
    Ok(All { t: stamp(&db), data: out })
}

/// The keys that changed.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "UserPut"))]
pub struct Put {
    /// when the window changed them (its own clock, ms)
    #[cfg_attr(test, ts(optional = nullable))]
    pub t: Option<i64>,
    /// each key's new value, as JSON text
    #[cfg_attr(test, ts(optional = nullable, type = "Record<string, string>"))]
    pub set: Option<Map<String, Value>>,
    /// the keys to remove
    #[cfg_attr(test, ts(optional = nullable))]
    pub del: Option<Vec<String>>,
    /// the keys not in `set` are removed
    #[cfg_attr(test, ts(optional = nullable))]
    pub replace: Option<bool>,
}

/// What `put` answers: the time kept, and how many keys are kept now.
#[derive(Serialize, PartialEq, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "UserKept"))]
pub struct Kept {
    pub t: i64,
    pub n: i64,
}

/// Keeps the keys that changed.
pub fn put(data: &Path, a: &Put) -> Result<Kept> {
    let t = a.t.unwrap_or(0);
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut db = open(data)?;
    let tx = db.transaction()?;
    if a.replace.unwrap_or(false) {
        tx.execute("DELETE FROM kv", [])?;
    }
    if let Some(set) = &a.set {
        let mut st = tx.prepare("INSERT INTO kv(k, v, t) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET v = excluded.v, t = excluded.t")?;
        for (k, v) in set {
            // the window sends JSON text; any other value is kept as its JSON
            let text = match v {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            st.execute(params![k, text, t])?;
        }
    }
    if let Some(del) = &a.del {
        let mut st = tx.prepare("DELETE FROM kv WHERE k = ?1")?;
        for k in del {
            st.execute(params![k])?;
        }
    }
    if t > 0 {
        tx.execute("INSERT INTO meta(k, v) VALUES ('t', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v", params![t.to_string()])?;
    }
    tx.commit()?;
    let n: i64 = db.query_row("SELECT count(*) FROM kv", [], |r| r.get(0))?;
    Ok(Kept { t: stamp(&db), n })
}

/// A long text of the user's own, kept by its key.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct UserTextPut<'a> {
    k: &'a str,
    /// the text itself
    v: &'a str,
}

/// The longest text kept, in bytes: what is beyond it is refused, never cut silently.
const TEXT_MAX: usize = 4 << 20;

/// Keeps a text under its key (in place of the one it had) → how many bytes it is.
pub(crate) fn user_text_put(data: &Path, a: UserTextPut) -> Result<u64> {
    anyhow::ensure!(!a.k.is_empty() && a.k.len() <= 80, "מפתח הטקסט אינו תקין");
    anyhow::ensure!(a.v.len() <= TEXT_MAX, "הטקסט ארוך מדי");
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let db = open(data)?;
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
    db.execute("INSERT INTO texts(k, v, t) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET v = excluded.v, t = excluded.t", params![a.k, a.v, t])?;
    Ok(a.v.len() as u64)
}

/// The keys of some kept texts.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct UserTextKeys {
    ks: Vec<String>,
}

/// The texts kept under these keys (a key with none is left out).
pub(crate) fn user_texts(data: &Path, a: UserTextKeys) -> Result<std::collections::BTreeMap<String, String>> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let db = open(data)?;
    let mut st = db.prepare("SELECT v FROM texts WHERE k = ?1")?;
    let mut out = std::collections::BTreeMap::new();
    for k in a.ks {
        if let Ok(v) = st.query_row(params![k], |r| r.get::<_, String>(0)) {
            out.insert(k, v);
        }
    }
    Ok(out)
}

/// The setting that names texts by their keys (the comparisons of texts, `CmpSide.tk`).
const TEXT_HOLDER: &str = "cmpJobs";
/// How long a text that no setting names is still kept, in milliseconds: an undo, a backup put back and another
/// window of the program may name it again.
const TEXT_REST: i64 = 60 * 24 * 3600 * 1000;

/// A window no longer names the texts of these keys → how many there were. They are not deleted now: a text goes only
/// when the kept settings have not named it for sixty days (`t` below zero = since when it is not named).
pub(crate) fn user_text_del(data: &Path, a: UserTextKeys) -> Result<u64> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
    text_sweep(data, &a.ks, now)
}

fn text_sweep(data: &Path, ks: &[String], now: i64) -> Result<u64> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut db = open(data)?;
    let tx = db.transaction()?;
    let held: String = tx.query_row("SELECT v FROM kv WHERE k = ?1", params![TEXT_HOLDER], |r| r.get(0)).unwrap_or_default();
    let rows: Vec<(String, i64)> = tx.prepare("SELECT k, t FROM texts")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
    let mut n = 0;
    for (k, t) in rows {
        n += u64::from(ks.contains(&k));
        if held.contains(&format!("\"{k}\"")) {
            tx.execute("UPDATE texts SET t = abs(t) WHERE k = ?1 AND t < 0", params![k])?;
        } else if t >= 0 {
            tx.execute("UPDATE texts SET t = ?2 WHERE k = ?1", params![k, -now])?;
        } else if now + t > TEXT_REST {
            tx.execute("DELETE FROM texts WHERE k = ?1", params![k])?;
        }
    }
    tx.commit()?;
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn keeps_changes_and_replaces() {
        let d = std::env::temp_dir().join(format!("ok-store-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let all = |d: &Path| serde_json::to_value(all(d).unwrap()).unwrap();
        let put = |d: &Path, a: Value| put(d, &serde_json::from_value(a).unwrap()).unwrap();
        assert_eq!(all(&d), json!({ "t": 0, "data": {} }));
        put(&d, json!({ "t": 5, "set": { "fs": "22", "notes": "{\"a\":1}", "@extra": "[\"C:/x\"]" } }));
        put(&d, json!({ "t": 9, "set": { "fs": "24" }, "del": ["notes"] }));
        assert_eq!(all(&d), json!({ "t": 9, "data": { "fs": "24", "@extra": "[\"C:/x\"]" } }));
        let r = put(&d, json!({ "t": 12, "set": { "theme": "\"dark\"" }, "replace": true }));
        assert_eq!(r, Kept { t: 12, n: 1 });
        assert_eq!(all(&d), json!({ "t": 12, "data": { "theme": "\"dark\"" } }));
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn a_long_text_is_kept_apart_from_the_settings() {
        let d = std::env::temp_dir().join(format!("ok-store-texts-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let put_text = |k: &str, v: &str| user_text_put(&d, UserTextPut { k, v });
        let keys = |ks: &[&str]| UserTextKeys { ks: ks.iter().map(|k| k.to_string()).collect() };
        let long = "אמר רבי \"שלום\"\n".repeat(20000);
        assert_eq!(put_text("cmp:a", &long).unwrap(), long.len() as u64);
        put_text("cmp:b", "ב").unwrap();
        put_text("cmp:b", "בב").unwrap();
        let got = user_texts(&d, keys(&["cmp:a", "cmp:b", "cmp:none"])).unwrap();
        assert_eq!(got.len(), 2);
        assert_eq!(got["cmp:a"], long);
        assert_eq!(got["cmp:b"], "בב");
        // the settings never carry them, and replacing the settings leaves them
        assert_eq!(serde_json::to_value(all(&d).unwrap()).unwrap(), json!({ "t": 0, "data": {} }));
        put(&d, &serde_json::from_value(json!({ "t": 3, "set": { "fs": "22" }, "replace": true })).unwrap()).unwrap();
        assert_eq!(user_texts(&d, keys(&["cmp:b"])).unwrap().len(), 1);
        assert!(put_text("", "x").is_err());
        assert!(put_text("big", &"x".repeat(TEXT_MAX + 1)).is_err());
        // no longer named: still there for sixty days, and for good while the kept settings name it
        let has = |k: &str| !user_texts(&d, keys(&[k])).unwrap().is_empty();
        let now = 1_800_000_000_000;
        assert_eq!(text_sweep(&d, &["cmp:a".into(), "cmp:none".into()], now).unwrap(), 1);
        text_sweep(&d, &[], now + TEXT_REST - 1).unwrap();
        assert!(has("cmp:a") && has("cmp:b"));
        put(&d, &serde_json::from_value(json!({ "t": 4, "set": { "cmpJobs": "[{\"b\":{\"tk\":\"cmp:b\"}}]" } })).unwrap()).unwrap();
        text_sweep(&d, &[], now + TEXT_REST + 1).unwrap();
        assert!(!has("cmp:a") && has("cmp:b"));
        // named again and then not: its sixty days begin anew
        put(&d, &serde_json::from_value(json!({ "t": 5, "set": { "cmpJobs": "[]" } })).unwrap()).unwrap();
        text_sweep(&d, &[], now + TEXT_REST + 2).unwrap();
        text_sweep(&d, &[], now + 2 * TEXT_REST).unwrap();
        assert!(has("cmp:b"));
        text_sweep(&d, &[], now + 2 * TEXT_REST + 3).unwrap();
        assert!(!has("cmp:b"));
        let _ = std::fs::remove_dir_all(&d);
    }
}
