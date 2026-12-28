//! The tool ניהול זמן עבודה: the user's working hours — a clock that runs on a job, the records of every day, the
//! jobs (clients, the jobs of each, the items of a job: one tree), goals, and the sums the window draws. Kept in
//! `<data>/work.sqlite`; the window only draws (`reader/src/87-work.ts`).
//!
//! A *record* is a stretch of work on one job: `start` and `end` in ms (UTC; no `end` = the clock is running),
//! the breaks inside it (`brk`, ms; `paused` = the moment a break that is still on began), and `off`, the minutes
//! the user's clock was ahead of UTC when it began. A record belongs to the day it BEGAN on by that clock
//! (`start + off`), so a change of the clock (summer time) or work past midnight never moves or splits it.
//! The time worked is `end - start - brk`. A running clock is only its kept `start`: nothing counts in the
//! background, and it goes on rightly while the program is closed.
//!
//! Every command opens the database itself, and every write goes through one lock (two windows may write).
//! A deleted record or job stays thirty days (`gone`), so a deletion can be undone.
use crate::contract::{lenient, Nothing};
use crate::hcal;
use anyhow::{bail, Result};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::Mutex;

pub mod clock;
pub mod money;
pub mod month;
pub mod report;
pub mod tasks;

const KEEP_GONE_MS: i64 = 30 * 24 * 3600 * 1000;
const DAY_MS: i64 = 24 * 3600 * 1000;
/// The levels of the jobs' tree: a client, a job, an item.
const DEPTH: usize = 3;
/// the form of the database: 1 = the columns of Dec 28 2026 (a payment's way and receipt, a record's task, a
/// task's expected time, a seder's days off and reminder)
const SCHEMA: i64 = 3;
/// R.D. of January 1 1970.
const EPOCH_RD: i64 = 719_163;

static LOCK: Mutex<()> = Mutex::new(());
fn writing() -> std::sync::MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}
fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn open(data: &Path) -> Result<Connection> {
    std::fs::create_dir_all(data)?;
    let db = Connection::open(data.join("work.sqlite"))?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    db.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
         CREATE TABLE IF NOT EXISTS job(
           id INTEGER PRIMARY KEY, parent INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, details TEXT NOT NULL DEFAULT '',
           color TEXT NOT NULL DEFAULT '', rate REAL, fixed REAL, unit TEXT NOT NULL DEFAULT '', hidden INTEGER NOT NULL DEFAULT 0,
           ord INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL, mt INTEGER NOT NULL, gone INTEGER, kind INTEGER NOT NULL DEFAULT 0);
         CREATE TABLE IF NOT EXISTS kind(
           id INTEGER PRIMARY KEY, name TEXT NOT NULL, rate REAL, ord INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL, gone INTEGER);
         CREATE TABLE IF NOT EXISTS kind_rate(job INTEGER NOT NULL, kind INTEGER NOT NULL, rate REAL NOT NULL, PRIMARY KEY(job, kind));
         CREATE TABLE IF NOT EXISTS rate_from(job INTEGER NOT NULL, day TEXT NOT NULL, rate REAL NOT NULL, PRIMARY KEY(job, day));
         CREATE TABLE IF NOT EXISTS rec(
           id INTEGER PRIMARY KEY, job INTEGER NOT NULL, start INTEGER NOT NULL, end INTEGER, off INTEGER NOT NULL DEFAULT 0,
           brk INTEGER NOT NULL DEFAULT 0, paused INTEGER, note TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '',
           out REAL, t INTEGER NOT NULL, mt INTEGER NOT NULL, gone INTEGER, kind INTEGER NOT NULL DEFAULT 0);
         CREATE INDEX IF NOT EXISTS rec_start ON rec(start);
         CREATE TABLE IF NOT EXISTS goal(
           id INTEGER PRIMARY KEY, per TEXT NOT NULL, job INTEGER NOT NULL DEFAULT 0, mins INTEGER NOT NULL, t INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS pay(
           id INTEGER PRIMARY KEY, job INTEGER NOT NULL, day TEXT NOT NULL, amount REAL NOT NULL, note TEXT NOT NULL DEFAULT '', t INTEGER NOT NULL, gone INTEGER, out INTEGER NOT NULL DEFAULT 0);
         CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS tlist(id INTEGER PRIMARY KEY, name TEXT NOT NULL, ord INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL, gone INTEGER);
         CREATE TABLE IF NOT EXISTS task(
           id INTEGER PRIMARY KEY, list INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', star INTEGER NOT NULL DEFAULT 0,
           done INTEGER, myday TEXT NOT NULL DEFAULT '', due TEXT NOT NULL DEFAULT '', rep TEXT NOT NULL DEFAULT '', job INTEGER NOT NULL DEFAULT 0,
           steps TEXT NOT NULL DEFAULT '[]', ord INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL, mt INTEGER NOT NULL, gone INTEGER);
         CREATE TABLE IF NOT EXISTS seder(
           id INTEGER PRIMARY KEY, name TEXT NOT NULL, from_m INTEGER NOT NULL, to_m INTEGER NOT NULL, days INTEGER NOT NULL, job INTEGER NOT NULL DEFAULT 0,
           ord INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL, gone INTEGER);
         CREATE TABLE IF NOT EXISTS seder_done(seder INTEGER NOT NULL, day TEXT NOT NULL, PRIMARY KEY(seder, day));
         CREATE TABLE IF NOT EXISTS report(id INTEGER PRIMARY KEY, job INTEGER NOT NULL, from_d TEXT NOT NULL, to_d TEXT NOT NULL, t INTEGER NOT NULL, gone INTEGER);",
    )?;
    // what a later version added to a table an earlier one made (a database is never made anew: it is the user's)
    let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version < SCHEMA {
        for (table, col, decl) in [
            ("pay", "how", "TEXT NOT NULL DEFAULT ''"),
            ("pay", "receipt", "TEXT NOT NULL DEFAULT ''"),
            ("rec", "task", "INTEGER NOT NULL DEFAULT 0"),
            ("task", "est", "INTEGER NOT NULL DEFAULT 0"),
            ("seder", "skip", "INTEGER NOT NULL DEFAULT 0"),
            ("seder", "remind", "INTEGER NOT NULL DEFAULT 0"),
            ("job", "cur", "TEXT NOT NULL DEFAULT ''"),
            ("job", "round", "INTEGER NOT NULL DEFAULT 0"),
            ("job", "memo", "TEXT NOT NULL DEFAULT ''"),
            ("job", "vat", "REAL NOT NULL DEFAULT 0"),
        ] {
            let there: i64 = db.query_row(&format!("SELECT count(*) FROM pragma_table_info('{table}') WHERE name = ?1"), [col], |r| r.get(0))?;
            if there == 0 {
                // another window may have added it a moment ago
                if let Err(e) = db.execute(&format!("ALTER TABLE {table} ADD COLUMN {col} {decl}"), []) {
                    if !e.to_string().contains("duplicate column") {
                        return Err(e.into());
                    }
                }
            }
        }
        db.execute_batch(&format!("PRAGMA user_version = {SCHEMA}"))?;
    }
    Ok(db)
}

/* ---------------- the jobs ---------------- */

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkJob"))]
pub struct Job {
    /// its number (0 or absent in a new one)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    /// the job it is inside (0 = a client, the top level)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub parent: i64,
    pub name: String,
    #[serde(default)]
    pub details: String,
    /// its colour in the lists and the charts ("" = its parent's)
    #[serde(default)]
    pub color: String,
    /// the pay for an hour (none = its parent's)
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub rate: Option<f64>,
    /// a price agreed for the whole job, whatever the hours (then its records earn nothing by the hour)
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub fixed: Option<f64>,
    /// what its output is counted in ("עמודים", "סימנים"; "" = not counted)
    #[serde(default)]
    pub unit: String,
    /// not offered when a clock is started
    #[serde(default)]
    pub hidden: bool,
    /// its place among its siblings
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub ord: i64,
    /// made (ms)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub t: i64,
    /// the kind of work usually done on it (0 = none said here: its parent's), which the clock takes
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub kind: i64,
    /// the pay for an hour of a kind of work on this job, where it is not the job's own: [kind, pay]
    #[serde(default)]
    #[cfg_attr(test, ts(type = "[number, number][]"))]
    pub rates: Vec<(i64, f64)>,
    /// the pay for an hour as it changed: [day "2026-12-21", pay], the oldest first. A record that began on that
    /// day or after it earns that pay, one before it the pay of the change before, and before them all `rate` —
    /// so a pay raised today leaves the hours already worked as they were
    #[serde(default)]
    #[cfg_attr(test, ts(type = "[string, number][]"))]
    pub since: Vec<(String, f64)>,
    /// a client's: the money he pays in, as its sign ("$"; "" = the shekel), for his pay, account and report
    #[serde(default)]
    pub cur: String,
    /// a client's: every record's time is charged rounded to the nearest so many minutes (0 = as it was worked)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub round: i64,
    /// a standing note, shown beside the clock whenever work on the job (or inside it) begins
    #[serde(default)]
    pub memo: String,
    /// a client's who pays in shekels: his account counts what is due with VAT at this rate, percent (0 = without)
    #[serde(default)]
    pub vat: f64,
}
impl Job {
    /// its own pay for an hour on a day ("2026-12-21"): the last change up to that day, else its first pay
    fn rate_on(&self, day: &str) -> Option<f64> {
        self.since.iter().rev().find(|s| s.0.as_str() <= day).map(|s| s.1).or(self.rate)
    }
}

/// A job in the list: what is known of it from its records, itself and all inside it.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkJobRow"))]
pub struct JobRow {
    #[serde(flatten)]
    pub job: Job,
    /// deleted, and listed only because records are still its
    pub gone: bool,
    /// the time worked on it (ms), and its records
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
    #[cfg_attr(test, ts(type = "number"))]
    pub n: i64,
    /// the output counted
    pub out: f64,
    /// the start of its last record (0 = none)
    #[cfg_attr(test, ts(type = "number"))]
    pub last: i64,
}

const JOB_COLS: &str = "id, parent, name, details, color, rate, fixed, unit, hidden, ord, t, kind, cur, round, memo, vat";
fn job_row(r: &Row) -> rusqlite::Result<Job> {
    Ok(Job {
        id: r.get(0)?,
        parent: r.get(1)?,
        name: r.get(2)?,
        details: r.get(3)?,
        color: r.get(4)?,
        rate: r.get(5)?,
        fixed: r.get(6)?,
        unit: r.get(7)?,
        hidden: r.get::<_, i64>(8)? != 0,
        ord: r.get(9)?,
        t: r.get(10)?,
        kind: r.get(11)?,
        rates: Vec::new(),
        since: Vec::new(),
        cur: r.get(12)?,
        round: r.get(13)?,
        memo: r.get(14)?,
        vat: r.get(15)?,
    })
}

/// Every job, the deleted too (a record of a deleted job still names it), each with whether it is deleted.
fn jobs_all(db: &Connection) -> Result<Vec<(Job, bool)>> {
    let mut q = db.prepare(&format!("SELECT {JOB_COLS}, gone IS NOT NULL FROM job ORDER BY parent, ord, id"))?;
    let mut rows = q.query_map([], |r| Ok((job_row(r)?, r.get::<_, i64>(16)? != 0)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut q = db.prepare("SELECT job, kind, rate FROM kind_rate ORDER BY job, kind")?;
    let rates = q.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, f64>(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    for (job, kind, rate) in rates {
        if let Some((j, _)) = rows.iter_mut().find(|(j, _)| j.id == job) {
            j.rates.push((kind, rate));
        }
    }
    let mut q = db.prepare("SELECT job, day, rate FROM rate_from ORDER BY job, day")?;
    let since = q.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, f64>(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    for (job, day, rate) in since {
        if let Some((j, _)) = rows.iter_mut().find(|(j, _)| j.id == job) {
            j.since.push((day, rate));
        }
    }
    Ok(rows)
}

/// The jobs' tree as the sums need it.
struct Tree {
    by: HashMap<i64, Job>,
    /// the general pay for an hour of each kind of work that has one
    kinds: HashMap<i64, f64>,
}
impl Tree {
    fn of(db: &Connection) -> Result<Tree> {
        let mut q = db.prepare("SELECT id, rate FROM kind WHERE rate IS NOT NULL")?;
        let kinds = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        Ok(Tree { by: jobs_all(db)?.into_iter().map(|(j, _)| (j.id, j)).collect(), kinds })
    }
    /// The job and those it is inside, from itself up (never more than the tree's depth: a kept loop ends).
    fn chain(&self, id: i64) -> Vec<&Job> {
        let mut out = Vec::new();
        let mut at = id;
        while let Some(j) = self.by.get(&at) {
            out.push(j);
            if out.len() > DEPTH + 1 || j.parent == 0 {
                break;
            }
            at = j.parent;
        }
        out
    }
    /// The pay for an hour of a kind of work on the job. The nearest wins: from the job up, a job with an agreed
    /// price earns nothing by the hour; else the pay it sets for that kind of work; else its own pay. When no job
    /// of the chain says, the kind's general pay. A job's own pay is the one it had on the record's day.
    fn rate(&self, id: i64, kind: i64, day: &str) -> f64 {
        for j in self.chain(id) {
            if j.fixed.is_some() {
                return 0.0;
            }
            if let Some(r) = j.rates.iter().find(|r| r.0 == kind && kind != 0) {
                return r.1;
            }
            if let Some(r) = j.rate_on(day) {
                return r;
            }
        }
        self.kinds.get(&kind).copied().unwrap_or(0.0)
    }
    /// The money the job's client pays in ("" = the shekel).
    fn cur(&self, id: i64) -> &str {
        self.chain(id).last().map_or("", |j| j.cur.as_str())
    }
    /// The time charged for a record of the job: the time worked, rounded as its client is charged — to the
    /// nearest so many minutes, and never to nothing.
    fn bill(&self, id: i64, ms: i64) -> i64 {
        let step = self.chain(id).last().map_or(0, |j| j.round) * 60_000;
        if step <= 0 || ms <= 0 {
            return ms;
        }
        ((ms + step / 2) / step).max(1) * step
    }
    /// The pay for an hour as it would be with no agreed price anywhere: the same rule, the agreed prices passed over.
    fn rate_free(&self, id: i64, kind: i64, day: &str) -> f64 {
        for j in self.chain(id) {
            if let Some(r) = j.rates.iter().find(|r| r.0 == kind && kind != 0) {
                return r.1;
            }
            if let Some(r) = j.rate_on(day) {
                return r;
            }
        }
        self.kinds.get(&kind).copied().unwrap_or(0.0)
    }
    /// The kind of work the clock takes on the job: its own usual one, or of the nearest job above it.
    fn kind(&self, id: i64) -> i64 {
        self.chain(id).iter().map(|j| j.kind).find(|&k| k != 0).unwrap_or(0)
    }
    fn inside(&self, id: i64, of: i64) -> bool {
        self.chain(id).iter().any(|j| j.id == of)
    }
}

pub(crate) fn work_jobs(data: &Path, _: Nothing) -> Result<Vec<JobRow>> {
    let db = open(data)?;
    let all = jobs_all(&db)?;
    let tree = Tree { by: all.iter().map(|(j, _)| (j.id, j.clone())).collect(), kinds: HashMap::new() };
    let at = now();
    let mut own: HashMap<i64, (i64, i64, f64, i64)> = HashMap::new();
    let mut q = db.prepare("SELECT job, start, end, brk, paused, out FROM rec WHERE gone IS NULL")?;
    let mut rows = q.query([])?;
    while let Some(r) = rows.next()? {
        let (job, start, end, brk, paused): (i64, i64, Option<i64>, i64, Option<i64>) = (r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?);
        let out: Option<f64> = r.get(5)?;
        // counted for the job and for every job it is inside
        for j in tree.chain(job) {
            let e = own.entry(j.id).or_default();
            e.0 += worked(start, end, brk, paused, at);
            e.1 += 1;
            e.2 += out.unwrap_or(0.0);
            e.3 = e.3.max(start);
        }
    }
    Ok(all
        .into_iter()
        .filter_map(|(job, gone)| {
            let (ms, n, out, last) = own.get(&job.id).copied().unwrap_or_default();
            (!gone || n > 0).then_some(JobRow { job, gone, ms, n, out, last })
        })
        .collect())
}

/// A new job (no `id`), or one changed → its number.
pub(crate) fn work_job_put(data: &Path, mut j: Job) -> Result<i64> {
    let _g = writing();
    let db = open(data)?;
    j.name = j.name.trim().to_string();
    if j.name.is_empty() {
        bail!("לעבודה חסר שם");
    }
    if j.rate.is_some_and(|r| !r.is_finite() || r < 0.0) || j.fixed.is_some_and(|r| !r.is_finite() || r < 0.0) {
        bail!("התעריף אינו מספר תקין");
    }
    if j.since.iter().any(|s| hcal::parse_iso(&s.0).is_none() || !s.1.is_finite() || s.1 < 0.0) {
        bail!("שינוי התעריף אינו תקין: חסר תאריך או סכום");
    }
    if ![0, 5, 6, 10, 15, 30, 60].contains(&j.round) {
        bail!("עיגול הזמן אינו תקין");
    }
    if !j.vat.is_finite() || !(0.0..=100.0).contains(&j.vat) {
        bail!("שיעור המע\"מ אינו תקין");
    }
    j.cur = j.cur.trim().chars().take(4).collect();
    if j.cur == "₪" {
        j.cur.clear();
    }
    let tree = Tree::of(&db)?;
    if j.parent != 0 {
        if !tree.by.contains_key(&j.parent) {
            bail!("העבודה שמעליה לא נמצאה");
        }
        if j.id != 0 && tree.inside(j.parent, j.id) {
            bail!("עבודה אינה יכולה להיות בתוך עצמה");
        }
        // how deep it would be, with what is inside it
        let below = if j.id == 0 { 0 } else { tree.by.keys().map(|&k| tree.chain(k).iter().position(|x| x.id == j.id).unwrap_or(0)).max().unwrap_or(0) };
        if tree.chain(j.parent).len() + 1 + below > DEPTH {
            bail!("יש שלוש רמות בלבד: לקוח, עבודה ופריט");
        }
    }
    let at = now();
    let rates = |db: &Connection, id: i64| -> Result<()> {
        db.execute("DELETE FROM kind_rate WHERE job=?1", [id])?;
        for (kind, rate) in &j.rates {
            if *kind != 0 && rate.is_finite() && *rate >= 0.0 {
                db.execute("INSERT OR REPLACE INTO kind_rate(job, kind, rate) VALUES(?1,?2,?3)", params![id, kind, rate])?;
            }
        }
        db.execute("DELETE FROM rate_from WHERE job=?1", [id])?;
        for (day, rate) in &j.since {
            db.execute("INSERT OR REPLACE INTO rate_from(job, day, rate) VALUES(?1,?2,?3)", params![id, day, rate])?;
        }
        Ok(())
    };
    if j.id > 0 {
        let n = db.execute(
            "UPDATE job SET parent=?2, name=?3, details=?4, color=?5, rate=?6, fixed=?7, unit=?8, hidden=?9, ord=?10, mt=?11, kind=?12, cur=?13, round=?14, memo=?15, vat=?16 WHERE id=?1 AND gone IS NULL",
            params![j.id, j.parent, j.name, j.details, j.color, j.rate, j.fixed, j.unit.trim(), j.hidden as i64, j.ord, at, j.kind, j.cur, j.round, j.memo.trim(), j.vat],
        )?;
        if n == 0 {
            bail!("העבודה לא נמצאה");
        }
        rates(&db, j.id)?;
        return Ok(j.id);
    }
    let ord: i64 = if j.ord != 0 { j.ord } else { db.query_row("SELECT coalesce(max(ord), 0) + 1 FROM job WHERE parent=?1", [j.parent], |r| r.get(0))? };
    db.execute(
        "INSERT INTO job(parent, name, details, color, rate, fixed, unit, hidden, ord, t, mt, kind, cur, round, memo, vat) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?10,?11,?12,?13,?14,?15)",
        params![j.parent, j.name, j.details, j.color, j.rate, j.fixed, j.unit.trim(), j.hidden as i64, ord, if j.t > 0 { j.t } else { at }, j.kind, j.cur, j.round, j.memo.trim(), j.vat],
    )?;
    let id = db.last_insert_rowid();
    rates(&db, id)?;
    Ok(id)
}

/* ---------------- the kinds of work ---------------- */

/// A kind of work — הגהה, עריכה, עימוד — one short list for all the jobs: WHAT was done, where the jobs' tree
/// says for whom and on what. A record may have one; it can have a pay of its own, in general or on a job.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkKind"))]
pub struct Kind {
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    pub name: String,
    /// the general pay for an hour of it (none = the job's)
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub rate: Option<f64>,
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub ord: i64,
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub t: i64,
}
fn kinds_all(db: &Connection) -> Result<Vec<Kind>> {
    let mut q = db.prepare("SELECT id, name, rate, ord, t FROM kind WHERE gone IS NULL ORDER BY ord, id")?;
    let rows = q.query_map([], |r| Ok(Kind { id: r.get(0)?, name: r.get(1)?, rate: r.get(2)?, ord: r.get(3)?, t: r.get(4)? }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}
pub(crate) fn work_kinds(data: &Path, _: Nothing) -> Result<Vec<Kind>> {
    kinds_all(&open(data)?)
}
/// A new kind of work (no `id`), or one changed → its number.
pub(crate) fn work_kind_put(data: &Path, mut k: Kind) -> Result<i64> {
    let _g = writing();
    let db = open(data)?;
    k.name = k.name.trim().to_string();
    if k.name.is_empty() {
        bail!("לסוג העבודה חסר שם");
    }
    if k.rate.is_some_and(|r| !r.is_finite() || r < 0.0) {
        bail!("התעריף אינו מספר תקין");
    }
    let same: Option<i64> = db.query_row("SELECT id FROM kind WHERE name=?1 AND gone IS NULL AND id<>?2", params![k.name, k.id], |r| r.get(0)).optional()?;
    if same.is_some() {
        bail!("כבר יש סוג עבודה בשם הזה");
    }
    if k.id > 0 {
        db.execute("UPDATE kind SET name=?2, rate=?3 WHERE id=?1 AND gone IS NULL", params![k.id, k.name, k.rate])?;
        return Ok(k.id);
    }
    let ord: i64 = db.query_row("SELECT coalesce(max(ord), 0) + 1 FROM kind", [], |r| r.get(0))?;
    db.execute("INSERT INTO kind(name, rate, ord, t) VALUES(?1,?2,?3,?4)", params![k.name, k.rate, ord, if k.t > 0 { k.t } else { now() }])?;
    Ok(db.last_insert_rowid())
}
/// A deleted kind is no longer offered, and the records done in it are still its; it comes back with `back`.
pub(crate) fn work_kind_del(data: &Path, a: OfId) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let n = if a.back == Some(true) { db.execute("UPDATE kind SET gone=NULL WHERE id=?1", [a.id])? } else { db.execute("UPDATE kind SET gone=?2 WHERE id=?1 AND gone IS NULL", params![a.id, now()])? };
    Ok(n > 0)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkOfId"))]
pub(crate) struct OfId {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    /// true = bring a deleted one back; not sent = take it out
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    back: Option<bool>,
}

/// A job is deleted with all inside it (its records stay, and still name it), and comes back with them.
pub(crate) fn work_job_del(data: &Path, a: OfId) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let tree = Tree::of(&db)?;
    let ids: Vec<i64> = tree.by.keys().copied().filter(|&k| tree.inside(k, a.id)).collect();
    let at = now();
    db.execute("DELETE FROM job WHERE gone IS NOT NULL AND gone < ?1 AND id NOT IN (SELECT job FROM rec)", [at - KEEP_GONE_MS])?;
    let mut n = 0;
    if a.back == Some(true) {
        let when: Option<i64> = db.query_row("SELECT gone FROM job WHERE id=?1", [a.id], |r| r.get(0)).optional()?.flatten();
        if let Some(when) = when {
            for id in ids {
                n += db.execute("UPDATE job SET gone=NULL WHERE id=?1 AND gone=?2", params![id, when])?;
            }
        }
    } else {
        for id in ids {
            n += db.execute("UPDATE job SET gone=?2 WHERE id=?1 AND gone IS NULL", params![id, at])?;
        }
        // a clock never runs on a deleted job
        if let Some(r) = running(&db)? {
            if tree.inside(r.job, a.id) {
                stop(&db, &r, at)?;
            }
        }
    }
    Ok(n > 0)
}

/* ---------------- the records ---------------- */

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkRec"))]
pub struct Rec {
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    #[cfg_attr(test, ts(type = "number"))]
    pub job: i64,
    /// began, and ended (none = the clock is running), ms UTC
    #[cfg_attr(test, ts(type = "number"))]
    pub start: i64,
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number | null", optional))]
    pub end: Option<i64>,
    /// the minutes the user's clock was ahead of UTC when it began
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub off: i64,
    /// the breaks inside it (ms)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub brk: i64,
    /// a break that is still on began then
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number | null", optional))]
    pub paused: Option<i64>,
    /// what was done, in a line
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub details: String,
    /// the output, in the job's unit
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub out: Option<f64>,
    /// the kind of work (0 = not said)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub kind: i64,
    /// the task of the tasks' lists it was worked on, 0 = none
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub task: i64,
}

const REC_COLS: &str = "id, job, start, end, off, brk, paused, note, details, out, kind, task";
fn rec_row(r: &Row) -> rusqlite::Result<Rec> {
    Ok(Rec { id: r.get(0)?, job: r.get(1)?, start: r.get(2)?, end: r.get(3)?, off: r.get(4)?, brk: r.get(5)?, paused: r.get(6)?, note: r.get(7)?, details: r.get(8)?, out: r.get(9)?, kind: r.get(10)?, task: r.get(11)? })
}

/// The time worked in a record (ms): to its end, or — a running one — to now, or to the start of its break.
fn worked(start: i64, end: Option<i64>, brk: i64, paused: Option<i64>, at: i64) -> i64 {
    let to = end.unwrap_or_else(|| paused.unwrap_or(at));
    (to - start - brk).max(0)
}
impl Rec {
    fn worked(&self, at: i64) -> i64 {
        worked(self.start, self.end, self.brk, self.paused, at)
    }
}

fn running(db: &Connection) -> Result<Option<Rec>> {
    Ok(db.query_row(&format!("SELECT {REC_COLS} FROM rec WHERE end IS NULL AND gone IS NULL ORDER BY start DESC LIMIT 1"), [], rec_row).optional()?)
}
fn rec_of(db: &Connection, id: i64) -> Result<Rec> {
    Ok(db.query_row(&format!("SELECT {REC_COLS} FROM rec WHERE id=?1"), [id], rec_row)?)
}
/// The running record ends at `at` (never before it began); a break still on ends with it.
fn stop(db: &Connection, r: &Rec, at: i64) -> Result<()> {
    let end = at.max(r.start);
    let brk = r.brk + r.paused.map(|p| (end - p).max(0)).unwrap_or(0);
    db.execute("UPDATE rec SET end=?2, brk=?3, paused=NULL, mt=?4 WHERE id=?1", params![r.id, end, brk.min(end - r.start), now()])?;
    Ok(())
}
fn kv_get(db: &Connection, k: &str) -> Result<i64> {
    Ok(db.query_row("SELECT v FROM kv WHERE k=?1", [k], |r| r.get::<_, String>(0)).optional()?.and_then(|v| v.parse().ok()).unwrap_or(0))
}
fn kv_put(db: &Connection, k: &str, v: i64) -> Result<()> {
    db.execute("INSERT INTO kv(k, v) VALUES(?1, ?2) ON CONFLICT(k) DO UPDATE SET v=?2", params![k, v.to_string()])?;
    Ok(())
}

/// The clock as it is now.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkNow"))]
pub struct Now {
    /// the running record
    #[cfg_attr(test, ts(optional = nullable))]
    pub rec: Option<Rec>,
    /// the time worked in it so far (ms)
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
    /// the engine's clock (ms)
    #[cfg_attr(test, ts(type = "number"))]
    pub now: i64,
    /// the last moment the program said it was open with the clock running (0 = never): far behind `now`, the
    /// computer was off or the program closed, and the user is asked until when the work went on
    #[cfg_attr(test, ts(type = "number"))]
    pub beat: i64,
    /// the job of the last record, to go on with
    #[cfg_attr(test, ts(type = "number"))]
    pub last_job: i64,
    /// a stretch the user was away from the computer in while this clock ran, waiting for his answer
    #[cfg_attr(test, ts(optional = nullable))]
    pub gap: Option<clock::Gap>,
}
fn state(db: &Connection) -> Result<Now> {
    let at = now();
    let rec = running(db)?;
    let last_job: i64 = db.query_row("SELECT job FROM rec WHERE gone IS NULL ORDER BY start DESC LIMIT 1", [], |r| r.get(0)).optional()?.unwrap_or(0);
    let gap = clock::gap_of(db, rec.as_ref())?;
    Ok(Now { ms: rec.as_ref().map(|r| r.worked(at)).unwrap_or(0), rec, now: at, beat: kv_get(db, "beat")?, last_job, gap })
}
pub(crate) fn work_now(data: &Path, _: Nothing) -> Result<Now> {
    state(&open(data)?)
}

/// The program is open and the clock is running: noted, so a start after the computer was off knows until when.
pub(crate) fn work_beat(data: &Path, _: Nothing) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let on = running(&db)?.is_some_and(|r| r.paused.is_none());
    if on {
        kv_put(&db, "beat", now())?;
    }
    Ok(on)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkStart"))]
pub(crate) struct StartArgs {
    #[cfg_attr(test, ts(type = "number"))]
    job: i64,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    note: Option<String>,
    /// the moment (ms; not sent = now)
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    at: Option<i64>,
    /// the minutes the user's clock is ahead of UTC
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    off: Option<i64>,
    /// the kind of work (not sent = the job's usual one)
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    kind: Option<i64>,
    /// the task it is worked on (its time is then told beside the task)
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    task: Option<i64>,
}
/// The clock starts on a job. A clock that was running ends at that moment: this is how a job is switched.
pub(crate) fn work_start(data: &Path, a: StartArgs) -> Result<Now> {
    let _g = writing();
    let db = open(data)?;
    let there: Option<i64> = db.query_row("SELECT id FROM job WHERE id=?1 AND gone IS NULL", [a.job], |r| r.get(0)).optional()?;
    if there.is_none() {
        bail!("העבודה לא נמצאה");
    }
    let at = a.at.unwrap_or_else(now);
    if let Some(r) = running(&db)? {
        stop(&db, &r, at)?;
    }
    let t = now();
    let kind = match a.kind {
        Some(k) => k,
        None => Tree::of(&db)?.kind(a.job),
    };
    db.execute("INSERT INTO rec(job, start, off, note, t, mt, kind, task) VALUES(?1,?2,?3,?4,?5,?5,?6,?7)", params![a.job, at, a.off.unwrap_or(0), a.note.unwrap_or_default().trim(), t, kind, a.task.unwrap_or(0)])?;
    kv_put(&db, "beat", t)?;
    state(&db)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkStop"))]
pub(crate) struct StopArgs {
    /// the moment it ended (ms; not sent = now)
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    at: Option<i64>,
    /// written at the end: what was done, and the output
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    note: Option<String>,
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(optional = nullable))]
    out: Option<f64>,
}
/// The clock stops → the record that ended (none when no clock was running).
pub(crate) fn work_stop(data: &Path, a: StopArgs) -> Result<Option<Rec>> {
    let _g = writing();
    let db = open(data)?;
    let Some(r) = running(&db)? else { return Ok(None) };
    stop(&db, &r, a.at.unwrap_or_else(now))?;
    if let Some(n) = a.note {
        db.execute("UPDATE rec SET note=?2 WHERE id=?1", params![r.id, n.trim()])?;
    }
    if a.out.is_some() {
        db.execute("UPDATE rec SET out=?2 WHERE id=?1", params![r.id, a.out])?;
    }
    Ok(Some(rec_of(&db, r.id)?))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkPause"))]
pub(crate) struct PauseArgs {
    /// true = a break begins, false = it ends
    on: bool,
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    at: Option<i64>,
}
pub(crate) fn work_pause(data: &Path, a: PauseArgs) -> Result<Now> {
    let _g = writing();
    let db = open(data)?;
    if let Some(r) = running(&db)? {
        let at = a.at.unwrap_or_else(now).max(r.start);
        match (a.on, r.paused) {
            (true, None) => {
                db.execute("UPDATE rec SET paused=?2, mt=?3 WHERE id=?1", params![r.id, at, now()])?;
            }
            (false, Some(p)) => {
                db.execute("UPDATE rec SET paused=NULL, brk=brk+?2, mt=?3 WHERE id=?1", params![r.id, (at - p).max(0), now()])?;
                kv_put(&db, "beat", now())?;
            }
            _ => {}
        }
    }
    state(&db)
}

/// A record written by hand (no `id`), or one changed → its number.
pub(crate) fn work_rec_put(data: &Path, mut r: Rec) -> Result<i64> {
    let _g = writing();
    let db = open(data)?;
    let there: Option<i64> = db.query_row("SELECT id FROM job WHERE id=?1", [r.job], |x| x.get(0)).optional()?;
    if there.is_none() {
        bail!("יש לבחור עבודה");
    }
    match r.end {
        Some(end) => {
            if end <= r.start {
                bail!("שעת הסיום צריכה להיות אחרי שעת ההתחלה");
            }
            if end - r.start > 7 * DAY_MS {
                bail!("רשומה אחת אינה יכולה להיות ארוכה משבוע");
            }
            r.paused = None;
        }
        None => {
            if running(&db)?.is_some_and(|x| x.id != r.id) {
                bail!("כבר יש שעון פועל");
            }
        }
    }
    r.brk = r.brk.clamp(0, r.end.map(|e| e - r.start).unwrap_or(i64::MAX));
    if r.out.is_some_and(|o| !o.is_finite() || o < 0.0) {
        r.out = None;
    }
    let at = now();
    if r.id > 0 {
        let n = db.execute(
            "UPDATE rec SET job=?2, start=?3, end=?4, off=?5, brk=?6, paused=?7, note=?8, details=?9, out=?10, mt=?11, kind=?12, task=?13 WHERE id=?1 AND gone IS NULL",
            params![r.id, r.job, r.start, r.end, r.off, r.brk, r.paused, r.note.trim(), r.details.trim(), r.out, at, r.kind, r.task],
        )?;
        if n == 0 {
            bail!("הרשומה לא נמצאה");
        }
        return Ok(r.id);
    }
    db.execute(
        "INSERT INTO rec(job, start, end, off, brk, paused, note, details, out, t, mt, kind, task) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?10,?11,?12)",
        params![r.job, r.start, r.end, r.off, r.brk, r.paused, r.note.trim(), r.details.trim(), r.out, at, r.kind, r.task],
    )?;
    Ok(db.last_insert_rowid())
}

pub(crate) fn work_rec_del(data: &Path, a: OfId) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let at = now();
    db.execute("DELETE FROM rec WHERE gone IS NOT NULL AND gone < ?1", [at - KEEP_GONE_MS])?;
    let n = if a.back == Some(true) {
        // one that comes back while another clock runs comes back ended
        let other = running(&db)?.is_some();
        let n = db.execute("UPDATE rec SET gone=NULL WHERE id=?1 AND gone IS NOT NULL", [a.id])?;
        if n > 0 && other {
            db.execute("UPDATE rec SET end=coalesce(paused, gone, ?2), paused=NULL WHERE id=?1 AND end IS NULL", params![a.id, at])?;
        }
        n
    } else {
        db.execute("UPDATE rec SET gone=?2 WHERE id=?1 AND gone IS NULL", params![a.id, at])?
    };
    Ok(n > 0)
}

/* ---------------- the days ---------------- */

#[derive(Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkDaysArgs"))]
pub(crate) struct DaysArgs {
    /// the days asked for, "2026-12-01" … "2026-12-31", both inside (by the user's clock)
    from: String,
    to: String,
    /// only this job and what is inside it
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    job: Option<i64>,
    /// only records whose line, details or job have these words
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    q: Option<String>,
    /// only records of this kind of work
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    kind: Option<i64>,
    /// true = without the records themselves (the charts)
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    lean: Option<bool>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkRecRow"))]
pub struct RecRow {
    #[serde(flatten)]
    pub rec: Rec,
    /// the time worked (ms) and what it earned by the hour
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
    pub pay: f64,
    /// the time charged for it (ms): the time worked, rounded where its client is charged so
    #[cfg_attr(test, ts(type = "number"))]
    pub bill: i64,
    /// the money `pay` is in ("" = the shekel)
    pub cur: String,
    /// the minutes from the day's midnight to its start, by the user's clock
    #[cfg_attr(test, ts(type = "number"))]
    pub at: i64,
}
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkDay"))]
pub struct Day {
    /// "2026-12-24"
    pub day: String,
    /// "כ"ד כסלו תשפ"ז"
    pub heb: String,
    /// 0 = Sunday … 6 = Shabbat
    #[cfg_attr(test, ts(type = "number"))]
    pub dow: i64,
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
    /// what the day earned in shekels, and in each other money: [sign, sum]
    pub pay: f64,
    #[cfg_attr(test, ts(type = "[string, number][]"))]
    pub other: Vec<(String, f64)>,
    /// the day's time by job: [job, ms], the longest first
    #[cfg_attr(test, ts(type = "[number, number][]"))]
    pub by: Vec<(i64, i64)>,
    /// in the order of the day (empty when `lean`)
    pub recs: Vec<RecRow>,
}
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkJobSum"))]
pub struct JobSum {
    #[cfg_attr(test, ts(type = "number"))]
    pub job: i64,
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
    pub pay: f64,
    #[cfg_attr(test, ts(type = "[string, number][]"))]
    pub other: Vec<(String, f64)>,
    pub out: f64,
    #[cfg_attr(test, ts(type = "number"))]
    pub n: i64,
}
/// A sum of money goes to the shekels, or to its own money's place in the list beside them.
pub(super) fn add_money(pay: &mut f64, other: &mut Vec<(String, f64)>, cur: &str, x: f64) {
    if cur.is_empty() {
        *pay += x;
    } else if let Some(o) = other.iter_mut().find(|o| o.0 == cur) {
        o.1 += x;
    } else if x != 0.0 {
        other.push((cur.to_string(), x));
    }
}
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkDays"))]
pub struct Days {
    /// the days that have records, the newest first
    pub days: Vec<Day>,
    /// the sums by the job each record is its own (not rolled up into the jobs above)
    pub jobs: Vec<JobSum>,
    /// the same sums by the kind of work (`job` is the kind's number here; 0 = the records that say none)
    pub kinds: Vec<JobSum>,
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
    /// the time charged (ms: `ms` with each record rounded as its client is charged)
    #[cfg_attr(test, ts(type = "number"))]
    pub bill: i64,
    pub pay: f64,
    #[cfg_attr(test, ts(type = "[string, number][]"))]
    pub other: Vec<(String, f64)>,
    #[cfg_attr(test, ts(type = "number"))]
    pub n: i64,
}

/// The day a moment is on by the user's clock, as R.D., and the minutes from its midnight.
fn day_of(start: i64, off: i64) -> (i64, i64) {
    let local = start + off * 60_000;
    (EPOCH_RD + local.div_euclid(DAY_MS), local.rem_euclid(DAY_MS) / 60_000)
}
fn has_words(text: &str, words: &[String]) -> bool {
    let t = crate::mine::plain(text);
    words.iter().all(|w| t.contains(w.as_str()))
}

fn days(db: &Connection, a: &DaysArgs, at: i64) -> Result<Days> {
    let (Some(from), Some(to)) = (hcal::parse_iso(&a.from), hcal::parse_iso(&a.to)) else { bail!("תאריך לא תקין") };
    let tree = Tree::of(db)?;
    let words: Vec<String> = a.q.as_deref().map(|q| crate::mine::plain(q).split(' ').filter(|w| !w.is_empty()).map(String::from).collect()).unwrap_or_default();
    // a day of the user's clock is within fourteen hours of the same day of UTC
    let (lo, hi) = ((from - EPOCH_RD) * DAY_MS - 14 * 3_600_000, (to + 1 - EPOCH_RD) * DAY_MS + 14 * 3_600_000);
    let mut q = db.prepare(&format!("SELECT {REC_COLS} FROM rec WHERE gone IS NULL AND start >= ?1 AND start < ?2 ORDER BY start"))?;
    let recs = q.query_map([lo, hi], rec_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    let lean = a.lean == Some(true);
    let mut by_day: BTreeMap<i64, Day> = BTreeMap::new();
    let mut by_job: BTreeMap<i64, JobSum> = BTreeMap::new();
    let mut by_kind: BTreeMap<i64, JobSum> = BTreeMap::new();
    let mut all = Days { days: Vec::new(), jobs: Vec::new(), kinds: Vec::new(), ms: 0, bill: 0, pay: 0.0, other: Vec::new(), n: 0 };
    for rec in recs {
        let (rd, minute) = day_of(rec.start, rec.off);
        if rd < from || rd > to || a.job.is_some_and(|j| !tree.inside(rec.job, j)) || a.kind.is_some_and(|k| rec.kind != k) {
            continue;
        }
        if !words.is_empty() {
            let names: String = tree.chain(rec.job).iter().map(|j| j.name.as_str()).collect::<Vec<_>>().join(" ");
            if !has_words(&format!("{} {} {names}", rec.note, rec.details), &words) {
                continue;
            }
        }
        let ms = rec.worked(at);
        let (bill, cur) = (tree.bill(rec.job, ms), tree.cur(rec.job).to_string());
        let pay = bill as f64 / 3_600_000.0 * tree.rate(rec.job, rec.kind, &hcal::iso(rd));
        for s in [by_job.entry(rec.job).or_insert(JobSum { job: rec.job, ms: 0, pay: 0.0, other: Vec::new(), out: 0.0, n: 0 }), by_kind.entry(rec.kind).or_insert(JobSum { job: rec.kind, ms: 0, pay: 0.0, other: Vec::new(), out: 0.0, n: 0 })]
        {
            s.ms += ms;
            add_money(&mut s.pay, &mut s.other, &cur, pay);
            s.out += rec.out.unwrap_or(0.0);
            s.n += 1;
        }
        all.ms += ms;
        all.bill += bill;
        add_money(&mut all.pay, &mut all.other, &cur, pay);
        all.n += 1;
        let d = by_day.entry(rd).or_insert_with(|| Day { day: hcal::iso(rd), heb: hcal::hebrew_text(rd), dow: hcal::dow(rd), ms: 0, pay: 0.0, other: Vec::new(), by: Vec::new(), recs: Vec::new() });
        d.ms += ms;
        add_money(&mut d.pay, &mut d.other, &cur, pay);
        match d.by.iter_mut().find(|x| x.0 == rec.job) {
            Some(x) => x.1 += ms,
            None => d.by.push((rec.job, ms)),
        }
        if !lean {
            d.recs.push(RecRow { rec, ms, pay, bill, cur, at: minute });
        }
    }
    all.days = by_day.into_values().rev().collect();
    for d in &mut all.days {
        d.by.sort_by_key(|x| std::cmp::Reverse(x.1));
    }
    all.jobs = by_job.into_values().collect();
    all.jobs.sort_by_key(|j| std::cmp::Reverse(j.ms));
    all.kinds = by_kind.into_values().collect();
    all.kinds.sort_by_key(|j| std::cmp::Reverse(j.ms));
    Ok(all)
}
pub(crate) fn work_days(data: &Path, a: DaysArgs) -> Result<Days> {
    days(&open(data)?, &a, now())
}

/* ---------------- the goals ---------------- */

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkGoal"))]
pub struct Goal {
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    /// "day", "week", "month", or "total": the whole of a job (a book of 220 hours)
    pub per: String,
    /// the job it is about, with what is inside it (0 = all the work)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub job: i64,
    /// the minutes aimed at
    #[cfg_attr(test, ts(type = "number"))]
    pub mins: i64,
}
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkGoalsArgs"))]
pub(crate) struct GoalsArgs {
    /// today, the first day of this week and of this month, by the user's clock and choice ("2026-12-24")
    day: String,
    week: String,
    month: String,
}
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkGoalRow"))]
pub struct GoalRow {
    #[serde(flatten)]
    pub goal: Goal,
    /// worked in its period so far (ms)
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
    /// a goal of a whole job: the day its first record was on ("" = none yet), to say its pace
    pub since: String,
}
pub(crate) fn work_goals(data: &Path, a: GoalsArgs) -> Result<Vec<GoalRow>> {
    let db = open(data)?;
    let mut q = db.prepare("SELECT id, per, job, mins FROM goal ORDER BY CASE per WHEN 'day' THEN 0 WHEN 'week' THEN 1 WHEN 'month' THEN 2 ELSE 3 END, id")?;
    let goals = q.query_map([], |r| Ok(Goal { id: r.get(0)?, per: r.get(1)?, job: r.get(2)?, mins: r.get(3)? }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let at = now();
    let mut out = Vec::with_capacity(goals.len());
    for goal in goals {
        let from = match goal.per.as_str() {
            "day" => a.day.as_str(),
            "week" => a.week.as_str(),
            "month" => a.month.as_str(),
            _ => "1970-01-02",
        };
        let d = days(&db, &DaysArgs { from: from.into(), to: "2999-12-31".into(), job: (goal.job != 0).then_some(goal.job), q: None, kind: None, lean: Some(true) }, at)?;
        let since = if goal.per == "total" { d.days.last().map(|x| x.day.clone()).unwrap_or_default() } else { String::new() };
        out.push(GoalRow { goal, ms: d.ms, since });
    }
    Ok(out)
}
pub(crate) fn work_goal_put(data: &Path, g: Goal) -> Result<i64> {
    let _g = writing();
    let db = open(data)?;
    if !["day", "week", "month", "total"].contains(&g.per.as_str()) || g.mins <= 0 {
        bail!("ליעד חסר משך");
    }
    if g.id > 0 {
        db.execute("UPDATE goal SET per=?2, job=?3, mins=?4 WHERE id=?1", params![g.id, g.per, g.job, g.mins])?;
        return Ok(g.id);
    }
    db.execute("INSERT INTO goal(per, job, mins, t) VALUES(?1,?2,?3,?4)", params![g.per, g.job, g.mins, now()])?;
    Ok(db.last_insert_rowid())
}
pub(crate) fn work_goal_del(data: &Path, a: OfId) -> Result<bool> {
    let _g = writing();
    Ok(open(data)?.execute("DELETE FROM goal WHERE id=?1", [a.id])? > 0)
}

/* ---------------- the backups ---------------- */

/// Everything kept, for a backup; and for putting one back.
#[derive(Serialize, Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkAll"))]
pub struct All {
    #[serde(default)]
    pub jobs: Vec<Job>,
    #[serde(default)]
    pub recs: Vec<Rec>,
    #[serde(default)]
    pub goals: Vec<Goal>,
    #[serde(default)]
    pub kinds: Vec<Kind>,
    #[serde(default)]
    pub pays: Vec<money::Pay>,
    #[serde(default)]
    pub lists: Vec<tasks::List>,
    #[serde(default)]
    pub tasks: Vec<tasks::Task>,
    #[serde(default)]
    pub seders: Vec<tasks::Seder>,
    /// the days a seder was marked kept
    #[serde(default)]
    pub marks: Vec<tasks::Mark>,
    /// the reports issued to clients
    #[serde(default)]
    pub reports: Vec<report::Report>,
}
pub(crate) fn work_all(data: &Path, _: Nothing) -> Result<All> {
    let db = open(data)?;
    let jobs = jobs_all(&db)?;
    let used: std::collections::HashSet<i64> = db.prepare("SELECT DISTINCT job FROM rec WHERE gone IS NULL")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    let recs = db.prepare(&format!("SELECT {REC_COLS} FROM rec WHERE gone IS NULL ORDER BY start"))?.query_map([], rec_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    let goals = db.prepare("SELECT id, per, job, mins FROM goal ORDER BY id")?.query_map([], |r| Ok(Goal { id: r.get(0)?, per: r.get(1)?, job: r.get(2)?, mins: r.get(3)? }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(All {
        jobs: jobs.into_iter().filter(|(j, gone)| !gone || used.contains(&j.id)).map(|(j, _)| j).collect(),
        recs,
        goals,
        kinds: kinds_all(&db)?,
        pays: money::all(&db)?,
        lists: tasks::lists_all(&db)?,
        tasks: tasks::tasks_all(&db)?,
        seders: tasks::seders_all(&db)?,
        marks: tasks::marks_all(&db)?,
        reports: report::all(&db)?,
    })
}

/// A backup is put back: what it holds is ADDED to what is kept, nothing twice — a job is known by the moment it
/// was made and its name, a record by its job and the moment it began, a goal by its period, job and length.
/// → how many things were added.
pub(crate) fn work_import(data: &Path, a: All) -> Result<usize> {
    let _g = writing();
    let mut db = open(data)?;
    let tx = db.transaction()?;
    let mut added = 0;
    let at = now();
    // the backup's numbers of the kinds of work → the numbers here (a kind is known by its name)
    let mut kinds: HashMap<i64, i64> = HashMap::from([(0, 0)]);
    for k in &a.kinds {
        let here: Option<i64> = tx.query_row("SELECT id FROM kind WHERE name=?1 AND gone IS NULL", [&k.name], |r| r.get(0)).optional()?;
        let id = match here {
            Some(id) => id,
            None => {
                tx.execute("INSERT INTO kind(name, rate, ord, t) VALUES(?1,?2,?3,?4)", params![k.name, k.rate, k.ord, k.t])?;
                added += 1;
                tx.last_insert_rowid()
            }
        };
        kinds.insert(k.id, id);
    }
    let kind_of = |k: i64| kinds.get(&k).copied().unwrap_or(0);
    // the backup's job numbers → the numbers here (parents come before what is inside them, whatever the order kept)
    let mut ids: HashMap<i64, i64> = HashMap::new();
    let mut left: Vec<&Job> = a.jobs.iter().collect();
    for _ in 0..=DEPTH {
        let mut next = Vec::new();
        for j in left {
            let parent = if j.parent == 0 { Some(0) } else { ids.get(&j.parent).copied() };
            let Some(parent) = parent else {
                next.push(j);
                continue;
            };
            let here: Option<i64> = tx.query_row("SELECT id FROM job WHERE t=?1 AND name=?2", params![j.t, j.name], |r| r.get(0)).optional()?;
            let id = match here {
                Some(id) => id,
                None => {
                    tx.execute(
                        "INSERT INTO job(parent, name, details, color, rate, fixed, unit, hidden, ord, t, mt, kind, cur, round, memo, vat) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)",
                        params![parent, j.name, j.details, j.color, j.rate, j.fixed, j.unit, j.hidden as i64, j.ord, j.t, at, kind_of(j.kind), j.cur, j.round, j.memo, j.vat],
                    )?;
                    added += 1;
                    let id = tx.last_insert_rowid();
                    for (day, rate) in &j.since {
                        tx.execute("INSERT OR REPLACE INTO rate_from(job, day, rate) VALUES(?1,?2,?3)", params![id, day, rate])?;
                    }
                    for (k, rate) in &j.rates {
                        if kind_of(*k) != 0 {
                            tx.execute("INSERT OR REPLACE INTO kind_rate(job, kind, rate) VALUES(?1,?2,?3)", params![id, kind_of(*k), rate])?;
                        }
                    }
                    id
                }
            };
            ids.insert(j.id, id);
        }
        left = next;
    }
    for r in &a.recs {
        let Some(&job) = ids.get(&r.job) else { continue };
        // a clock that was running when the backup was made does not start running again: it is not a record yet
        let Some(end) = r.end else { continue };
        let there: i64 = tx.query_row("SELECT count(*) FROM rec WHERE job=?1 AND start=?2", params![job, r.start], |x| x.get(0))?;
        if there == 0 {
            tx.execute("INSERT INTO rec(job, start, end, off, brk, note, details, out, t, mt, kind) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?9,?10)", params![job, r.start, end, r.off, r.brk, r.note, r.details, r.out, at, kind_of(r.kind)])?;
            added += 1;
        }
    }
    for g in &a.goals {
        let job = if g.job == 0 {
            0
        } else if let Some(&j) = ids.get(&g.job) {
            j
        } else {
            continue;
        };
        let there: i64 = tx.query_row("SELECT count(*) FROM goal WHERE per=?1 AND job=?2 AND mins=?3", params![g.per, job, g.mins], |x| x.get(0))?;
        if there == 0 {
            tx.execute("INSERT INTO goal(per, job, mins, t) VALUES(?1,?2,?3,?4)", params![g.per, job, g.mins, at])?;
            added += 1;
        }
    }
    added += money::import(&tx, &a.pays, &ids, at)?;
    let (n, tasks) = tasks::import(&tx, &a, &ids, at)?;
    added += n;
    // a record worked on a task is tied to it here too
    for r in a.recs.iter().filter(|r| r.task != 0) {
        if let (Some(&job), Some(&task)) = (ids.get(&r.job), tasks.get(&r.task)) {
            tx.execute("UPDATE rec SET task=?3 WHERE job=?1 AND start=?2 AND task=0", params![job, r.start, task])?;
        }
    }
    added += report::import(&tx, &a.reports, &ids, at)?;
    tx.commit()?;
    Ok(added)
}

/* ---------------- an Excel file of the records ---------------- */

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkExport"))]
pub(crate) struct ExportArgs {
    /// the file to write
    path: String,
    from: String,
    to: String,
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    job: Option<i64>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    q: Option<String>,
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    kind: Option<i64>,
    /// the VAT to add under the sum, in percent: only where the whole sum is shekels
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(optional = nullable))]
    vat: Option<f64>,
}
fn clock(minutes: i64) -> String {
    format!("{}:{:02}", minutes.rem_euclid(1440) / 60, minutes.rem_euclid(60))
}
/// The records of the days asked for as an Excel file, a row a record, with the sums at its end → how many rows.
pub(crate) fn work_export(data: &Path, a: ExportArgs) -> Result<usize> {
    use rust_xlsxwriter::{Format, Workbook};
    let db = open(data)?;
    let tree = Tree::of(&db)?;
    let d = days(&db, &DaysArgs { from: a.from, to: a.to, job: a.job, q: a.q, kind: a.kind, lean: None }, now())?;
    let kinds: HashMap<i64, String> = db.prepare("SELECT id, name FROM kind")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
    let mut book = Workbook::new();
    let sheet = book.add_worksheet();
    sheet.set_right_to_left(true);
    sheet.set_name("שעות עבודה")?;
    let head = Format::new().set_bold();
    let hours = Format::new().set_num_format("[h]:mm");
    let money = Format::new().set_num_format("#,##0.00");
    let titles = ["תאריך", "תאריך עברי", "לקוח", "עבודה", "פריט", "תיאור", "התחלה", "סיום", "הפסקות", "זמן עבודה", "תפוקה", "שכר", "סוג עבודה", "מטבע", "זמן לחיוב"];
    for (c, t) in titles.iter().enumerate() {
        sheet.write_string_with_format(0, c as u16, *t, &head)?;
    }
    for (c, w) in [12.0, 16.0, 18.0, 22.0, 18.0, 36.0, 8.0, 8.0, 9.0, 10.0, 8.0, 10.0, 14.0, 7.0, 10.0].iter().enumerate() {
        sheet.set_column_width(c as u16, *w)?;
    }
    let mut row = 1u32;
    for day in d.days.iter().rev() {
        for r in &day.recs {
            let mut names: Vec<&str> = tree.chain(r.rec.job).iter().map(|j| j.name.as_str()).collect();
            names.reverse();
            sheet.write_string(row, 0, &day.day)?;
            sheet.write_string(row, 1, &day.heb)?;
            for (c, n) in names.iter().take(DEPTH).enumerate() {
                sheet.write_string(row, 2 + c as u16, *n)?;
            }
            sheet.write_string(row, 5, &r.rec.note)?;
            sheet.write_string(row, 6, clock(r.at))?;
            if let Some(end) = r.rec.end {
                sheet.write_string(row, 7, clock(r.at + (end - r.rec.start) / 60_000))?;
            }
            sheet.write_number_with_format(row, 8, r.rec.brk as f64 / DAY_MS as f64, &hours)?;
            sheet.write_number_with_format(row, 9, r.ms as f64 / DAY_MS as f64, &hours)?;
            if let Some(o) = r.rec.out {
                sheet.write_number(row, 10, o)?;
            }
            sheet.write_number_with_format(row, 11, r.pay, &money)?;
            if let Some(k) = kinds.get(&r.rec.kind) {
                sheet.write_string(row, 12, k)?;
            }
            sheet.write_string(row, 13, if r.cur.is_empty() { "₪" } else { &r.cur })?;
            if r.bill != r.ms {
                sheet.write_number_with_format(row, 14, r.bill as f64 / DAY_MS as f64, &hours)?;
            }
            row += 1;
        }
    }
    sheet.write_string_with_format(row, 5, "סך הכול", &head)?;
    sheet.write_number_with_format(row, 9, d.ms as f64 / DAY_MS as f64, &hours)?;
    // one sum only where all of it is one money
    match (d.pay != 0.0, d.other.as_slice()) {
        (_, []) => sheet.write_number_with_format(row, 11, d.pay, &money).map(|_| ())?,
        (false, [one]) => sheet.write_number_with_format(row, 11, one.1, &money).map(|_| ())?,
        _ => {}
    }
    if d.bill != d.ms {
        sheet.write_number_with_format(row, 14, d.bill as f64 / DAY_MS as f64, &hours)?;
    }
    let records = row as usize - 1;
    if let Some(vat) = a.vat.filter(|v| *v > 0.0 && *v <= 100.0 && d.other.is_empty() && d.pay > 0.0) {
        let sum = (d.pay * vat).round() / 100.0;
        sheet.write_string_with_format(row + 1, 5, format!("מע\"מ {vat}%"), &head)?;
        sheet.write_number_with_format(row + 1, 11, sum, &money)?;
        sheet.write_string_with_format(row + 2, 5, "סך הכול כולל מע\"מ", &head)?;
        sheet.write_number_with_format(row + 2, 11, d.pay + sum, &money)?;
    }
    let out = Path::new(&a.path);
    let part = out.with_extension("xlsx.part");
    book.save(&part)?;
    crate::mine::put_file(&part, out)?;
    Ok(records)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::{args, run};
    use serde_json::json;

    const H: i64 = 3_600_000;
    /// 2026-12-24 00:00 UTC
    const D24: i64 = 1_798_070_400_000;

    fn job(d: &Path, v: serde_json::Value) -> i64 {
        run(work_job_put, d, &v).unwrap().as_i64().unwrap()
    }
    fn rec(d: &Path, job: i64, start: i64, end: i64) -> i64 {
        run(work_rec_put, d, &json!({ "job": job, "start": start, "end": end, "off": 120 })).unwrap().as_i64().unwrap()
    }
    fn month(d: &Path, more: serde_json::Value) -> Days {
        let mut a = json!({ "from": "2026-12-01", "to": "2026-12-31" });
        a.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        work_days(d, args(a)).unwrap()
    }

    #[test]
    fn a_kind_of_work_has_its_pay_and_its_sums() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let proof = run(work_kind_put, d, &json!({ "name": "הגהה", "rate": 70 })).unwrap().as_i64().unwrap();
        let edit = run(work_kind_put, d, &json!({ "name": "עריכה" })).unwrap().as_i64().unwrap();
        assert!(run(work_kind_put, d, &json!({ "name": " הגהה " })).is_err());
        let free = job(d, json!({ "name": "בלי תעריף" }));
        let client = job(d, json!({ "name": "מכון", "rate": 80, "kind": proof, "rates": [[edit, 95]] }));
        let book = job(d, json!({ "name": "ספר", "parent": client }));
        {
            let db = open(d).unwrap();
            let tree = Tree::of(&db).unwrap();
            // the kind's general pay only where no job says; a job's pay for a kind before the job's own
            assert_eq!((tree.rate(free, proof, "2026-12-01"), tree.rate(free, edit, "2026-12-01"), tree.rate(free, 0, "2026-12-01")), (70.0, 0.0, 0.0));
            assert_eq!((tree.rate(book, proof, "2026-12-01"), tree.rate(book, edit, "2026-12-01"), tree.rate(book, 0, "2026-12-01")), (80.0, 95.0, 80.0));
            assert_eq!((tree.kind(book), tree.kind(free)), (proof, 0));
        }
        // the clock takes the job's usual kind, or the one said
        assert_eq!(work_start(d, args(json!({ "job": book, "at": D24 + 8 * H }))).unwrap().rec.unwrap().kind, proof);
        assert_eq!(work_start(d, args(json!({ "job": book, "at": D24 + 9 * H, "kind": edit }))).unwrap().rec.unwrap().kind, edit);
        work_stop(d, args(json!({ "at": D24 + 11 * H }))).unwrap();
        let m = month(d, json!({}));
        assert_eq!(m.pay, 80.0 + 2.0 * 95.0);
        assert_eq!(m.kinds.iter().map(|k| (k.job, k.ms / H)).collect::<Vec<_>>(), vec![(edit, 2), (proof, 1)]);
        assert_eq!(month(d, json!({ "kind": proof })).n, 1);
        // all of it goes through a backup
        let all = serde_json::to_value(work_all(d, args(json!({}))).unwrap()).unwrap();
        let t2 = tempfile::tempdir().unwrap();
        run(work_import, t2.path(), &all).unwrap();
        assert_eq!(month(t2.path(), json!({})).pay, 80.0 + 2.0 * 95.0);
        assert_eq!(work_kinds(t2.path(), args(json!({}))).unwrap().len(), 2);
        // a deleted kind is not offered, and its records are still its
        assert_eq!(run(work_kind_del, d, &json!({ "id": edit })).unwrap(), json!(true));
        assert_eq!(work_kinds(d, args(json!({}))).unwrap().len(), 1);
        assert_eq!(month(d, json!({ "kind": edit })).n, 1);
    }

    #[test]
    fn the_icons_clock_toggles_and_a_gap_waits_for_an_answer() {
        use clock::Light;
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        // nothing to go on with yet: a click does nothing
        assert_eq!(clock::toggle(d, 120).unwrap().light, Light::Off);
        let client = job(d, json!({ "name": "מכון" }));
        let book = job(d, json!({ "name": "ספר", "parent": client }));
        rec(d, book, D24, D24 + H);
        let c = clock::clock(d).unwrap();
        assert_eq!((c.light, c.job, c.name.as_str()), (Light::Off, book, "מכון · ספר"));
        assert_eq!(clock::recent(d, 5).unwrap(), vec![(book, "מכון · ספר".to_string())]);
        // a click starts on the last job, the next is a break, the next ends it
        assert_eq!(clock::toggle(d, 120).unwrap().light, Light::On);
        assert_eq!(clock::toggle(d, 120).unwrap().light, Light::Paused);
        // no gap is noted in a break
        assert!(!clock::gap_note(d, now() - 1000, now()).unwrap());
        assert_eq!(clock::toggle(d, 120).unwrap().light, Light::On);
        // a gap waits; a second one joins it
        let start = clock::clock(d).unwrap().start;
        work_rec_put(d, args(json!({ "id": work_now(d, args(json!({}))).unwrap().rec.unwrap().id, "job": book, "start": start - 2 * H, "off": 120 }))).unwrap();
        let start = start - 2 * H;
        assert!(clock::gap_note(d, start + 30 * 60_000, start + 50 * 60_000).unwrap());
        assert!(clock::gap_note(d, start + 60 * 60_000, start + 70 * 60_000).unwrap());
        assert_eq!(clock::clock(d).unwrap().gap, Some((start + 30 * 60_000, start + 70 * 60_000)));
        // "I did not work then": the stretch is a break, from the moment said, and the clock goes on
        let n = clock::work_gap_done(d, args(json!({ "how": "break", "from": start + 40 * 60_000 }))).unwrap();
        assert_eq!((n.gap, n.rec.as_ref().unwrap().brk / 60_000, n.rec.as_ref().unwrap().end), (None, 30, None));
        // "and stop the clock": the record ends where the gap began
        assert!(clock::gap_note(d, start + 90 * 60_000, start + 100 * 60_000).unwrap());
        assert!(clock::work_gap_done(d, args(json!({ "how": "stop" }))).unwrap().rec.is_none());
        let m = month(d, json!({}));
        assert_eq!(m.days[0].recs.last().unwrap().ms / 60_000, 60);
        assert_eq!(clock::stop(d).unwrap().light, Light::Off);
        // the pictures: something drawn, with clear corners
        for (light, ask) in [(Light::Off, false), (Light::On, false), (Light::Paused, false), (Light::On, true)] {
            let px = clock::icon(light, ask, 32);
            assert_eq!((px.len(), px[3]), (32 * 32 * 4, 0));
            assert!(px.chunks(4).filter(|p| p[3] == 255).count() > 100);
        }
    }

    #[test]
    fn the_day_of_a_moment_is_by_the_users_clock() {
        assert_eq!(hcal::iso(EPOCH_RD), "1970-01-01");
        assert_eq!(hcal::iso(day_of(D24, 0).0), "2026-12-24");
        // 23:30 UTC is already the next day two hours east, and the day before stays the day before west
        assert_eq!(hcal::iso(day_of(D24 + 23 * H + H / 2, 120).0), "2026-12-25");
        assert_eq!(day_of(D24 + 23 * H + H / 2, 120).1, 90);
        assert_eq!(hcal::iso(day_of(D24 + H, -300).0), "2026-12-23");
    }

    #[test]
    fn the_jobs_tree_keeps_three_levels_and_the_rate_comes_from_above() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let client = job(d, json!({ "name": " מכון ", "rate": 80 }));
        let book = job(d, json!({ "name": "ספר", "parent": client }));
        let item = job(d, json!({ "name": "סימן א", "parent": book, "rate": 100 }));
        assert!(run(work_job_put, d, &json!({ "name": "עמוק מדי", "parent": item })).is_err());
        assert!(run(work_job_put, d, &json!({ "name": "" })).is_err());
        // a job cannot go inside what is inside it, nor a tree of two levels under a job of the second
        assert!(run(work_job_put, d, &json!({ "id": client, "name": "מכון", "parent": item })).is_err());
        let other = job(d, json!({ "name": "לקוח אחר" }));
        let under = job(d, json!({ "name": "עבודה", "parent": other }));
        assert!(run(work_job_put, d, &json!({ "id": book, "name": "ספר", "parent": under })).is_err());
        let db = open(d).unwrap();
        let tree = Tree::of(&db).unwrap();
        assert_eq!(tree.rate(book, 0, "2026-12-01"), 80.0);
        assert_eq!(tree.rate(item, 0, "2026-12-01"), 100.0);
        assert_eq!(tree.rate(under, 0, "2026-12-01"), 0.0);
        assert_eq!(tree.by[&client].name, "מכון");
        // an agreed price: no pay by the hour, for what is inside it too unless it has a rate of its own
        run(work_job_put, d, &json!({ "id": book, "name": "ספר", "parent": client, "fixed": 5000 })).unwrap();
        let tree = Tree::of(&db).unwrap();
        assert_eq!(tree.rate(book, 0, "2026-12-01"), 0.0);
        assert_eq!(tree.rate(item, 0, "2026-12-01"), 100.0);
    }

    #[test]
    fn the_clock_starts_switches_pauses_and_stops() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let a = job(d, json!({ "name": "א", "rate": 60 }));
        let b = job(d, json!({ "name": "ב" }));
        assert!(run(work_start, d, &json!({ "job": 999 })).is_err());
        assert!(work_stop(d, args(json!({}))).unwrap().is_none());
        let n = work_start(d, args(json!({ "job": a, "at": D24 + 8 * H, "off": 120, "note": "הגהה" }))).unwrap();
        assert_eq!(n.rec.as_ref().unwrap().job, a);
        assert!(n.beat > 0);
        // a break of half an hour
        work_pause(d, args(json!({ "on": true, "at": D24 + 9 * H }))).unwrap();
        work_pause(d, args(json!({ "on": true, "at": D24 + 9 * H + 5 }))).unwrap(); // twice changes nothing
        let p = work_now(d, args(json!({}))).unwrap();
        assert_eq!(p.ms, H); // the clock stands while the break is on
        assert!(!work_beat(d, args(json!({}))).unwrap());
        work_pause(d, args(json!({ "on": false, "at": D24 + 9 * H + H / 2 }))).unwrap();
        assert!(work_beat(d, args(json!({}))).unwrap());
        // a start on another job ends the first at that moment
        let n = work_start(d, args(json!({ "job": b, "at": D24 + 11 * H, "off": 120 }))).unwrap();
        assert_eq!(n.rec.as_ref().unwrap().job, b);
        // a break still on when the clock stops ends with it
        work_pause(d, args(json!({ "on": true, "at": D24 + 12 * H }))).unwrap();
        let done = work_stop(d, args(json!({ "at": D24 + 13 * H, "note": "סיום", "out": 12.5 }))).unwrap().unwrap();
        assert_eq!((done.brk, done.paused, done.out, done.note.as_str()), (H, None, Some(12.5), "סיום"));
        let m = month(d, json!({}));
        assert_eq!(m.n, 2);
        assert_eq!(m.days.len(), 1);
        let day = &m.days[0];
        assert_eq!((day.day.as_str(), day.dow), ("2026-12-24", 4));
        assert_eq!(day.heb, "י\"ד טבת תשפ\"ז");
        assert_eq!(day.recs[0].ms, 2 * H + H / 2);
        assert_eq!(day.recs[0].at, 10 * 60);
        assert_eq!(day.recs[0].pay, 150.0);
        assert_eq!(day.recs[1].ms, H);
        assert_eq!(day.by, vec![(a, 2 * H + H / 2), (b, H)]);
        assert_eq!(m.ms, 3 * H + H / 2);
        assert_eq!(work_now(d, args(json!({}))).unwrap().last_job, b);
    }

    #[test]
    fn records_by_hand_are_checked_listed_filtered_and_deleted() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let client = job(d, json!({ "name": "מכון", "rate": 100 }));
        let book = job(d, json!({ "name": "שולחן ערוך", "parent": client }));
        let other = job(d, json!({ "name": "אחר" }));
        assert!(run(work_rec_put, d, &json!({ "job": book, "start": D24, "end": D24 })).is_err());
        assert!(run(work_rec_put, d, &json!({ "job": 77, "start": D24, "end": D24 + H })).is_err());
        let r1 = rec(d, book, D24 + 7 * H, D24 + 9 * H);
        // work past midnight is of the day it began on; 22:30 UTC two hours east is the 25th
        rec(d, other, D24 + 21 * H, D24 + 21 * H + H / 2);
        rec(d, other, D24 + 22 * H + H / 2, D24 + 26 * H);
        run(work_rec_put, d, &json!({ "id": r1, "job": book, "start": D24 + 7 * H, "end": D24 + 9 * H, "off": 120, "brk": 99 * H, "note": "עריכת סימן קנ\"ח" })).unwrap();
        let m = month(d, json!({}));
        assert_eq!(m.days.iter().map(|x| x.day.as_str()).collect::<Vec<_>>(), vec!["2026-12-25", "2026-12-24"]);
        assert_eq!(m.days[1].recs[0].ms, 0); // the breaks are never more than the record
        assert_eq!(m.days[1].recs.len(), 2);
        assert_eq!(m.days[0].ms, 3 * H + H / 2);
        // by a job with what is inside it, by words without niqqud and marks, and the lean form
        assert_eq!(month(d, json!({ "job": client })).n, 1);
        assert_eq!(month(d, json!({ "q": "סימן קנח" })).n, 1);
        assert_eq!(month(d, json!({ "q": "שולחן" })).n, 1);
        assert_eq!(month(d, json!({ "q": "אין כזה" })).n, 0);
        let lean = month(d, json!({ "lean": true }));
        assert!(lean.days.iter().all(|x| x.recs.is_empty()));
        assert_eq!(lean.jobs[0].job, other);
        assert_eq!(work_days(d, args(json!({ "from": "2026-12-25", "to": "2026-12-25" }))).unwrap().n, 1);
        assert!(work_days(d, args(json!({ "from": "x", "to": "2026-12-25" }))).is_err());
        // deleted and brought back
        assert_eq!(run(work_rec_del, d, &json!({ "id": r1 })).unwrap(), json!(true));
        assert_eq!(month(d, json!({})).n, 2);
        assert_eq!(run(work_rec_del, d, &json!({ "id": r1, "back": true })).unwrap(), json!(true));
        assert_eq!(month(d, json!({})).n, 3);
        // the jobs' list rolls the records up, and a deleted job that has records is still named
        let jobs = work_jobs(d, args(json!({}))).unwrap();
        let of = |id: i64| jobs.iter().find(|j| j.job.id == id).unwrap();
        assert_eq!((of(client).n, of(book).n, of(other).n), (1, 1, 2));
        assert_eq!(run(work_job_del, d, &json!({ "id": client })).unwrap(), json!(true));
        let jobs = work_jobs(d, args(json!({}))).unwrap();
        assert!(jobs.iter().find(|j| j.job.id == book).unwrap().gone);
        assert_eq!(run(work_job_del, d, &json!({ "id": client, "back": true })).unwrap(), json!(true));
        assert!(work_jobs(d, args(json!({}))).unwrap().iter().all(|j| !j.gone));
    }

    #[test]
    fn goals_count_their_period() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let a = job(d, json!({ "name": "א" }));
        let b = job(d, json!({ "name": "ב" }));
        rec(d, a, D24 + 8 * H, D24 + 10 * H);
        rec(d, b, D24 - 2 * 24 * H + 8 * H, D24 - 2 * 24 * H + 9 * H);
        rec(d, a, D24 - 30 * 24 * H, D24 - 30 * 24 * H + 5 * H);
        assert!(run(work_goal_put, d, &json!({ "per": "year", "mins": 60 })).is_err());
        let total = run(work_goal_put, d, &json!({ "per": "total", "job": a, "mins": 6000 })).unwrap().as_i64().unwrap();
        for per in ["month", "week", "day"] {
            run(work_goal_put, d, &json!({ "per": per, "mins": 300 })).unwrap();
        }
        let g = work_goals(d, args(json!({ "day": "2026-12-24", "week": "2026-12-20", "month": "2026-12-01" }))).unwrap();
        assert_eq!(g.iter().map(|x| (x.goal.per.as_str(), x.ms / H)).collect::<Vec<_>>(), vec![("day", 2), ("week", 3), ("month", 3), ("total", 7)]);
        assert_eq!(g[3].since, "2026-11-24");
        assert_eq!(run(work_goal_del, d, &json!({ "id": total })).unwrap(), json!(true));
    }

    #[test]
    fn a_backup_comes_back_once_and_the_excel_file_is_written() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let client = job(d, json!({ "name": "מכון", "rate": 100, "color": "#005873" }));
        let book = job(d, json!({ "name": "ספר", "parent": client, "unit": "עמודים" }));
        rec(d, book, D24 + 8 * H, D24 + 10 * H);
        run(work_goal_put, d, &json!({ "per": "day", "job": book, "mins": 240 })).unwrap();
        work_start(d, args(json!({ "job": book, "at": D24 + 11 * H }))).unwrap();
        let all = serde_json::to_value(work_all(d, args(json!({}))).unwrap()).unwrap();
        // into an empty place: everything but the running clock; again: nothing
        let t2 = tempfile::tempdir().unwrap();
        let d2 = t2.path();
        assert_eq!(run(work_import, d2, &all).unwrap(), json!(4));
        assert_eq!(run(work_import, d2, &all).unwrap(), json!(0));
        let m = month(d2, json!({}));
        assert_eq!((m.n, m.pay), (1, 200.0));
        assert!(work_now(d2, args(json!({}))).unwrap().rec.is_none());
        let jobs = work_jobs(d2, args(json!({}))).unwrap();
        assert_eq!(jobs.iter().find(|j| j.job.name == "ספר").unwrap().job.parent, jobs.iter().find(|j| j.job.name == "מכון").unwrap().job.id);
        let out = d2.join("שעות.xlsx");
        assert_eq!(run(work_export, d2, &json!({ "path": out.to_string_lossy(), "from": "2026-12-01", "to": "2026-12-31" })).unwrap(), json!(1));
        assert!(std::fs::metadata(&out).unwrap().len() > 1000);
        assert!(!d2.join("שעות.xlsx.part").exists());
        assert_eq!(clock(8 * 60 + 5), "8:05");
    }
    #[test]
    fn a_pay_that_changed_keeps_the_old_hours_and_each_money_is_summed_by_itself() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        // 70 an hour, and 80 from the 21st on: an hour worked on the 20th stays at 70
        let client = job(d, json!({ "name": "מכון", "rate": 70.0, "since": [["2026-12-21", 80.0]], "memo": "לשלוח דוח בכל ראש חודש" }));
        let book = job(d, json!({ "name": "ספר", "parent": client }));
        rec(d, book, D24 - 4 * 24 * H + 6 * H, D24 - 4 * 24 * H + 7 * H);
        rec(d, book, D24 + 6 * H, D24 + 7 * H);
        let m = month(d, json!({}));
        assert_eq!((m.pay, m.other.len()), (150.0, 0));
        assert_eq!(m.days.iter().map(|x| (x.day.as_str(), x.pay)).collect::<Vec<_>>(), vec![("2026-12-24", 80.0), ("2026-12-20", 70.0)]);
        assert_eq!(money::work_money(d, Nothing {}).unwrap()[0].hourly, 150.0);
        // a change with no day or no sum is refused, and so is a rounding the program does not offer
        assert!(run(work_job_put, d, &json!({ "name": "א", "since": [["אתמול", 80.0]] })).is_err());
        assert!(run(work_job_put, d, &json!({ "name": "א", "round": 7 })).is_err());
        // a client who pays in dollars, his time charged by quarters of an hour: 50 minutes are 45, 55 are an hour,
        // five minutes are a quarter — and his dollars are never added to the shekels
        let abroad = job(d, json!({ "name": "לקוח מחו\"ל", "rate": 40.0, "cur": "$", "round": 15 }));
        let r1 = rec(d, abroad, D24 + 10 * H, D24 + 10 * H + 50 * 60_000);
        rec(d, abroad, D24 + 12 * H, D24 + 12 * H + 55 * 60_000);
        rec(d, abroad, D24 + 14 * H, D24 + 14 * H + 5 * 60_000);
        let m = month(d, json!({}));
        assert_eq!((m.pay, m.other.clone()), (150.0, vec![("$".to_string(), 80.0)]));
        assert_eq!((m.ms, m.bill), (2 * H + 110 * 60_000, 2 * H + 120 * 60_000));
        let row = m.days[0].recs.iter().find(|r| r.rec.id == r1).unwrap();
        assert_eq!((row.ms, row.bill, row.pay, row.cur.as_str()), (50 * 60_000, 45 * 60_000, 30.0, "$"));
        let all = money::work_money(d, Nothing {}).unwrap();
        let b = all.iter().find(|b| b.job == abroad).unwrap();
        assert_eq!((b.hourly, b.cur.as_str()), (80.0, "$"));
        run(money::work_pay_put, d, &json!({ "job": abroad, "day": "2026-12-25", "amount": 50.0 })).unwrap();
        run(money::work_pay_put, d, &json!({ "job": client, "day": "2026-12-25", "amount": 100.0 })).unwrap();
        let c = money::work_cash(d, args(json!({ "from": "2026-12-01", "to": "2026-12-31" }))).unwrap();
        assert_eq!((c.paid, c.other.clone()), (100.0, vec![("$".to_string(), 50.0, 0.0)]));
        // all of it goes through a backup
        let kept = serde_json::to_value(work_all(d, args(json!({}))).unwrap()).unwrap();
        let t2 = tempfile::tempdir().unwrap();
        run(work_import, t2.path(), &kept).unwrap();
        let m2 = month(t2.path(), json!({}));
        assert_eq!((m2.pay, m2.other, m2.bill), (150.0, vec![("$".to_string(), 80.0)], m.bill));
        let jobs = work_jobs(t2.path(), args(json!({}))).unwrap();
        assert!(jobs.iter().any(|j| j.job.memo == "לשלוח דוח בכל ראש חודש" && j.job.since == vec![("2026-12-21".to_string(), 80.0)]));
    }

    #[test]
    fn a_clients_account_is_its_hours_and_agreed_prices_less_what_it_paid() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let client = job(d, json!({ "name": "מכון", "rate": 80.0 }));
        let book = job(d, json!({ "name": "ספר", "parent": client }));
        let index = job(d, json!({ "name": "מפתח", "parent": client, "fixed": 500.0 }));
        rec(d, book, D24 + 6 * H, D24 + 8 * H);
        // an agreed price: its hours earn nothing more
        rec(d, index, D24 + 9 * H, D24 + 10 * H);
        // a payment written at a job inside the client is the client's
        let p = run(money::work_pay_put, d, &json!({ "job": book, "day": "2026-12-25", "amount": 300.0, "note": "העברה" })).unwrap().as_i64().unwrap();
        run(money::work_pay_put, d, &json!({ "job": client, "day": "2026-12-20", "amount": 100.0 })).unwrap();
        let m = money::work_money(d, Nothing {}).unwrap();
        assert_eq!(m.len(), 1);
        assert_eq!((m[0].job, m[0].ms, m[0].hourly, m[0].fixed, m[0].paid, m[0].owed, m[0].last.as_str()), (client, 3 * H, 160.0, 500.0, 400.0, 260.0, "2026-12-25"));
        // the agreed price against the hours: 500 for one hour, which by the client's pay would have been 80
        let q = money::work_quote(d, args(json!({ "id": index }))).unwrap().unwrap();
        assert_eq!((q.fixed, q.ms, q.hour, q.by_hour, q.rate), (500.0, H, 500.0, 80.0, 80.0));
        assert!(money::work_quote(d, args(json!({ "id": book }))).unwrap().is_none());
        // an expense, for a client or for the work at large, changes no client's account
        run(money::work_pay_put, d, &json!({ "job": 0, "day": "2026-12-21", "amount": 50.0, "note": "נייר", "out": true })).unwrap();
        run(money::work_pay_put, d, &json!({ "job": book, "day": "2026-11-30", "amount": 70.0, "out": true })).unwrap();
        assert!(run(money::work_pay_put, d, &json!({ "job": 0, "day": "2026-12-21", "amount": 50.0 })).is_err());
        assert_eq!(money::work_money(d, Nothing {}).unwrap()[0].owed, 260.0);
        // the client's account with VAT: 18% of the 660 that is due, and without it again
        let mut with = work_jobs(d, args(json!({}))).unwrap().into_iter().find(|j| j.job.id == client).unwrap().job;
        with.vat = 18.0;
        work_job_put(d, with.clone()).unwrap();
        let m = money::work_money(d, Nothing {}).unwrap();
        assert_eq!((m[0].vat, m[0].vatp, (m[0].owed * 100.0).round() / 100.0), (118.8, 18.0, 378.8));
        with.vat = 0.0;
        work_job_put(d, with).unwrap();
        assert_eq!(money::work_money(d, Nothing {}).unwrap()[0].owed, 260.0);
        assert_eq!(run(money::work_pays, d, &json!({ "out": true })).unwrap().as_array().unwrap().len(), 2);
        assert_eq!(run(money::work_pays, d, &json!({})).unwrap().as_array().unwrap().len(), 2);
        let c = money::work_cash(d, args(json!({ "from": "2026-12-01", "to": "2026-12-31" }))).unwrap();
        assert_eq!((c.paid, c.costs, c.left), (400.0, 50.0, 350.0));
        assert_eq!(money::work_pays(d, args(json!({ "job": client }))).unwrap().len(), 2);
        // taken out and brought back
        run(money::work_pay_del, d, &json!({ "id": p })).unwrap();
        assert_eq!(money::work_money(d, Nothing {}).unwrap()[0].owed, 560.0);
        run(money::work_pay_del, d, &json!({ "id": p, "back": true })).unwrap();
        assert_eq!(money::work_money(d, Nothing {}).unwrap()[0].owed, 260.0);
        assert!(run(money::work_pay_put, d, &json!({ "job": client, "day": "x", "amount": 5.0 })).is_err());
        // a backup carries the payments, and putting it back adds none twice
        let all = serde_json::to_value(work_all(d, Nothing {}).unwrap()).unwrap();
        assert_eq!(run(work_import, d, &all).unwrap(), json!(0));
        let other = tempfile::tempdir().unwrap();
        run(work_import, other.path(), &all).unwrap();
        assert_eq!(money::work_money(other.path(), Nothing {}).unwrap()[0].owed, 260.0);
    }
}
