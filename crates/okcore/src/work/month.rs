//! The month's board: every day of a civil month as a square — its Hebrew day, whether it is a day of work (by
//! the weekdays the user works on; never Shabbat or a festival), and what was worked on it — and the month's
//! forecast: the pace of the working days that passed, carried over the working days that are left, against the
//! month's goal when there is one.
use super::*;

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkMonthArgs"))]
pub(crate) struct MonthArgs {
    /// "2026-12"
    month: String,
    /// today by the user's clock, "2026-12-24"
    today: String,
    /// the weekdays the user works on, 0 = Sunday … 5 = Friday (not sent = Sunday to Thursday)
    #[serde(default, deserialize_with = "lenient::uints")]
    #[cfg_attr(test, ts(optional = nullable))]
    days: Option<Vec<u64>>,
    /// in the land of Israel (so when none is said): the festivals' second days
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    israel: Option<bool>,
    /// a day, "2026-12-24": the board is of the HEBREW month that day is in (the user's choice), not of `month`
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    heb: Option<String>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkMonthDay"))]
pub struct Cell {
    /// "2026-12-24"
    pub day: String,
    /// the day of the civil month, 1 … 31
    #[cfg_attr(test, ts(type = "number"))]
    pub d: i64,
    /// the day of the Hebrew month in letters, "י"ד", and the month's name where it begins (and at the first square)
    pub hd: String,
    pub hm: String,
    /// the civil month's name where it begins (and at the first square): for a board of a Hebrew month
    pub gm: &'static str,
    /// the sedarim of the day's order that hold on the day, and how many of them were kept
    #[cfg_attr(test, ts(type = "[number, number]"))]
    pub sd: (i64, i64),
    /// 0 = Sunday … 6 = Shabbat
    #[cfg_attr(test, ts(type = "number"))]
    pub dow: i64,
    /// "work" a day the user works on, "rest" one he does not, "yt" Shabbat or a festival
    pub kind: &'static str,
    /// what the calendar says of the day (a festival, a fast, Rosh Chodesh), "" = nothing
    pub note: String,
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
    pub pay: f64,
    /// the day's time by job: [job, ms], the longest first
    #[cfg_attr(test, ts(type = "[number, number][]"))]
    pub by: Vec<(i64, i64)>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkMonth"))]
pub struct Month {
    /// the month's first and last day, "2026-12-01", and its name: "דצמבר 2026", or "טבת תשפ"ז" for a Hebrew one
    pub from: String,
    pub to: String,
    pub title: String,
    /// the months of the other calendar it runs over: "כסלו – טבת תשפ"ז" / "דצמבר 2026 – ינואר 2027"
    pub heb: String,
    /// the sedarim of the days that passed (today among them): how many held, how many were kept
    #[cfg_attr(test, ts(type = "[number, number]"))]
    pub sd: (i64, i64),
    pub cells: Vec<Cell>,
    #[cfg_attr(test, ts(type = "number"))]
    pub ms: i64,
    pub pay: f64,
    #[cfg_attr(test, ts(type = "[string, number][]"))]
    pub other: Vec<(String, f64)>,
    /// the days that have work in them
    #[cfg_attr(test, ts(type = "number"))]
    pub worked: i64,
    /// the month's working days: all, those that passed (today is one of them once it has work), those left
    #[cfg_attr(test, ts(type = "number"))]
    pub all: i64,
    #[cfg_attr(test, ts(type = "number"))]
    pub passed: i64,
    #[cfg_attr(test, ts(type = "number"))]
    pub left: i64,
    /// the time worked for a working day that passed (ms; 0 = none passed)
    #[cfg_attr(test, ts(type = "number"))]
    pub pace: i64,
    /// where the month ends at that pace (ms): what was worked + the pace over the days left
    #[cfg_attr(test, ts(type = "number"))]
    pub forecast: i64,
    /// the month's goal for all the work (ms), when there is one, and what each day left needs to reach it
    #[cfg_attr(test, ts(type = "number | null"))]
    pub goal: Option<i64>,
    #[cfg_attr(test, ts(type = "number | null"))]
    pub need: Option<i64>,
}

pub(crate) fn work_month(data: &Path, a: MonthArgs) -> Result<Month> {
    month(&open(data)?, &a, now())
}

fn month(db: &Connection, a: &MonthArgs, at: i64) -> Result<Month> {
    let Some(today) = hcal::parse_iso(&a.today) else { bail!("תאריך לא תקין") };
    let hebrew = a.heb.as_deref().map(hcal::parse_iso);
    let (first, last) = match hebrew {
        Some(Some(day)) => hebrew_month(day),
        Some(None) => bail!("תאריך לא תקין"),
        None => {
            let Some(first) = hcal::parse_iso(&format!("{}-01", a.month)) else { bail!("תאריך לא תקין") };
            let (gy, gm, _) = hcal::greg_from_fixed(first);
            (first, hcal::greg_month_len(gy, gm) + first - 1)
        }
    };
    let hebrew = hebrew.is_some();
    let works: Vec<i64> = match &a.days {
        Some(v) => v.iter().map(|d| *d as i64).filter(|d| (0..6).contains(d)).collect(),
        None => (0..5).collect(),
    };
    let found = days(db, &DaysArgs { from: hcal::iso(first), to: hcal::iso(last), job: None, q: None, kind: None, lean: Some(true) }, at)?;
    let by_day: HashMap<&str, &Day> = found.days.iter().map(|d| (d.day.as_str(), d)).collect();
    let sedarim = tasks::Sedarim::of(db, first, last, a.israel.unwrap_or(true))?;
    let mut sd_all = (0, 0);
    let opts = hcal::Opts { plain_day: false, israel: a.israel.unwrap_or(true), ashkenaz: false, learn: Vec::new(), events: Vec::new(), hide: Vec::new(), walled: false };
    let mut yc = hcal::holidays::YearCache::default();

    let mut cells = Vec::with_capacity(31);
    let (mut all, mut passed, mut left, mut worked, mut done) = (0, 0, 0, 0, 0i64);
    for rd in first..=last {
        let (hy, hm, hd) = hcal::hebrew_from_fixed(rd);
        let dow = hcal::dow(rd);
        let items = yc.items(rd, &opts);
        let holy = dow == 6 || items.iter().any(|(_, k)| *k == "yt");
        let kind = if holy {
            "yt"
        } else if works.contains(&dow) {
            "work"
        } else {
            "rest"
        };
        let iso = hcal::iso(rd);
        let got = by_day.get(iso.as_str());
        let ms = got.map_or(0, |d| d.ms);
        if ms > 0 {
            worked += 1;
        }
        if kind == "work" {
            all += 1;
            // today counts as passed once something was worked on it; until then the whole of it is still ahead
            if rd < today || (rd == today && ms > 0) {
                passed += 1;
                done += ms;
            } else {
                left += 1;
            }
        }
        let sd = sedarim.day(rd);
        if rd <= today {
            sd_all = (sd_all.0 + sd.0, sd_all.1 + sd.1);
        }
        let (_, gm, gd) = hcal::greg_from_fixed(rd);
        cells.push(Cell {
            day: iso,
            d: gd,
            gm: if gd == 1 || rd == first { hcal::GREG_MONTHS[(gm - 1) as usize] } else { "" },
            sd,
            hd: hcal::day_label(hd),
            hm: if hd == 1 || rd == first { hcal::month_name(hy, hm).to_string() } else { String::new() },
            dow,
            kind,
            note: items.iter().find(|(_, k)| *k != "shabbat").map(|(t, _)| t.clone()).unwrap_or_default(),
            ms,
            pay: got.map_or(0.0, |d| d.pay),
            by: got.map(|d| d.by.clone()).unwrap_or_default(),
        });
    }
    let (title, heb) = if hebrew { (hebrew_span(first, first), civil_span(first, last)) } else { (civil_span(first, first), hebrew_span(first, last)) };
    // the pace is of the working days only: an hour worked on a day of rest is in the month's sum, not in its pace
    let pace = if passed > 0 { done / passed } else { 0 };
    let forecast = found.ms + pace * left;
    let goal: Option<i64> = db.query_row("SELECT mins FROM goal WHERE per = 'month' AND job = 0 ORDER BY id LIMIT 1", [], |r| r.get::<_, i64>(0)).optional()?.map(|m| m * 60_000);
    let need = goal.and_then(|g| (left > 0 && g > found.ms).then(|| (g - found.ms) / left));
    Ok(Month { from: hcal::iso(first), to: hcal::iso(last), title, heb, sd: sd_all, cells, ms: found.ms, pay: found.pay, other: found.other.clone(), worked, all, passed, left, pace, forecast, goal, need })
}

/// The first and the last day of the Hebrew month a day is in.
fn hebrew_month(day: i64) -> (i64, i64) {
    let (y, m, _) = hcal::hebrew_from_fixed(day);
    let first = hcal::fixed_from_hebrew(y, m, 1);
    (first, first + hcal::month_len(y, m) - 1)
}
/// The Hebrew months two days are in: "טבת תשפ"ז", "כסלו – טבת תשפ"ז", "אלול תשפ"ו – תשרי תשפ"ז".
fn hebrew_span(first: i64, last: i64) -> String {
    let (y1, m1, _) = hcal::hebrew_from_fixed(first);
    let (y2, m2, _) = hcal::hebrew_from_fixed(last);
    if (y1, m1) == (y2, m2) {
        format!("{} {}", hcal::month_name(y1, m1), hcal::year_label(y1, false))
    } else if y1 == y2 {
        format!("{} – {} {}", hcal::month_name(y1, m1), hcal::month_name(y2, m2), hcal::year_label(y2, false))
    } else {
        format!("{} {} – {} {}", hcal::month_name(y1, m1), hcal::year_label(y1, false), hcal::month_name(y2, m2), hcal::year_label(y2, false))
    }
}
/// The civil months two days are in: "דצמבר 2026", "נובמבר – דצמבר 2026", "דצמבר 2026 – ינואר 2027".
fn civil_span(first: i64, last: i64) -> String {
    let (y1, m1, _) = hcal::greg_from_fixed(first);
    let (y2, m2, _) = hcal::greg_from_fixed(last);
    let name = |m: i64| hcal::GREG_MONTHS[(m - 1) as usize];
    if (y1, m1) == (y2, m2) {
        format!("{} {y1}", name(m1))
    } else if y1 == y2 {
        format!("{} – {} {y2}", name(m1), name(m2))
    } else {
        format!("{} {y1} – {} {y2}", name(m1), name(m2))
    }
}

/// A stretch of days with its name.
#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkSpan"))]
pub struct Span {
    pub from: String,
    pub to: String,
    pub name: String,
}
/// The Hebrew month a day is in, and its year month by month: for the journal, the board and the charts of a
/// user who counts by Hebrew months.
#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkHebMonth"))]
pub struct HebMonth {
    /// the month: its days, "טבת תשפ"ז"
    pub month: Span,
    /// the year, Tishrei to Elul: its days, "תשפ"ז"
    pub year: Span,
    /// the year's months in their order, each with its days and its name alone
    pub months: Vec<Span>,
    /// the month before and the month after (the arrows), and the same of the year
    pub prev: String,
    pub next: String,
    pub prev_year: String,
    pub next_year: String,
}
/// The Hebrew month of a day ("2026-12-24"), and its year.
pub(crate) fn work_hmonth(_: &Path, a: tasks::OfDay) -> Result<HebMonth> {
    let Some(day) = hcal::parse_iso(a.day()) else { bail!("תאריך לא תקין") };
    let (y, _, _) = hcal::hebrew_from_fixed(day);
    let (first, last) = hebrew_month(day);
    let span = |from: i64, to: i64, name: String| Span { from: hcal::iso(from), to: hcal::iso(to), name };
    let (y_first, y_last) = (hcal::new_year(y), hcal::new_year(y + 1) - 1);
    let months = hcal::months_of(y)
        .into_iter()
        .map(|m| {
            let f = hcal::fixed_from_hebrew(y, m, 1);
            span(f, f + hcal::month_len(y, m) - 1, hcal::month_name(y, m).to_string())
        })
        .collect();
    Ok(HebMonth {
        month: span(first, last, hebrew_span(first, first)),
        year: span(y_first, y_last, hcal::year_label(y, false)),
        months,
        prev: hcal::iso(first - 1),
        next: hcal::iso(last + 1),
        prev_year: hcal::iso(y_first - 1),
        next_year: hcal::iso(y_last + 1),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_months_board_has_its_days_their_kinds_and_the_forecast() {
        use crate::contract::run;
        use serde_json::json;
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let job = run(work_job_put, d, &json!({ "name": "ספר", "rate": 100 })).unwrap().as_i64().unwrap();
        let h = 3_600_000;
        // December 2026: the 1st is a Tuesday. Two hours on the 1st, four on the 2nd, and one on Friday the 4th.
        let d1 = (hcal::fixed_from_greg(2026, 12, 1) - EPOCH_RD) * DAY_MS;
        for (day, hours) in [(0, 2), (1, 4), (3, 1)] {
            let start = d1 + day * DAY_MS + 8 * h;
            run(work_rec_put, d, &json!({ "job": job, "start": start, "end": start + hours * h, "off": 120 })).unwrap();
        }
        let db = open(d).unwrap();
        db.execute("INSERT INTO goal (per, job, mins, t) VALUES ('month', 0, 60 * 60, 0)", []).unwrap();
        let a = MonthArgs { month: "2026-12".into(), today: "2026-12-07".into(), days: None, israel: None, heb: None };
        let m = month(&db, &a, d1 + 6 * DAY_MS).unwrap();
        assert_eq!(m.cells.len(), 31);
        assert_eq!((m.cells[0].d, m.cells[0].dow, m.cells[0].kind, m.cells[0].ms), (1, 2, "work", 2 * h));
        assert_eq!(m.cells[0].hm, "כסלו");
        // Friday is a day of rest by the usual week, Shabbat is holy
        assert_eq!((m.cells[3].kind, m.cells[4].kind), ("rest", "yt"));
        // Rosh Chodesh Tevet begins a Hebrew month inside the civil one
        assert!(m.cells.iter().any(|c| c.hm == "טבת"));
        assert_eq!(m.heb, "כסלו – טבת תשפ\"ז");
        assert_eq!((m.from.as_str(), m.to.as_str(), m.title.as_str()), ("2026-12-01", "2026-12-31", "דצמבר 2026"));
        // 23 working days (Sunday to Thursday); Tuesday to Thursday and Sunday passed, Monday the 7th has no work yet
        assert_eq!((m.all, m.passed, m.left, m.worked), (23, 4, 19, 3));
        assert_eq!(m.ms, 7 * h);
        // the pace: six hours of working days over four of them; Friday's hour is in the sum only
        assert_eq!(m.pace, 6 * h / 4);
        assert_eq!(m.forecast, 7 * h + 19 * (6 * h / 4));
        assert_eq!((m.goal, m.need), (Some(60 * h), Some(53 * h / 19)));
        // a user who also works on Fridays
        let a = MonthArgs { days: Some(vec![0, 1, 2, 3, 4, 5]), ..a };
        let m = month(&db, &a, d1 + 6 * DAY_MS).unwrap();
        assert_eq!((m.cells[3].kind, m.all, m.passed), ("work", 27, 5));

        // the same as a board of the Hebrew month the 15th of December is in: Tevet 5787, the 11th of December to the 8th of January
        let a = MonthArgs { heb: Some("2026-12-15".into()), ..a };
        let m = month(&db, &a, d1 + 6 * DAY_MS).unwrap();
        assert_eq!((m.from.as_str(), m.to.as_str(), m.title.as_str(), m.heb.as_str()), ("2026-12-11", "2027-01-08", "טבת תשפ\"ז", "דצמבר 2026 – ינואר 2027"));
        assert_eq!((m.cells.len(), m.cells[0].d, m.cells[0].gm, m.cells[0].hd.as_str()), (29, 11, "דצמבר", "א'"));
        assert!(m.cells.iter().any(|c| c.gm == "ינואר" && c.d == 1));
        assert_eq!(m.ms, 0);
    }

    #[test]
    fn a_hebrew_month_and_its_year() {
        let h = work_hmonth(Path::new(""), crate::contract::args(serde_json::json!({ "day": "2026-12-15" }))).unwrap();
        assert_eq!(h.month, Span { from: "2026-12-11".into(), to: "2027-01-08".into(), name: "טבת תשפ\"ז".into() });
        assert_eq!((h.prev.as_str(), h.next.as_str()), ("2026-12-10", "2027-01-09"));
        // 5787 is a leap year: thirteen months, from Tishrei (September 12th 2026) to Elul, with two Adars
        assert_eq!((h.months.len(), h.months[0].name.as_str(), h.months[0].from.as_str(), h.months[12].name.as_str()), (13, "תשרי", "2026-09-12", "אלול"));
        assert_eq!((h.months[5].name.as_str(), h.months[6].name.as_str()), ("אדר א'", "אדר ב'"));
        assert_eq!((h.year.from.as_str(), h.year.name.as_str()), ("2026-09-12", "תשפ\"ז"));
        assert_eq!(h.months[12].to, h.year.to);
        // the day after the year's end is in the next year
        let n = work_hmonth(Path::new(""), crate::contract::args(serde_json::json!({ "day": h.next_year }))).unwrap();
        assert_eq!(n.months[0].from, h.next_year);
    }
}
