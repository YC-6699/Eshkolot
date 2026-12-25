//! What the small calendar that comes up from the taskbar's date shows (the owner's request, Dec 24 2026: a clean
//! little calendar that pops out of the date, as the clock's own does): a Hebrew month as a grid of weeks, and the
//! chosen day in short — its date in both calendars, what falls on it, the portion and the times the user chose.
//! Drawn by Windows itself in the date's helper (src-tauri/src/cal_flyout.rs); everything it says comes from here.
use super::*;

/// The settings the small calendar follows, the same the calendar tool keeps (sent to the helper in tray.json)
#[derive(Clone, Debug, PartialEq)]
pub struct Cfg {
    pub israel: bool,
    pub ashkenaz: bool,
    /// latitude, longitude, height in metres
    pub place: Option<(f64, f64, f64)>,
    /// the place's name, said under the times
    pub place_name: String,
    /// the times shown, by their ids (zmanim.rs), in the order of the day
    pub zm: Vec<String>,
    /// the times of the end of Shabbat and festival shown on that day
    pub shab_end: Vec<String>,
    /// minutes before sunset for the candles
    pub candles: i64,
    /// the user's own days (yahrzeits, birthdays …), as the calendar tool keeps them
    pub events: Vec<Value>,
}

impl Default for Cfg {
    fn default() -> Cfg {
        Cfg {
            israel: true,
            ashkenaz: false,
            place: None,
            place_name: String::new(),
            zm: ["netz", "shma_gra", "shkia", "tzeit85"].map(String::from).to_vec(),
            shab_end: ["tzeit85", "rt72"].map(String::from).to_vec(),
            candles: 30,
            events: vec![],
        }
    }
}

impl Cfg {
    fn opts(&self) -> Opts {
        Opts { israel: self.israel, ashkenaz: self.ashkenaz, learn: vec![], events: self.events.clone() }
    }
}

/// A day's square: its R.D., its Hebrew day in letters, its civil day, and what kind of day it is
#[derive(Clone, Debug, PartialEq)]
pub struct Cell {
    pub rd: i64,
    pub hd: String,
    pub gd: i64,
    /// of the month shown (the days before and after it are drawn faint)
    pub inside: bool,
    pub shabbat: bool,
    /// a festival (yom tov), the shown as the Shabbat is
    pub yt: bool,
    /// chol hamoed, a fast, Rosh Chodesh, Chanuka, Purim, a day of the user's own …: a small mark
    pub mark: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Month {
    /// a civil month (the calendar shown by the civil months), else a Hebrew one
    pub civil: bool,
    /// the year and the month: Hebrew from Nisan = 1, or civil from January = 1
    pub y: i64,
    pub m: i64,
    /// "טבת תשפ״ז" / "דצמבר 2026"
    pub title: String,
    /// the months of the other calendar it falls in: "דצמבר 2026 – ינואר 2027" / "כסלו – טבת תשפ״ז"
    pub greg: String,
    /// six whole weeks, Sunday first
    pub cells: Vec<Cell>,
}

/// Six whole weeks from the Sunday on or before `start`, the days start..start+len inside
fn weeks(start: i64, len: i64, cfg: &Cfg) -> Vec<Cell> {
    let o = cfg.opts();
    let mut yc = holidays::YearCache::default();
    let first = on_or_before(0, start);
    // always six weeks, so the small window keeps its height from month to month
    let last = first + 41;
    (first..=last)
        .map(|rd| {
            let (_, _, d) = hebrew_from_fixed(rd);
            let (_, _, gd) = greg_from_fixed(rd);
            let items = yc.items(rd, &o);
            let yt = items.iter().any(|(_, k)| *k == "yt");
            let mark = !yt && (items.iter().any(|(_, k)| matches!(*k, "chol" | "fast" | "rc" | "minor")) || !holidays::personal(rd, &o.events).is_empty());
            Cell { rd, hd: day_label(d), gd, inside: (start..start + len).contains(&rd), shabbat: dow(rd) == 6, yt, mark }
        })
        .collect()
}

/// The Hebrew month y/m as six whole weeks
pub fn month(y: i64, m: i64, cfg: &Cfg) -> Month {
    let start = fixed_from_hebrew(y, m, 1);
    let len = month_len(y, m);
    let cells = weeks(start, len, cfg);
    let (gy1, gm1, _) = greg_from_fixed(start);
    let (gy2, gm2, _) = greg_from_fixed(start + len - 1);
    let gname = |y: i64, m: i64| format!("{} {}", GREG_MONTHS[(m - 1) as usize], y);
    let greg = if (gy1, gm1) == (gy2, gm2) {
        gname(gy1, gm1)
    } else if gy1 == gy2 {
        format!("{} – {}", GREG_MONTHS[(gm1 - 1) as usize], gname(gy2, gm2))
    } else {
        format!("{} – {}", gname(gy1, gm1), gname(gy2, gm2))
    };
    Month { civil: false, y, m, title: format!("{} {}", month_name(y, m), year_label(y, false)), greg, cells }
}

/// The civil month y/m (January = 1) as six whole weeks
pub fn month_civil(y: i64, m: i64, cfg: &Cfg) -> Month {
    let start = fixed_from_greg(y, m, 1);
    let next = if m == 12 { fixed_from_greg(y + 1, 1, 1) } else { fixed_from_greg(y, m + 1, 1) };
    let cells = weeks(start, next - start, cfg);
    let (hy1, hm1, _) = hebrew_from_fixed(start);
    let (hy2, hm2, _) = hebrew_from_fixed(next - 1);
    let heb = if hy1 == hy2 {
        format!("{} – {} {}", month_name(hy1, hm1), month_name(hy2, hm2), year_label(hy2, false))
    } else {
        format!("{} {} – {} {}", month_name(hy1, hm1), year_label(hy1, false), month_name(hy2, hm2), year_label(hy2, false))
    };
    Month { civil: true, y, m, title: format!("{} {}", GREG_MONTHS[(m - 1) as usize], y), greg: heb, cells }
}

/// The month of the day rd, Hebrew or civil
pub fn month_of(rd: i64, civil: bool, cfg: &Cfg) -> Month {
    if civil {
        let (y, m, _) = greg_from_fixed(rd);
        month_civil(y, m, cfg)
    } else {
        let (y, m, _) = hebrew_from_fixed(rd);
        month(y, m, cfg)
    }
}

/// The month before (-1) or after (+1) the month shown, of the same calendar
pub fn step_month(mo: &Month, by: i64, cfg: &Cfg) -> Month {
    if mo.civil {
        let n = mo.y * 12 + (mo.m - 1) + by.signum();
        month_civil(n.div_euclid(12), n.rem_euclid(12) + 1, cfg)
    } else {
        let (y, m) = step(mo.y, mo.m, by);
        month(y, m, cfg)
    }
}

/// The month before (-1) or after (+1) y/m
pub fn step(y: i64, m: i64, by: i64) -> (i64, i64) {
    let start = fixed_from_hebrew(y, m, 1);
    let rd = if by < 0 { start - 1 } else { start + month_len(y, m) };
    let (y, m, _) = hebrew_from_fixed(rd);
    (y, m)
}

/// A time of the day: its name and its moment (ms since 1970, UTC); `hi` = the candles or the end of Shabbat
#[derive(Clone, Debug, PartialEq)]
pub struct Time {
    pub name: String,
    pub t: i64,
    pub hi: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Day {
    /// "יום חמישי, ד׳ טבת ה׳תשפ״ז"
    pub full: String,
    /// the same in its parts: "יום חמישי", "ד׳ בטבת תשפ״ז"
    pub weekday: String,
    pub date: String,
    /// "24 בדצמבר 2026"
    pub greg: String,
    /// the festivals and fasts of the day, and the user's own days
    pub items: Vec<String>,
    /// what else is known of it (the molad, the tekufa, ותן טל ומטר …)
    pub notes: Vec<String>,
    /// "פרשת ויחי" (the Shabbat's own, or the week's)
    pub parasha: Option<String>,
    /// the times chosen, with the candles and the end of Shabbat, in the order of the day
    pub times: Vec<Time>,
    /// sunrise and sunset, whatever times were chosen
    pub sun: Option<(i64, i64)>,
}

const RD_1970: i64 = 719163;

/// The day rd in short
pub fn day(rd: i64, cfg: &Cfg) -> Day {
    let o = cfg.opts();
    let mut yc = holidays::YearCache::default();
    let (y, m, d) = hebrew_from_fixed(rd);
    let (gy, gm, gd) = greg_from_fixed(rd);
    let items: Vec<(String, &str)> = yc.items(rd, &o);
    let parasha = if dow(rd) == 6 { parasha::of(rd, cfg.israel) } else { parasha::of_week(rd, cfg.israel) }.map(|p| format!("פרשת {p}"));
    let mut times = vec![];
    let mut sun = None;
    if let Some((lat, lon, elev)) = cfg.place {
        let list = zmanim::times(rd, &zmanim::Place { lat, lon, elev });
        let base = (rd - RD_1970) as f64 * 86400000.0;
        let at = |m: f64| (base + m * 60000.0).round() as i64;
        let get = |id: &str| list.iter().find(|x| x.0 == id);
        if let (Some((_, _, _, Some(a))), Some((_, _, _, Some(b)))) = (get("netz"), get("shkia")) {
            sun = Some((at(*a), at(*b)));
        }
        for id in &cfg.zm {
            if let Some((_, _, name, Some(t))) = get(id) {
                times.push(Time { name: short_name(name), t: at(*t), hi: false });
            }
        }
        // the candles on the eve of Shabbat or of a festival, the end of Shabbat or of a festival after it
        let mut holy = |rd: i64| dow(rd) == 6 || yc.items(rd, &o).iter().any(|(_, k)| *k == "yt");
        if holy(rd + 1) && !holy(rd) {
            if let Some((_, _, _, Some(s))) = get("shkia") {
                times.push(Time { name: "הדלקת נרות".into(), t: at(*s - cfg.candles as f64), hi: true });
            }
        }
        if holy(rd) && !holy(rd + 1) {
            let w = if dow(rd) == 6 { "השבת" } else { "החג" };
            for id in &cfg.shab_end {
                if let Some((_, _, name, Some(t))) = get(id) {
                    let what = name.trim_start_matches("צאת הכוכבים").trim().trim_start_matches('(').trim_end_matches(')').to_string();
                    times.push(Time { name: if what.is_empty() { format!("צאת {w}") } else { format!("צאת {w} – {what}") }, t: at(*t), hi: true });
                }
            }
        }
        times.sort_by_key(|x| x.t);
    }
    let (notes, items): (Vec<_>, Vec<_>) = items.into_iter().partition(|(_, k)| *k == "info");
    let mine = holidays::personal(rd, &o.events).into_iter().filter_map(|e| e.get("t").and_then(|t| t.as_str()).map(String::from));
    Day {
        weekday: format!("יום {}", DAY_NAMES[dow(rd) as usize]),
        date: format!("{} ב{} {}", day_label(d), month_name(y, m), year_label(y, false)),
        full: format!("יום {}, {} {} {}", DAY_NAMES[dow(rd) as usize], day_label(d), month_name(y, m), year_label(y, true)),
        greg: format!("{} ב{} {}", gd, GREG_MONTHS[(gm - 1) as usize], gy),
        items: items.into_iter().map(|(t, _)| t).chain(mine).collect(),
        notes: notes.into_iter().map(|(t, _)| t).collect(),
        parasha,
        times,
        sun,
    }
}

/// The next of the chosen times after the moment `now` (ms since 1970), on the civil day `civil` or the one after it
pub fn next_time(civil: i64, now: i64, cfg: &Cfg) -> Option<Time> {
    [civil, civil + 1].iter().find_map(|rd| day(*rd, cfg).times.into_iter().find(|t| t.t >= now))
}

/// A year's months, in the order of the year: the month's number, its name, and the other calendar's months in it
pub fn year_months(y: i64, civil: bool) -> Vec<(i64, String, String)> {
    if civil {
        return (1..=12)
            .map(|m| {
                let (hy1, a, _) = hebrew_from_fixed(fixed_from_greg(y, m, 1));
                let (hy2, b, _) = hebrew_from_fixed(fixed_from_greg(y, m, greg_month_len(y, m)));
                (m, GREG_MONTHS[(m - 1) as usize].to_string(), if (hy1, a) == (hy2, b) { month_name(hy1, a).to_string() } else { format!("{} – {}", month_name(hy1, a), month_name(hy2, b)) })
            })
            .collect();
    }
    let last = if is_leap(y) { 13 } else { 12 };
    (TISHREI..=last)
        .chain(1..=ELUL)
        .map(|m| {
            let start = fixed_from_hebrew(y, m, 1);
            let (_, a, _) = greg_from_fixed(start);
            let (_, b, _) = greg_from_fixed(start + month_len(y, m) - 1);
            let g = |m: i64| GREG_MONTHS[(m - 1) as usize];
            (m, month_name(y, m).to_string(), if a == b { g(a).to_string() } else { format!("{} – {}", g(a), g(b)) })
        })
        .collect()
}

/// The name of a time, without the long reasons in brackets that the settings' list needs ("הנץ החמה (מישורי)" →
/// "הנץ החמה"); an opinion said after a dash stays ("סוף זמן קריאת שמע – גר״א")
fn short_name(n: &str) -> String {
    match n.find(" (") {
        Some(i) if !n[..i].contains('–') || n[..i].ends_with('א') => n[..i].to_string(),
        _ => n.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_month_is_whole_weeks_with_its_days_marked() {
        let cfg = Cfg::default();
        // Tishrei 5787: Rosh Hashana on Shabbat 12 Sep 2026
        let mo = month(5787, TISHREI, &cfg);
        assert_eq!(mo.title, "תשרי תשפ״ז");
        assert_eq!(mo.greg, "ספטמבר – אוקטובר 2026");
        assert_eq!(mo.cells.len(), 42);
        assert_eq!(dow(mo.cells[0].rd), 0);
        let first = mo.cells.iter().find(|c| c.inside).unwrap();
        assert_eq!((first.hd.as_str(), first.gd, first.yt, first.shabbat), ("א׳", 12, true, true));
        assert_eq!(mo.cells.iter().filter(|c| c.inside).count(), 30);
        // Yom Kippur a festival, chol hamoed a mark, a plain weekday nothing
        let c = |d: i64| mo.cells.iter().find(|c| c.rd == fixed_from_hebrew(5787, TISHREI, d)).unwrap();
        assert!(c(10).yt && c(17).mark && !c(17).yt && !c(25).mark && !c(25).yt);
        // the year's turn and Adar of a leap year
        assert_eq!(step(5787, ELUL, 1), (5788, TISHREI));
        assert_eq!(step(5787, TISHREI, -1), (5786, ELUL));
        assert_eq!(month(5786, 12, &cfg).title, "אדר תשפ״ו");
        assert_eq!(month(5787, 12, &cfg).title, "אדר א׳ תשפ״ז");
        assert_eq!(step(5784, 12, 1), (5784, 13));
        // a civil month: December 2026 is Kislev – Tevet 5787, and the step over the year's end
        let dec = month_civil(2026, 12, &cfg);
        assert_eq!((dec.title.as_str(), dec.greg.as_str()), ("דצמבר 2026", "כסלו – טבת תשפ״ז"));
        assert_eq!(dec.cells.len(), 42);
        assert_eq!(dec.cells.iter().filter(|c| c.inside).count(), 31);
        assert_eq!(dec.cells.iter().find(|c| c.inside).unwrap().gd, 1);
        let jan = step_month(&dec, 1, &cfg);
        assert_eq!((jan.civil, jan.y, jan.m), (true, 2027, 1));
        assert_eq!(step_month(&jan, -1, &cfg).title, "דצמבר 2026");
        assert_eq!(month_civil(2026, 9, &cfg).greg, "אלול תשפ״ו – תשרי תשפ״ז");
        assert_eq!(month_of(fixed_from_greg(2026, 12, 24), false, &cfg).title, "טבת תשפ״ז");
    }

    #[test]
    fn a_day_in_short_with_the_times_chosen() {
        let cfg = Cfg { place: Some((31.778, 35.2354, 754.0)), place_name: "ירושלים".into(), ..Cfg::default() };
        // Friday 25 Dec 2026, 15 Tevet: the candles first; the times in the order asked
        let fri = fixed_from_greg(2026, 12, 25);
        let d = day(fri, &cfg);
        assert_eq!(d.full, "יום שישי, ט״ו טבת ה׳תשפ״ז");
        assert_eq!(d.greg, "25 בדצמבר 2026");
        assert_eq!(d.parasha.as_deref(), Some("פרשת ויחי"));
        assert_eq!((d.weekday.as_str(), d.date.as_str()), ("יום שישי", "ט״ו בטבת תשפ״ז"));
        // the times in the order of the day, the candles among them
        let names: Vec<&str> = d.times.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, ["הנץ החמה", "סוף זמן קריאת שמע – גר״א", "הדלקת נרות", "שקיעה", "צאת הכוכבים"]);
        assert!(d.times.windows(2).all(|w| w[0].t < w[1].t) && d.times[2].hi);
        assert_eq!(d.sun, Some((d.times[0].t, d.times[3].t)));
        // the candles 30 minutes before sunset, in Jerusalem a little after 16:00 Israel time
        let shkia = d.times[3].t;
        assert_eq!(shkia - d.times[2].t, 30 * 60000);
        let local_min = ((d.times[2].t / 60000) + 120).rem_euclid(1440);
        assert!((960..990).contains(&local_min), "{local_min}");
        // Shabbat: the end of Shabbat by both opinions
        let sat = day(fri + 1, &cfg);
        assert_eq!(sat.times.iter().filter(|t| t.hi).count(), 2);
        assert!(sat.times.iter().any(|t| t.name.starts_with("צאת השבת")));
        // the next time: on Friday's morning the end of Shema, after the last one the next day's first
        assert_eq!(next_time(fri, d.times[0].t + 1, &cfg).unwrap().name, "סוף זמן קריאת שמע – גר״א");
        assert_eq!(next_time(fri, d.times[4].t + 1, &cfg).unwrap(), sat.times[0]);
        // the user's own day is told and marked
        let mine = Cfg { events: vec![json!({ "id": "a", "kind": "birthday", "name": "פלוני", "cal": "h", "y": 0, "m": 10, "d": 15 })], ..Cfg::default() };
        assert!(day(fri, &mine).items.iter().any(|t| t.contains("פלוני")));
        assert!(month_of(fri, false, &mine).cells.iter().any(|c| c.rd == fri && c.mark));
        // the months of a year: thirteen in a leap year, Tishrei first
        let y = year_months(5787, false);
        assert_eq!((y.len(), y[0].1.as_str(), y[0].2.as_str(), y[12].1.as_str()), (13, "תשרי", "ספטמבר – אוקטובר", "אלול"));
        assert_eq!(year_months(2026, true)[11].2, "כסלו – טבת");
        // a festival's name; no place, no times
        let chanuka = day(fixed_from_hebrew(5787, 9, 25), &Cfg::default());
        assert!(chanuka.items.iter().any(|t| t.contains("חנוכה")));
        assert!(chanuka.times.is_empty());
    }
}
