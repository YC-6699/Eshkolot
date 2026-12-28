//! The reports issued to clients: when a report of a client's hours goes out (a print, a PDF, an Excel file) the
//! tool notes for whom and for which days. Nothing is locked by it (the owner's decision, Dec 28 2026): a report
//! of days that are already in an issued one may be issued again, and the window only warns first, so the same
//! hours are not asked for twice by mistake.
use super::*;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkReport"))]
pub struct Report {
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    /// the client
    #[cfg_attr(test, ts(type = "number"))]
    pub job: i64,
    /// its days, "2026-12-01" … "2026-12-31", both inside
    pub from: String,
    pub to: String,
    /// the moment it was issued (ms)
    #[serde(default)]
    #[cfg_attr(test, ts(type = "number"))]
    pub t: i64,
}

#[derive(Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkReportsArgs"))]
pub(crate) struct ReportsArgs {
    /// only this client's (not sent = every report)
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    job: Option<i64>,
    /// only those that have a day in common with these days
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    from: Option<String>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    to: Option<String>,
}

pub(super) fn all(db: &Connection) -> Result<Vec<Report>> {
    let mut q = db.prepare("SELECT id, job, from_d, to_d, t FROM report WHERE gone IS NULL ORDER BY t DESC, id DESC")?;
    let rows = q.query_map([], |r| Ok(Report { id: r.get(0)?, job: r.get(1)?, from: r.get(2)?, to: r.get(3)?, t: r.get(4)? }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// The reports issued, the newest first.
pub(crate) fn work_reports(data: &Path, a: ReportsArgs) -> Result<Vec<Report>> {
    let mut rows = all(&open(data)?)?;
    if let Some(job) = a.job {
        rows.retain(|r| r.job == job);
    }
    if let (Some(from), Some(to)) = (a.from, a.to) {
        rows.retain(|r| r.from <= to && r.to >= from);
    }
    Ok(rows)
}

/// A report was issued → its number. The same client and days again only moves its moment to now.
pub(crate) fn work_report_put(data: &Path, r: Report) -> Result<i64> {
    let _g = writing();
    let db = open(data)?;
    let (Some(from), Some(to)) = (hcal::parse_iso(&r.from), hcal::parse_iso(&r.to)) else { bail!("תאריך לא תקין") };
    if from > to {
        bail!("תאריך לא תקין");
    }
    let at = now();
    let same: Option<i64> = db.query_row("SELECT id FROM report WHERE job=?1 AND from_d=?2 AND to_d=?3 AND gone IS NULL", params![r.job, r.from, r.to], |x| x.get(0)).optional()?;
    if let Some(id) = same {
        db.execute("UPDATE report SET t=?2 WHERE id=?1", params![id, at])?;
        return Ok(id);
    }
    db.execute("INSERT INTO report(job, from_d, to_d, t) VALUES(?1,?2,?3,?4)", params![r.job, r.from, r.to, at])?;
    Ok(db.last_insert_rowid())
}

/// The note of a report is taken out (it stays thirty days, for the undo), or brought back.
pub(crate) fn work_report_del(data: &Path, a: OfId) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let at = now();
    db.execute("DELETE FROM report WHERE gone IS NOT NULL AND gone < ?1", [at - KEEP_GONE_MS])?;
    let n = if a.back == Some(true) { db.execute("UPDATE report SET gone=NULL WHERE id=?1", [a.id])? } else { db.execute("UPDATE report SET gone=?2 WHERE id=?1 AND gone IS NULL", params![a.id, at])? };
    Ok(n > 0)
}

/// The reports of a backup are added, none twice: a report is known by its client and days.
pub(super) fn import(tx: &Connection, reports: &[Report], ids: &HashMap<i64, i64>, at: i64) -> Result<usize> {
    let mut added = 0;
    for r in reports {
        let Some(&job) = ids.get(&r.job) else { continue };
        let there: i64 = tx.query_row("SELECT count(*) FROM report WHERE job=?1 AND from_d=?2 AND to_d=?3 AND gone IS NULL", params![job, r.from, r.to], |x| x.get(0))?;
        if there == 0 {
            tx.execute("INSERT INTO report(job, from_d, to_d, t) VALUES(?1,?2,?3,?4)", params![job, r.from, r.to, if r.t > 0 { r.t } else { at }])?;
            added += 1;
        }
    }
    Ok(added)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::run;
    use serde_json::json;

    #[test]
    fn a_report_issued_is_noted_and_found_by_its_days() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let a = run(work_report_put, d, &json!({ "job": 3, "from": "2026-12-01", "to": "2026-12-31" })).unwrap().as_i64().unwrap();
        // the same client and days again: the same note
        assert_eq!(run(work_report_put, d, &json!({ "job": 3, "from": "2026-12-01", "to": "2026-12-31" })).unwrap().as_i64(), Some(a));
        run(work_report_put, d, &json!({ "job": 4, "from": "2026-12-01", "to": "2026-12-31" })).unwrap();
        assert!(run(work_report_put, d, &json!({ "job": 3, "from": "2026-12-31", "to": "2026-12-01" })).is_err());
        let of = |job: i64, from: &str, to: &str| work_reports(d, ReportsArgs { job: Some(job), from: Some(from.into()), to: Some(to.into()) }).unwrap().len();
        // a day in common is enough; days before or after are another matter
        assert_eq!((of(3, "2026-12-31", "2027-01-31"), of(3, "2027-01-01", "2027-01-31"), of(3, "2026-11-01", "2026-11-30"), of(5, "2026-12-01", "2026-12-31")), (1, 0, 0, 0));
        assert_eq!(work_reports(d, ReportsArgs::default()).unwrap().len(), 2);
        // taken out, and back
        assert!(run(work_report_del, d, &json!({ "id": a })).unwrap().as_bool().unwrap());
        assert_eq!(of(3, "2026-12-01", "2026-12-31"), 0);
        run(work_report_del, d, &json!({ "id": a, "back": true })).unwrap();
        assert_eq!(of(3, "2026-12-01", "2026-12-31"), 1);
    }
}
