//! The money of the work: what each client owes — the hours worked for him at their pay and the prices agreed for
//! whole jobs — against what he has paid. A payment is a day, a sum and a line, and it is the CLIENT's (the top of
//! the jobs' tree), whatever job it was written at. Nothing here is an invoice: it is the user's own account.
use super::*;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkPay"))]
pub struct Pay {
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    /// the client that paid (a job inside one is taken as its client)
    #[cfg_attr(test, ts(type = "number"))]
    pub job: i64,
    /// the day it was paid, "2026-12-24"
    pub day: String,
    pub amount: f64,
    #[serde(default)]
    pub note: String,
    /// true = an expense of the user's own (paper, a program, a sub-editor), not a payment received; its `job`
    /// is the client it was spent for, or 0 = for the work at large
    #[serde(default)]
    pub out: bool,
    /// how it was paid, in the user's words ("העברה בנקאית", "מזומן"), and the number of the receipt given for it
    #[serde(default)]
    pub how: String,
    #[serde(default)]
    pub receipt: String,
}

#[derive(Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkPaysArgs"))]
pub(crate) struct PaysArgs {
    /// only this client's (not sent = every payment)
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    job: Option<i64>,
    /// true = the expenses, not the payments received
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    out: Option<bool>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkCashArgs"))]
pub(crate) struct CashArgs {
    /// the days asked for, "2026-01-01" … "2026-12-31", both inside
    from: String,
    to: String,
}
/// The money that came in and went out in a stretch of days.
#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkCash"))]
pub struct Cash {
    /// the payments received, the expenses, and what is left of the one after the other
    pub paid: f64,
    pub costs: f64,
    pub left: f64,
    /// the same in every other money: [sign, received, spent]
    #[cfg_attr(test, ts(type = "[string, number, number][]"))]
    pub other: Vec<(String, f64, f64)>,
}
/// What was received and spent in the days asked for.
pub(crate) fn work_cash(data: &Path, a: CashArgs) -> Result<Cash> {
    let db = open(data)?;
    let tree = Tree::of(&db)?;
    let (mut paid, mut costs) = (0.0, 0.0);
    let mut other: Vec<(String, f64, f64)> = Vec::new();
    for p in pays_all(&db)?.iter().filter(|p| p.day >= a.from && p.day <= a.to) {
        let cur = tree.cur(p.job);
        let (got, spent) = if cur.is_empty() {
            (&mut paid, &mut costs)
        } else {
            let at = other.iter().position(|o| o.0 == cur).unwrap_or_else(|| {
                other.push((cur.to_string(), 0.0, 0.0));
                other.len() - 1
            });
            let o = &mut other[at];
            (&mut o.1, &mut o.2)
        };
        if p.out {
            *spent += p.amount;
        } else {
            *got += p.amount;
        }
    }
    Ok(Cash { paid, costs, left: paid - costs, other })
}

/// The account of one client.
#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkBalance"))]
pub struct Balance {
    /// the client
    #[cfg_attr(test, ts(type = "number"))]
    pub job: i64,
    /// the time worked for him (ms)
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
    /// what the hours earned at their pay
    pub hourly: f64,
    /// the prices agreed for whole jobs of his
    pub fixed: f64,
    /// what he has paid
    pub paid: f64,
    /// the VAT on what is due (hourly + fixed), to the agora, for a client whose account counts it (else 0),
    /// and its rate, percent
    pub vat: f64,
    pub vatp: f64,
    /// what is left to pay: hourly + fixed + vat − paid (below zero = he paid ahead)
    pub owed: f64,
    /// the day of his last payment ("" = none)
    pub last: String,
    /// the money all of it is in ("" = the shekel)
    pub cur: String,
}

fn pays_all(db: &Connection) -> Result<Vec<Pay>> {
    let mut q = db.prepare("SELECT id, job, day, amount, note, out, how, receipt FROM pay WHERE gone IS NULL ORDER BY day DESC, id DESC")?;
    let rows = q.query_map([], |r| Ok(Pay { id: r.get(0)?, job: r.get(1)?, day: r.get(2)?, amount: r.get(3)?, note: r.get(4)?, out: r.get(5)?, how: r.get(6)?, receipt: r.get(7)? }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}
/// The client a job is of: the top of its chain (itself when it is one, or when it is not known).
fn client(tree: &Tree, job: i64) -> i64 {
    tree.chain(job).last().map(|j| j.id).unwrap_or(job)
}

/// The payments, the newest first.
pub(crate) fn work_pays(data: &Path, a: PaysArgs) -> Result<Vec<Pay>> {
    let db = open(data)?;
    let mut all = pays_all(&db)?;
    let out = a.out == Some(true);
    all.retain(|p| p.out == out);
    if let Some(job) = a.job {
        all.retain(|p| p.job == job);
    }
    Ok(all)
}

/// A new payment (no `id`), or one changed → its number.
pub(crate) fn work_pay_put(data: &Path, mut p: Pay) -> Result<i64> {
    let _g = writing();
    let db = open(data)?;
    if !p.amount.is_finite() || p.amount == 0.0 {
        bail!("חסר סכום");
    }
    if hcal::parse_iso(&p.day).is_none() {
        bail!("תאריך לא תקין");
    }
    let tree = Tree::of(&db)?;
    if p.out && p.job == 0 {
        // an expense for the work at large
    } else if !tree.by.contains_key(&p.job) {
        bail!("הלקוח לא נמצא");
    } else {
        p.job = client(&tree, p.job);
    }
    let at = now();
    if p.id > 0 {
        if db.execute("UPDATE pay SET job=?2, day=?3, amount=?4, note=?5, out=?6, how=?7, receipt=?8 WHERE id=?1 AND gone IS NULL", params![p.id, p.job, p.day, p.amount, p.note.trim(), p.out, p.how.trim(), p.receipt.trim()])? == 0 {
            bail!("התשלום לא נמצא");
        }
        return Ok(p.id);
    }
    db.execute("INSERT INTO pay(job, day, amount, note, t, out, how, receipt) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)", params![p.job, p.day, p.amount, p.note.trim(), at, p.out, p.how.trim(), p.receipt.trim()])?;
    Ok(db.last_insert_rowid())
}

/// A payment is taken out (it stays thirty days, for the undo), or brought back.
pub(crate) fn work_pay_del(data: &Path, a: OfId) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let at = now();
    db.execute("DELETE FROM pay WHERE gone IS NOT NULL AND gone < ?1", [at - KEEP_GONE_MS])?;
    let n = if a.back == Some(true) { db.execute("UPDATE pay SET gone=NULL WHERE id=?1", [a.id])? } else { db.execute("UPDATE pay SET gone=?2 WHERE id=?1 AND gone IS NULL", params![a.id, at])? };
    Ok(n > 0)
}

/// Every client's account, the one that owes most first. A client with nothing worked, agreed or paid is left out.
pub(crate) fn work_money(data: &Path, _: Nothing) -> Result<Vec<Balance>> {
    let db = open(data)?;
    balances(&db, now())
}
fn slot(by: &mut BTreeMap<i64, Balance>, job: i64) -> &mut Balance {
    by.entry(job).or_insert(Balance { job, ms: 0, hourly: 0.0, fixed: 0.0, paid: 0.0, vat: 0.0, vatp: 0.0, owed: 0.0, last: String::new(), cur: String::new() })
}
fn balances(db: &Connection, at: i64) -> Result<Vec<Balance>> {
    let tree = Tree::of(db)?;
    let mut by: BTreeMap<i64, Balance> = BTreeMap::new();
    let mut q = db.prepare(&format!("SELECT {REC_COLS} FROM rec WHERE gone IS NULL"))?;
    for rec in q.query_map([], rec_row)?.collect::<rusqlite::Result<Vec<_>>>()? {
        let ms = rec.worked(at);
        let b = slot(&mut by, client(&tree, rec.job));
        b.ms += ms;
        b.hourly += tree.bill(rec.job, ms) as f64 / 3_600_000.0 * tree.rate(rec.job, rec.kind, &hcal::iso(day_of(rec.start, rec.off).0));
    }
    for (j, gone) in jobs_all(db)? {
        if let (false, Some(f)) = (gone, j.fixed) {
            slot(&mut by, client(&tree, j.id)).fixed += f;
        }
    }
    // the oldest first, so the last one written is the newest day
    for p in pays_all(db)?.into_iter().rev().filter(|p| !p.out) {
        let b = slot(&mut by, client(&tree, p.job));
        b.paid += p.amount;
        b.last = p.day;
    }
    let mut out: Vec<Balance> = by.into_values().filter(|b| b.ms > 0 || b.fixed != 0.0 || b.paid != 0.0).collect();
    for b in &mut out {
        b.cur = tree.cur(b.job).to_string();
        // VAT is the shekel's: a client who pays in another money has none
        b.vatp = if b.cur.is_empty() { tree.chain(b.job).last().map_or(0.0, |j| j.vat) } else { 0.0 };
        b.vat = ((b.hourly + b.fixed) * b.vatp).round() / 100.0;
        b.owed = b.hourly + b.fixed + b.vat - b.paid;
    }
    out.sort_by(|a, b| b.owed.total_cmp(&a.owed));
    Ok(out)
}

/// A job done for an agreed price against the same hours paid by the hour.
#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkQuote"))]
pub struct Quote {
    /// the agreed price
    pub fixed: f64,
    /// the time worked on the job and inside it (ms)
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
    /// what an hour of it came to: the price over the hours (0 while nothing was worked)
    pub hour: f64,
    /// what the same records would have earned by the hour — each at the pay it would have had with no agreed
    /// price — and the pay for an hour that this comes to (0 = no pay by the hour is set anywhere above the job)
    pub by_hour: f64,
    pub rate: f64,
    /// the money all of it is in ("" = the shekel)
    pub cur: String,
}
/// The account of a job with an agreed price → none when it has no such price.
pub(crate) fn work_quote(data: &Path, a: OfId) -> Result<Option<Quote>> {
    let db = open(data)?;
    let tree = Tree::of(&db)?;
    let Some(fixed) = tree.by.get(&a.id).and_then(|j| j.fixed) else { return Ok(None) };
    let at = now();
    let (mut ms, mut by_hour) = (0i64, 0.0);
    let mut q = db.prepare(&format!("SELECT {REC_COLS} FROM rec WHERE gone IS NULL"))?;
    for rec in q.query_map([], rec_row)?.collect::<rusqlite::Result<Vec<_>>>()? {
        if !tree.inside(rec.job, a.id) {
            continue;
        }
        let worked = rec.worked(at);
        ms += worked;
        by_hour += tree.bill(rec.job, worked) as f64 / 3_600_000.0 * tree.rate_free(rec.job, rec.kind, &hcal::iso(day_of(rec.start, rec.off).0));
    }
    let hours = ms as f64 / 3_600_000.0;
    Ok(Some(Quote { fixed, ms, hour: if ms > 0 { fixed / hours } else { 0.0 }, by_hour, rate: if ms > 0 { by_hour / hours } else { 0.0 }, cur: tree.cur(a.id).to_string() }))
}

/// The payments of a backup are added, none twice: a payment is known by its client, day, sum and line.
pub(super) fn import(tx: &Connection, pays: &[Pay], ids: &HashMap<i64, i64>, at: i64) -> Result<usize> {
    let mut added = 0;
    for p in pays {
        let job = match ids.get(&p.job) {
            Some(&j) => j,
            None if p.out && p.job == 0 => 0,
            None => continue,
        };
        let there: i64 = tx.query_row("SELECT count(*) FROM pay WHERE job=?1 AND day=?2 AND amount=?3 AND note=?4 AND out=?5 AND gone IS NULL", params![job, p.day, p.amount, p.note, p.out], |x| x.get(0))?;
        if there == 0 {
            tx.execute("INSERT INTO pay(job, day, amount, note, t, out, how, receipt) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)", params![job, p.day, p.amount, p.note, at, p.out, p.how, p.receipt])?;
            added += 1;
        }
    }
    Ok(added)
}
pub(super) fn all(db: &Connection) -> Result<Vec<Pay>> {
    pays_all(db)
}
