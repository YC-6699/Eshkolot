//! The tasks and the day's order of the tool ניהול זמן (the owner's decision, Dec 24 2026, after Microsoft To Do,
//! which he uses as plain lists with no dates): a *task* is one line in a list — done or not, starred or not,
//! optionally in "היום שלי" of one day, with steps, a note, a day it is due, a repetition and a job of the jobs'
//! tree (so the clock starts on it). A *seder* is a fixed part of the day — a learning seder, a time of work —
//! with its hours and its weekdays; a day's seder was kept when the user marked it so, or when the clock ran on
//! its job that day.
use super::*;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkList"))]
pub struct List {
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    pub name: String,
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub ord: i64,
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub t: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkStep"))]
pub struct Step {
    pub text: String,
    #[serde(default)]
    pub done: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkTask"))]
pub struct Task {
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    /// its list; 0 = the general list, "משימות"
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub list: i64,
    pub title: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub star: bool,
    /// the moment it was done (ms), none = not yet
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number | null"))]
    pub done: Option<i64>,
    /// the day it was put into "היום שלי", "2026-12-24" (it is there on that day only), or empty
    #[serde(default)]
    pub myday: String,
    /// the day it is due, or empty
    #[serde(default)]
    pub due: String,
    /// how it repeats once done: "" | day | week | month | year | hmonth | hyear (the last two by the Hebrew calendar)
    #[serde(default)]
    pub rep: String,
    /// a job of the jobs' tree it belongs to, 0 = none
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub job: i64,
    #[serde(default)]
    pub steps: Vec<Step>,
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub ord: i64,
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub t: i64,
    /// sent with a save only: the minutes the user's clock is ahead of UTC (a task that repeats needs today's day)
    #[serde(default, skip_serializing)]
    #[cfg_attr(test, ts(type = "number", optional))]
    pub off: i64,
    /// the time it is expected to take, in minutes (0 = not said)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub est: i64,
    /// the time the clock ran on it so far (ms): counted by the engine, never kept with the task
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
}

const TASK_COLS: &str = "id, list, title, note, star, done, myday, due, rep, job, steps, ord, t, est";
fn task_row(r: &Row) -> rusqlite::Result<Task> {
    let steps: String = r.get(10)?;
    Ok(Task {
        id: r.get(0)?,
        list: r.get(1)?,
        title: r.get(2)?,
        note: r.get(3)?,
        star: r.get::<_, i64>(4)? != 0,
        done: r.get(5)?,
        myday: r.get(6)?,
        due: r.get(7)?,
        rep: r.get(8)?,
        job: r.get(9)?,
        steps: serde_json::from_str(&steps).unwrap_or_default(),
        ord: r.get(11)?,
        t: r.get(12)?,
        off: 0,
        est: r.get(13)?,
        ms: 0,
    })
}
pub(super) fn lists_all(db: &Connection) -> Result<Vec<List>> {
    let mut q = db.prepare("SELECT id, name, ord, t FROM tlist WHERE gone IS NULL ORDER BY ord, id")?;
    let rows = q.query_map([], |r| Ok(List { id: r.get(0)?, name: r.get(1)?, ord: r.get(2)?, t: r.get(3)? }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}
/// Every task that is not deleted and whose list is not: those not done in their order, then the done, the last first.
pub(super) fn tasks_all(db: &Connection) -> Result<Vec<Task>> {
    let mut q = db.prepare(&format!("SELECT {TASK_COLS} FROM task WHERE gone IS NULL AND (list = 0 OR list IN (SELECT id FROM tlist WHERE gone IS NULL)) ORDER BY done IS NOT NULL, CASE WHEN done IS NULL THEN ord END, done DESC, id"))?;
    let mut rows = q.query_map([], task_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    // the time the clock ran on each task
    let at = now();
    let mut ms: HashMap<i64, i64> = HashMap::new();
    let mut q = db.prepare("SELECT task, start, end, brk, paused FROM rec WHERE task <> 0 AND gone IS NULL")?;
    let recs = q.query_map([], |r| Ok((r.get::<_, i64>(0)?, worked(r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, at))))?.collect::<rusqlite::Result<Vec<_>>>()?;
    for (task, w) in recs {
        *ms.entry(task).or_default() += w;
    }
    for k in &mut rows {
        k.ms = ms.get(&k.id).copied().unwrap_or(0);
    }
    Ok(rows)
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkTasks"))]
pub struct Tasks {
    pub lists: Vec<List>,
    pub tasks: Vec<Task>,
}
pub(crate) fn work_tasks(data: &Path, _: Nothing) -> Result<Tasks> {
    let db = open(data)?;
    Ok(Tasks { lists: lists_all(&db)?, tasks: tasks_all(&db)? })
}

const REPS: [&str; 7] = ["", "day", "week", "month", "year", "hmonth", "hyear"];

/// The day a task that repeats is due next, after `rd`.
fn next_day(rep: &str, rd: i64) -> i64 {
    match rep {
        "day" => rd + 1,
        "week" => rd + 7,
        "month" | "year" => {
            let (y, m, d) = hcal::greg_from_fixed(rd);
            let (y, m) = if rep == "year" {
                (y + 1, m)
            } else if m == 12 {
                (y + 1, 1)
            } else {
                (y, m + 1)
            };
            hcal::fixed_from_greg(y, m, d.min(hcal::greg_month_len(y, m)))
        }
        "hmonth" => {
            let (y, m, d) = hcal::hebrew_from_fixed(rd);
            // the months are counted from Nisan, and the year turns after Elul (6)
            let (y, m) = if m == 6 {
                (y + 1, 7)
            } else if m == hcal::last_month(y) {
                (y, 1)
            } else {
                (y, m + 1)
            };
            hcal::fixed_from_hebrew(y, m, d.min(hcal::month_len(y, m)))
        }
        "hyear" => {
            let (y, m, d) = hcal::hebrew_from_fixed(rd);
            // Adar of a plain year is the second Adar of a leap year, and back
            let m = match (m, hcal::is_leap(y), hcal::is_leap(y + 1)) {
                (12, false, true) => 13,
                (13, _, false) => 12,
                _ => m,
            };
            hcal::fixed_from_hebrew(y + 1, m, d.min(hcal::month_len(y + 1, m)))
        }
        _ => rd,
    }
}

#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkTaskPut"))]
pub struct TaskPut {
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    /// a task that repeats was done: the number of the task made for its next day
    #[cfg_attr(test, ts(type = "number | null"))]
    pub next: Option<i64>,
}

/// A new task (no `id`: it goes to the head of its list), or one changed. A task that repeats and is now done
/// leaves a new one, not done, due on its next day.
pub(crate) fn work_task_put(data: &Path, mut k: Task) -> Result<TaskPut> {
    let _g = writing();
    let db = open(data)?;
    k.title = k.title.trim().to_string();
    if k.title.is_empty() {
        bail!("למשימה חסר שם");
    }
    if !REPS.contains(&k.rep.as_str()) {
        k.rep = String::new();
    }
    for (what, day) in [("מועד", &k.due), ("יום", &k.myday)] {
        if !day.is_empty() && hcal::parse_iso(day).is_none() {
            bail!("ה{what} אינו תאריך תקין");
        }
    }
    k.steps.retain(|s| !s.text.trim().is_empty());
    let steps = serde_json::to_string(&k.steps)?;
    let at = now();
    db.execute("DELETE FROM task WHERE gone IS NOT NULL AND gone < ?1", [at - KEEP_GONE_MS])?;
    let was_done = if k.id > 0 { db.query_row("SELECT done FROM task WHERE id=?1 AND gone IS NULL", [k.id], |r| r.get::<_, Option<i64>>(0)).optional()? } else { None };
    if k.id > 0 {
        if was_done.is_none() {
            bail!("המשימה לא נמצאה");
        }
        db.execute(
            "UPDATE task SET list=?2, title=?3, note=?4, star=?5, done=?6, myday=?7, due=?8, rep=?9, job=?10, steps=?11, mt=?12, est=?13 WHERE id=?1",
            params![k.id, k.list, k.title, k.note, k.star as i64, k.done, k.myday, k.due, k.rep, k.job, steps, at, k.est.max(0)],
        )?;
    } else {
        let ord: i64 = db.query_row("SELECT coalesce(min(ord), 0) - 1 FROM task", [], |r| r.get(0))?;
        db.execute(
            "INSERT INTO task(list, title, note, star, done, myday, due, rep, job, steps, ord, t, mt, est) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?12,?13)",
            params![k.list, k.title, k.note, k.star as i64, k.done, k.myday, k.due, k.rep, k.job, steps, ord, if k.t > 0 { k.t } else { at }, k.est.max(0)],
        )?;
        k.id = db.last_insert_rowid();
    }
    let mut next = None;
    if !k.rep.is_empty() && k.done.is_some() && was_done.flatten().is_none() {
        let today = day_of(at, k.off).0;
        let mut rd = hcal::parse_iso(&k.due).unwrap_or(today);
        // the next day is one that has not passed
        for _ in 0..4000 {
            rd = next_day(&k.rep, rd);
            if rd > today {
                break;
            }
        }
        let fresh: Vec<Step> = k.steps.iter().map(|s| Step { text: s.text.clone(), done: false }).collect();
        db.execute(
            "INSERT INTO task(list, title, note, star, due, rep, job, steps, ord, t, mt, est) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,(SELECT ord FROM task WHERE id=?9),?10,?10,?11)",
            params![k.list, k.title, k.note, k.star as i64, hcal::iso(rd), k.rep, k.job, serde_json::to_string(&fresh)?, k.id, at, k.est.max(0)],
        )?;
        next = Some(db.last_insert_rowid());
        // the one done repeats no more: its next one does
        db.execute("UPDATE task SET rep='' WHERE id=?1", [k.id])?;
    }
    Ok(TaskPut { id: k.id, next })
}
pub(crate) fn work_task_del(data: &Path, a: OfId) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let n = if a.back == Some(true) { db.execute("UPDATE task SET gone=NULL WHERE id=?1", [a.id])? } else { db.execute("UPDATE task SET gone=?2 WHERE id=?1 AND gone IS NULL", params![a.id, now()])? };
    Ok(n > 0)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkOrder"))]
pub(crate) struct Order {
    /// the tasks (or the lists, or the sedarim) in their new order
    #[cfg_attr(test, ts(type = "number[]"))]
    ids: Vec<i64>,
    /// what is ordered: "task" (when not sent) | "list" | "seder"
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    of: Option<String>,
}
/// The user's own order, after a drag: the ones named take, among themselves, the places they had.
pub(crate) fn work_tasks_order(data: &Path, a: Order) -> Result<bool> {
    let _g = writing();
    let mut db = open(data)?;
    let table = match a.of.as_deref() {
        Some("list") => "tlist",
        Some("seder") => "seder",
        _ => "task",
    };
    let tx = db.transaction()?;
    let mut ords = Vec::new();
    for id in &a.ids {
        if let Some(o) = tx.query_row(&format!("SELECT ord FROM {table} WHERE id=?1"), [id], |r| r.get::<_, i64>(0)).optional()? {
            ords.push(o);
        }
    }
    if ords.len() != a.ids.len() {
        return Ok(false);
    }
    ords.sort_unstable();
    // equal places (rows made at one moment) are spread, so the order asked for is the order kept
    for i in 1..ords.len() {
        if ords[i] <= ords[i - 1] {
            ords[i] = ords[i - 1] + 1;
        }
    }
    for (id, o) in a.ids.iter().zip(ords) {
        tx.execute(&format!("UPDATE {table} SET ord=?2 WHERE id=?1"), params![id, o])?;
    }
    tx.commit()?;
    Ok(true)
}

/// A new list (no `id`), or one renamed → its number.
pub(crate) fn work_list_put(data: &Path, mut l: List) -> Result<i64> {
    let _g = writing();
    let db = open(data)?;
    l.name = l.name.trim().to_string();
    if l.name.is_empty() {
        bail!("לרשימה חסר שם");
    }
    let same: Option<i64> = db.query_row("SELECT id FROM tlist WHERE name=?1 AND gone IS NULL AND id<>?2", params![l.name, l.id], |r| r.get(0)).optional()?;
    if same.is_some() {
        bail!("כבר יש רשימה בשם הזה");
    }
    if l.id > 0 {
        db.execute("UPDATE tlist SET name=?2 WHERE id=?1 AND gone IS NULL", params![l.id, l.name])?;
        return Ok(l.id);
    }
    let ord: i64 = db.query_row("SELECT coalesce(max(ord), 0) + 1 FROM tlist", [], |r| r.get(0))?;
    db.execute("INSERT INTO tlist(name, ord, t) VALUES(?1,?2,?3)", params![l.name, ord, if l.t > 0 { l.t } else { now() }])?;
    Ok(db.last_insert_rowid())
}
/// A deleted list goes with its tasks, and comes back with them.
pub(crate) fn work_list_del(data: &Path, a: OfId) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let at = now();
    db.execute("DELETE FROM task WHERE list IN (SELECT id FROM tlist WHERE gone IS NOT NULL AND gone < ?1)", [at - KEEP_GONE_MS])?;
    db.execute("DELETE FROM tlist WHERE gone IS NOT NULL AND gone < ?1", [at - KEEP_GONE_MS])?;
    let n = if a.back == Some(true) { db.execute("UPDATE tlist SET gone=NULL WHERE id=?1", [a.id])? } else { db.execute("UPDATE tlist SET gone=?2 WHERE id=?1 AND gone IS NULL", params![a.id, at])? };
    Ok(n > 0)
}

/* ---------------- the day's order ---------------- */

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkSeder"))]
pub struct Seder {
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    pub name: String,
    /// its hours, in minutes from midnight
    #[cfg_attr(test, ts(type = "number"))]
    pub from: i64,
    #[cfg_attr(test, ts(type = "number"))]
    pub to: i64,
    /// its weekdays as bits, 1 = Sunday … 64 = Shabbat
    #[cfg_attr(test, ts(type = "number"))]
    pub days: i64,
    /// the job the clock runs on in it, 0 = none (a seder that is not work)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub job: i64,
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub ord: i64,
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub t: i64,
    /// the days it does not hold on though they are its weekdays, as bits: 1 = the eve of Shabbat and of a
    /// festival, 2 = the middle days of a festival (חול המועד)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub skip: i64,
    /// true = the window says so when it begins (only while the program is open; never on Shabbat or a festival)
    #[serde(default)]
    pub remind: bool,
}
pub(super) fn seders_all(db: &Connection) -> Result<Vec<Seder>> {
    let mut q = db.prepare("SELECT id, name, from_m, to_m, days, job, ord, t, skip, remind FROM seder WHERE gone IS NULL ORDER BY ord, from_m, id")?;
    let rows = q
        .query_map([], |r| Ok(Seder { id: r.get(0)?, name: r.get(1)?, from: r.get(2)?, to: r.get(3)?, days: r.get(4)?, job: r.get(5)?, ord: r.get(6)?, t: r.get(7)?, skip: r.get(8)?, remind: r.get::<_, i64>(9)? != 0 }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkSederRow"))]
pub struct SederRow {
    pub seder: Seder,
    /// the day asked for is one of its weekdays
    pub on: bool,
    /// the user marked it kept on that day
    pub marked: bool,
    /// the time the clock ran on its job that day
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
    /// the seven days that end with the day asked for, the oldest first: 0 not its day, 1 not kept, 2 kept
    pub week: Vec<u8>,
    /// the day asked for is Shabbat or a festival; it is the eve of one (a reminder keeps quiet then)
    pub quiet: bool,
    pub eve: bool,
}
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkOfDay"))]
pub(crate) struct OfDay {
    /// "2026-12-24"
    day: String,
    /// in the land of Israel (so when none is said): the festivals' second days
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    israel: Option<bool>,
}
impl OfDay {
    pub(super) fn day(&self) -> &str {
        &self.day
    }
}

/// The sedarim over a stretch of days: which holds on which day, and whether it was kept.
pub(super) struct Sedarim {
    pub(super) seders: Vec<Seder>,
    marks: std::collections::HashSet<(i64, i64)>,
    recs: Vec<Rec>,
    tree: Tree,
    at: i64,
    /// a day → it is Shabbat or a festival, it is one of a festival's middle days
    holy: HashMap<i64, (bool, bool)>,
}
impl Sedarim {
    pub(super) fn of(db: &Connection, first: i64, last: i64, israel: bool) -> Result<Self> {
        let seders = seders_all(db)?;
        let marks = db
            .prepare("SELECT seder, day FROM seder_done WHERE day >= ?1 AND day <= ?2")?
            .query_map([hcal::iso(first), hcal::iso(last)], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .filter_map(|x| x.ok())
            .filter_map(|(s, d)| Some((s, hcal::parse_iso(&d)?)))
            .collect();
        let (lo, hi) = ((first - EPOCH_RD) * DAY_MS - 14 * 3_600_000, (last + 1 - EPOCH_RD) * DAY_MS + 14 * 3_600_000);
        let recs = if seders.iter().any(|s| s.job != 0) {
            db.prepare(&format!("SELECT {REC_COLS} FROM rec WHERE gone IS NULL AND start >= ?1 AND start < ?2"))?.query_map([lo, hi], rec_row)?.collect::<rusqlite::Result<Vec<_>>>()?
        } else {
            Vec::new()
        };
        let opts = hcal::Opts { plain_day: false, israel, ashkenaz: false, learn: Vec::new(), events: Vec::new(), hide: Vec::new(), walled: false };
        let mut yc = hcal::holidays::YearCache::default();
        let mut holy = HashMap::new();
        if !seders.is_empty() {
            for rd in first..=last + 1 {
                let items = yc.items(rd, &opts);
                holy.insert(rd, (hcal::dow(rd) == 6 || items.iter().any(|(_, k)| *k == "yt"), items.iter().any(|(_, k)| *k == "chol")));
            }
        }
        Ok(Sedarim { seders, marks, recs, tree: Tree::of(db)?, at: now(), holy })
    }
    fn holy(&self, rd: i64) -> (bool, bool) {
        self.holy.get(&rd).copied().unwrap_or((hcal::dow(rd) == 6, false))
    }
    /// The seder holds on this day: Shabbat and a festival are the seder's when Shabbat is one of its days;
    /// any other day when it is one of its weekdays, and not a day the seder is set to rest on.
    pub(super) fn its(&self, s: &Seder, rd: i64) -> bool {
        let (holy, chol) = self.holy(rd);
        if holy {
            return s.days & 64 != 0;
        }
        s.days & (1 << hcal::dow(rd)) != 0 && !(s.skip & 1 != 0 && self.holy(rd + 1).0) && !(s.skip & 2 != 0 && chol)
    }
    pub(super) fn worked(&self, s: &Seder, rd: i64) -> i64 {
        if s.job == 0 {
            return 0;
        }
        self.recs.iter().filter(|r| day_of(r.start, r.off).0 == rd && self.tree.inside(r.job, s.job)).map(|r| r.worked(self.at)).sum()
    }
    pub(super) fn marked(&self, s: &Seder, rd: i64) -> bool {
        self.marks.contains(&(s.id, rd))
    }
    pub(super) fn kept(&self, s: &Seder, rd: i64) -> bool {
        self.marked(s, rd) || self.worked(s, rd) > 0
    }
    /// The sedarim that hold on the day, and how many of them were kept.
    pub(super) fn day(&self, rd: i64) -> (i64, i64) {
        let (mut due, mut kept) = (0, 0);
        for s in self.seders.iter().filter(|s| self.its(s, rd)) {
            due += 1;
            if self.kept(s, rd) {
                kept += 1;
            }
        }
        (due, kept)
    }
}

/// The sedarim, each with how it stands on the day asked for and in the week that ends with it.
pub(crate) fn work_seders(data: &Path, a: OfDay) -> Result<Vec<SederRow>> {
    let db = open(data)?;
    let Some(day) = hcal::parse_iso(&a.day) else { bail!("תאריך לא תקין") };
    let first = day - 6;
    let all = Sedarim::of(&db, first, day, a.israel.unwrap_or(true))?;
    let rows = all
        .seders
        .iter()
        .map(|s| {
            let week = (first..=day)
                .map(|rd| {
                    if !all.its(s, rd) {
                        0
                    } else if all.kept(s, rd) {
                        2
                    } else {
                        1
                    }
                })
                .collect();
            SederRow { on: all.its(s, day), marked: all.marked(s, day), ms: all.worked(s, day), week, quiet: all.holy(day).0, eve: all.holy(day + 1).0, seder: s.clone() }
        })
        .collect();
    Ok(rows)
}
/// A new seder (no `id`), or one changed → its number.
pub(crate) fn work_seder_put(data: &Path, mut s: Seder) -> Result<i64> {
    let _g = writing();
    let db = open(data)?;
    s.name = s.name.trim().to_string();
    if s.name.is_empty() {
        bail!("לסדר חסר שם");
    }
    if !(0..1440).contains(&s.from) || !(1..=1440).contains(&s.to) || s.to <= s.from {
        bail!("שעות הסדר אינן תקינות");
    }
    s.days &= 127;
    if s.days == 0 {
        bail!("לא נבחר אף יום בשבוע");
    }
    if s.id > 0 {
        db.execute("UPDATE seder SET name=?2, from_m=?3, to_m=?4, days=?5, job=?6, skip=?7, remind=?8 WHERE id=?1 AND gone IS NULL", params![s.id, s.name, s.from, s.to, s.days, s.job, s.skip & 3, s.remind as i64])?;
        return Ok(s.id);
    }
    let ord: i64 = db.query_row("SELECT coalesce(max(ord), 0) + 1 FROM seder", [], |r| r.get(0))?;
    db.execute("INSERT INTO seder(name, from_m, to_m, days, job, ord, t, skip, remind) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)", params![s.name, s.from, s.to, s.days, s.job, ord, if s.t > 0 { s.t } else { now() }, s.skip & 3, s.remind as i64])?;
    Ok(db.last_insert_rowid())
}
pub(crate) fn work_seder_del(data: &Path, a: OfId) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let at = now();
    db.execute("DELETE FROM seder_done WHERE seder IN (SELECT id FROM seder WHERE gone IS NOT NULL AND gone < ?1)", [at - KEEP_GONE_MS])?;
    db.execute("DELETE FROM seder WHERE gone IS NOT NULL AND gone < ?1", [at - KEEP_GONE_MS])?;
    let n = if a.back == Some(true) { db.execute("UPDATE seder SET gone=NULL WHERE id=?1", [a.id])? } else { db.execute("UPDATE seder SET gone=?2 WHERE id=?1 AND gone IS NULL", params![a.id, at])? };
    Ok(n > 0)
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkSederMark"))]
pub struct Mark {
    /// the seder
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    pub day: String,
    /// true = it was kept that day; false = the mark is taken off (in a backup every mark is one that is on)
    #[serde(default = "yes")]
    pub on: bool,
}
fn yes() -> bool {
    true
}
pub(crate) fn work_seder_mark(data: &Path, a: Mark) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    if hcal::parse_iso(&a.day).is_none() {
        bail!("תאריך לא תקין");
    }
    let n = if a.on { db.execute("INSERT OR IGNORE INTO seder_done(seder, day) VALUES(?1,?2)", params![a.id, a.day])? } else { db.execute("DELETE FROM seder_done WHERE seder=?1 AND day=?2", params![a.id, a.day])? };
    Ok(n > 0)
}

/* ---------------- the backups ---------------- */

pub(super) fn marks_all(db: &Connection) -> Result<Vec<Mark>> {
    let mut q = db.prepare("SELECT seder, day FROM seder_done WHERE seder IN (SELECT id FROM seder WHERE gone IS NULL) ORDER BY day, seder")?;
    let rows = q.query_map([], |r| Ok(Mark { id: r.get(0)?, day: r.get(1)?, on: true }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}
/// A backup's lists, tasks and sedarim are added to what is kept, nothing twice: a list is known by its name, a
/// task by the moment it was made and its title, a seder by its name and hours. `jobs` = the backup's job numbers
/// → the numbers here.
pub(super) fn import(tx: &rusqlite::Transaction, a: &All, jobs: &HashMap<i64, i64>, at: i64) -> Result<(usize, HashMap<i64, i64>)> {
    let mut added = 0;
    let job_of = |j: i64| jobs.get(&j).copied().unwrap_or(0);
    let mut tasks: HashMap<i64, i64> = HashMap::new();
    let mut lists: HashMap<i64, i64> = HashMap::from([(0, 0)]);
    for l in &a.lists {
        let here: Option<i64> = tx.query_row("SELECT id FROM tlist WHERE name=?1 AND gone IS NULL", [&l.name], |r| r.get(0)).optional()?;
        let id = match here {
            Some(id) => id,
            None => {
                tx.execute("INSERT INTO tlist(name, ord, t) VALUES(?1,?2,?3)", params![l.name, l.ord, l.t])?;
                added += 1;
                tx.last_insert_rowid()
            }
        };
        lists.insert(l.id, id);
    }
    for k in &a.tasks {
        let Some(&list) = lists.get(&k.list) else { continue };
        let there: Option<i64> = tx.query_row("SELECT id FROM task WHERE t=?1 AND title=?2", params![k.t, k.title], |r| r.get(0)).optional()?;
        let id = match there {
            Some(id) => id,
            None => {
                tx.execute(
                    "INSERT INTO task(list, title, note, star, done, myday, due, rep, job, steps, ord, t, mt, est) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
                    params![list, k.title, k.note, k.star as i64, k.done, k.myday, k.due, k.rep, job_of(k.job), serde_json::to_string(&k.steps)?, k.ord, k.t, at, k.est.max(0)],
                )?;
                added += 1;
                tx.last_insert_rowid()
            }
        };
        tasks.insert(k.id, id);
    }
    let mut seders: HashMap<i64, i64> = HashMap::new();
    for s in &a.seders {
        let here: Option<i64> = tx.query_row("SELECT id FROM seder WHERE name=?1 AND from_m=?2 AND to_m=?3 AND gone IS NULL", params![s.name, s.from, s.to], |r| r.get(0)).optional()?;
        let id = match here {
            Some(id) => id,
            None => {
                tx.execute("INSERT INTO seder(name, from_m, to_m, days, job, ord, t, skip, remind) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)", params![s.name, s.from, s.to, s.days, job_of(s.job), s.ord, s.t, s.skip & 3, s.remind as i64])?;
                added += 1;
                tx.last_insert_rowid()
            }
        };
        seders.insert(s.id, id);
    }
    for m in &a.marks {
        if let Some(&id) = seders.get(&m.id) {
            added += tx.execute("INSERT OR IGNORE INTO seder_done(seder, day) VALUES(?1,?2)", params![id, m.day])?;
        }
    }
    Ok((added, tasks))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(title: &str) -> Task {
        Task { title: title.into(), ..Task::default() }
    }

    #[test]
    fn a_task_is_kept_done_deleted_and_brought_back() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let list = work_list_put(d, List { id: 0, name: "עבודות".into(), ord: 0, t: 0 }).unwrap();
        assert!(work_list_put(d, List { id: 0, name: "עבודות".into(), ord: 0, t: 0 }).is_err());
        let a = work_task_put(d, Task { list, ..task("ראשונה") }).unwrap().id;
        let b = work_task_put(d, Task { list, steps: vec![Step { text: "שלב".into(), done: false }, Step { text: " ".into(), done: false }], ..task("שנייה") }).unwrap().id;
        assert!(work_task_put(d, task("  ")).is_err());
        let all = work_tasks(d, Nothing {}).unwrap();
        // a new task goes to the head of the list
        assert_eq!(all.tasks.iter().map(|k| k.id).collect::<Vec<_>>(), [b, a]);
        assert_eq!(all.tasks[0].steps.len(), 1);
        // the user's own order
        assert!(work_tasks_order(d, Order { ids: vec![a, b], of: None }).unwrap());
        assert_eq!(work_tasks(d, Nothing {}).unwrap().tasks.iter().map(|k| k.id).collect::<Vec<_>>(), [a, b]);
        // done: after those not done
        let mut one = work_tasks(d, Nothing {}).unwrap().tasks.remove(0);
        one.done = Some(5);
        assert_eq!(work_task_put(d, one).unwrap().next, None);
        assert_eq!(work_tasks(d, Nothing {}).unwrap().tasks.iter().map(|k| k.id).collect::<Vec<_>>(), [b, a]);
        assert!(work_task_del(d, OfId { id: b, back: None }).unwrap());
        assert_eq!(work_tasks(d, Nothing {}).unwrap().tasks.len(), 1);
        assert!(work_task_del(d, OfId { id: b, back: Some(true) }).unwrap());
        // a list goes with its tasks and comes back with them
        assert!(work_list_del(d, OfId { id: list, back: None }).unwrap());
        assert!(work_tasks(d, Nothing {}).unwrap().tasks.is_empty());
        assert!(work_list_del(d, OfId { id: list, back: Some(true) }).unwrap());
        assert_eq!(work_tasks(d, Nothing {}).unwrap().tasks.len(), 2);
    }

    #[test]
    fn a_task_that_repeats_leaves_its_next_one() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let id = work_task_put(d, Task { due: "2020-01-31".into(), rep: "month".into(), ..task("דוח חודשי") }).unwrap().id;
        let mut k = work_tasks(d, Nothing {}).unwrap().tasks.remove(0);
        k.done = Some(now());
        let next = work_task_put(d, k).unwrap().next.expect("a next task");
        let all = work_tasks(d, Nothing {}).unwrap().tasks;
        let n = all.iter().find(|k| k.id == next).unwrap();
        assert!(n.done.is_none() && n.rep == "month" && n.due.as_str() > "2026-01-01");
        assert_eq!(all.iter().find(|k| k.id == id).unwrap().rep, "");
        // the days themselves
        let rd = |s: &str| hcal::parse_iso(s).unwrap();
        assert_eq!(hcal::iso(next_day("month", rd("2026-01-31"))), "2026-02-28");
        assert_eq!(hcal::iso(next_day("year", rd("2024-02-29"))), "2025-02-28");
        assert_eq!(next_day("week", 100), 107);
        // 1 Tishrei 5787 → 1 Cheshvan, and 10 Adar 5787 (a plain year) → 10 Adar 5788 (plain too)
        let h = |y, m, d| hcal::fixed_from_hebrew(y, m, d);
        assert_eq!(next_day("hmonth", h(5787, 7, 1)), h(5787, 8, 1));
        assert_eq!(next_day("hmonth", h(5787, 6, 29)), h(5788, 7, 29));
        assert_eq!(next_day("hyear", h(5787, 12, 10)), h(5788, 12, 10));
        // Adar of a plain year is the second Adar of the leap year after it
        let (plain, leap) = (5789, 5790);
        assert!(!hcal::is_leap(plain) && hcal::is_leap(leap));
        assert_eq!(next_day("hyear", h(plain, 12, 10)), h(leap, 13, 10));
        assert_eq!(next_day("hyear", h(leap, 13, 10)), h(leap + 1, 12, 10));
    }

    #[test]
    fn a_seder_is_kept_by_a_mark_or_by_the_clock() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let job = work_job_put(d, Job { name: "הגהה".into(), ..serde_json::from_value(serde_json::json!({"name": ""})).unwrap() }).unwrap();
        // 2026-12-24 is a Thursday
        let a = work_seder_put(d, Seder { id: 0, name: "סדר א".into(), from: 540, to: 780, days: 0b0011111, job: 0, ord: 0, t: 0, skip: 0, remind: false }).unwrap();
        let b = work_seder_put(d, Seder { id: 0, name: "עבודה".into(), from: 840, to: 1080, days: 0b0011111, job, ord: 0, t: 0, skip: 0, remind: false }).unwrap();
        assert!(work_seder_put(d, Seder { id: 0, name: "x".into(), from: 600, to: 600, days: 1, job: 0, ord: 0, t: 0, skip: 0, remind: false }).is_err());
        assert!(work_seder_mark(d, Mark { id: a, day: "2026-12-24".into(), on: true }).unwrap());
        // two hours of work on the job that Thursday, 14:00 by a clock two hours ahead of UTC
        let start = (hcal::parse_iso("2026-12-24").unwrap() - EPOCH_RD) * DAY_MS + 12 * 3_600_000;
        open(d).unwrap().execute("INSERT INTO rec(job, start, end, off, t, mt) VALUES(?1,?2,?3,120,1,1)", params![job, start, start + 7_200_000]).unwrap();
        let rows = work_seders(d, OfDay { day: "2026-12-24".into(), israel: None }).unwrap();
        assert_eq!(rows.len(), 2);
        assert!(rows[0].on && rows[0].marked && rows[0].ms == 0);
        assert!(rows[1].on && !rows[1].marked && rows[1].ms == 7_200_000);
        // Friday and Shabbat before are not its days; the days before Thursday were not kept
        assert_eq!(rows[0].week, [0, 0, 1, 1, 1, 1, 2]);
        assert_eq!(rows[1].week, [0, 0, 1, 1, 1, 1, 2]);
        assert!(work_seder_mark(d, Mark { id: a, day: "2026-12-24".into(), on: false }).unwrap());
        assert!(!work_seders(d, OfDay { day: "2026-12-24".into(), israel: None }).unwrap()[0].marked);
        // a backup and back, into an empty place
        work_seder_mark(d, Mark { id: a, day: "2026-12-23".into(), on: true }).unwrap();
        work_task_put(d, Task { job, ..task("משימה") }).unwrap();
        let all = work_all(d, Nothing {}).unwrap();
        let t2 = tempfile::tempdir().unwrap();
        let n = work_import(t2.path(), all).unwrap();
        assert!(n >= 5, "{n}");
        let all2 = work_all(t2.path(), Nothing {}).unwrap();
        assert_eq!((all2.tasks.len(), all2.seders.len(), all2.marks.len()), (1, 2, 1));
        assert_eq!(all2.tasks[0].job, all2.jobs[0].id);
        // again: nothing twice
        assert_eq!(work_import(t2.path(), work_all(d, Nothing {}).unwrap()).unwrap(), 0);
        let _ = b;
    }

    #[test]
    fn a_seder_rests_on_the_days_it_is_set_to_and_a_festival_is_as_shabbat() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let seder = |name: &str, days: i64, skip: i64| work_seder_put(d, Seder { id: 0, name: name.into(), from: 540, to: 780, days, job: 0, ord: 0, t: 0, skip, remind: true }).unwrap();
        // Sunday to Friday: as it is, resting on eves, resting on the festival's middle days; and one of every day
        seder("רגיל", 0b0111111, 0);
        seder("בלי ערבים", 0b0111111, 1);
        seder("בלי חול המועד", 0b0111111, 2);
        seder("כל יום", 0b1111111, 3);
        let db = open(d).unwrap();
        // Pesach of 5787: the 15th of Nisan is Thursday, April 22nd 2027
        assert_eq!(hcal::hebrew_from_fixed(hcal::parse_iso("2027-04-22").unwrap()), (5787, 1, 15));
        let (first, last) = (hcal::parse_iso("2027-04-18").unwrap(), hcal::parse_iso("2027-04-30").unwrap());
        let all = Sedarim::of(&db, first, last, true).unwrap();
        let on = |day: &str| -> Vec<bool> { all.seders.iter().map(|s| all.its(s, hcal::parse_iso(day).unwrap())).collect() };
        assert_eq!(on("2027-04-20"), [true, true, true, true], "a plain Tuesday");
        assert_eq!(on("2027-04-21"), [true, false, true, false], "the eve of Pesach");
        assert_eq!(on("2027-04-22"), [false, false, false, true], "the festival is the seder's only when Shabbat is");
        assert_eq!(on("2027-04-23"), [true, false, false, false], "Friday of the middle days: an eve, too");
        assert_eq!(on("2027-04-25"), [true, true, false, false], "Sunday of the middle days");
        assert_eq!(on("2027-04-28"), [false, false, false, true], "the seventh day of Pesach");
        assert_eq!(on("2027-04-29"), [true, true, true, true]);
        // abroad the 23rd is a festival's second day
        let abroad = Sedarim::of(&db, first, last, false).unwrap();
        assert!(!abroad.its(&abroad.seders[0], hcal::parse_iso("2027-04-23").unwrap()));
        // the day's count, and what is kept of a seder (its reminder and its days of rest)
        assert_eq!(all.day(hcal::parse_iso("2027-04-20").unwrap()), (4, 0));
        work_seder_mark(d, Mark { id: all.seders[0].id, day: "2027-04-20".into(), on: true }).unwrap();
        assert_eq!(Sedarim::of(&db, first, last, true).unwrap().day(hcal::parse_iso("2027-04-20").unwrap()), (4, 1));
        let kept = seders_all(&db).unwrap();
        assert!(kept[3].remind && kept[3].skip == 3 && kept[0].skip == 0);
    }

    #[test]
    fn a_task_tells_the_time_the_clock_ran_on_it() {
        use crate::contract::run;
        use serde_json::json;
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let job = run(work_job_put, d, &json!({ "name": "ספר" })).unwrap().as_i64().unwrap();
        let a = work_task_put(d, Task { job, est: 90, ..task("הגהת פרק א") }).unwrap().id;
        let b = work_task_put(d, Task { job, ..task("אחרת") }).unwrap().id;
        // an hour on the task, half an hour on the job with no task, and a clock that runs on the task since ten minutes
        let at = now();
        for (start, end, task) in [(at - 5 * 3_600_000, Some(at - 4 * 3_600_000), a), (at - 3 * 3_600_000, Some(at - 3 * 3_600_000 + 1_800_000), 0)] {
            run(work_rec_put, d, &json!({ "job": job, "start": start, "end": end, "task": task })).unwrap();
        }
        run(work_start, d, &json!({ "job": job, "task": a, "at": at - 600_000 })).unwrap();
        let tasks = work_tasks(d, Nothing {}).unwrap().tasks;
        let of = |id: i64| tasks.iter().find(|k| k.id == id).unwrap();
        assert_eq!((of(a).est, of(b).est, of(b).ms), (90, 0, 0));
        assert!((of(a).ms - 4_200_000).abs() < 5_000, "{}", of(a).ms);
        assert_eq!(work_now(d, Nothing {}).unwrap().rec.unwrap().task, a);
        // a backup and back: the record is still the task's
        run(work_stop, d, &json!({})).unwrap();
        let t2 = tempfile::tempdir().unwrap();
        work_import(t2.path(), work_all(d, Nothing {}).unwrap()).unwrap();
        let there = work_tasks(t2.path(), Nothing {}).unwrap().tasks;
        let same = there.iter().find(|k| k.title == "הגהת פרק א").unwrap();
        assert_eq!(same.est, 90);
        assert!((same.ms - 4_200_000).abs() < 5_000, "{}", same.ms);
    }
}
