//! לוח שנה: the Hebrew calendar of the tool "לוח שנה" (reader/src/73-calendar.js).
//!
//! Everything that is a calculation lives here; the window only draws. Days are counted as "fixed" day numbers
//! (R.D.: 1 = Monday, 1 January of year 1 of the Gregorian count), the calendar arithmetic of Dershowitz and
//! Reingold. Hebrew months are numbered from Nisan (1) to Adar (12) and Adar II (13); a year starts in Tishrei (7).
//!
//! - `holidays.rs`  – festivals, fasts, Rosh Chodesh, the special Shabbatot, the Omer, tekufot
//! - `parasha.rs`   – the weekly portion (14 kinds of year, Israel and the diaspora)
//! - `learn.rs`     – daily learning: Daf Yomi, Yerushalmi, Mishna, Rambam, Nach, Tehillim, Kitzur, Avot
//! - `zmanim.rs`    – the times of the day by the opinions, for a place
//! - `icon.rs`      – the picture of today's date for the taskbar

pub mod alerts;
pub mod barline;
pub mod flyout;
pub mod flyview;
pub mod holidays;
pub mod icon;
pub mod learn;
pub mod luach;
pub mod paint;
pub mod parasha;
mod partable;
pub mod zmanim;

use crate::contract::{lenient, Loose, Nothing, Untyped};
use crate::engine::Engine;
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;

pub const EPOCH: i64 = -1373427; // 1 Tishrei of the year 1

pub const NISAN: i64 = 1;
pub const IYAR: i64 = 2;
pub const SIVAN: i64 = 3;
pub const TAMUZ: i64 = 4;
pub const AV: i64 = 5;
pub const ELUL: i64 = 6;
pub const TISHREI: i64 = 7;
pub const HESHVAN: i64 = 8;
pub const KISLEV: i64 = 9;
pub const TEVET: i64 = 10;
pub const SHVAT: i64 = 11;
pub const ADAR: i64 = 12;
pub const ADAR2: i64 = 13;

pub fn is_leap(y: i64) -> bool {
    (7 * y + 1).rem_euclid(19) < 7
}
pub fn last_month(y: i64) -> i64 {
    if is_leap(y) {
        13
    } else {
        12
    }
}
fn elapsed_days(y: i64) -> i64 {
    let m = (235 * y - 234).div_euclid(19);
    let parts = 12084 + 13753 * m;
    let d = 29 * m + parts.div_euclid(25920);
    if (3 * (d + 1)).rem_euclid(7) < 3 {
        d + 1
    } else {
        d
    }
}
fn year_correction(y: i64) -> i64 {
    let (a, b, c) = (elapsed_days(y - 1), elapsed_days(y), elapsed_days(y + 1));
    if c - b == 356 {
        2
    } else if b - a == 382 {
        1
    } else {
        0
    }
}
/// 1 Tishrei of the year y
pub fn new_year(y: i64) -> i64 {
    EPOCH + elapsed_days(y) + year_correction(y)
}
pub fn days_in_year(y: i64) -> i64 {
    new_year(y + 1) - new_year(y)
}
pub fn month_len(y: i64, m: i64) -> i64 {
    match m {
        2 | 4 | 6 | 10 | 13 => 29,
        12 => {
            if is_leap(y) {
                30
            } else {
                29
            }
        }
        8 => {
            if days_in_year(y) % 10 == 5 {
                30
            } else {
                29
            }
        }
        9 if days_in_year(y) % 10 == 3 => 29,
        _ => 30,
    }
}
/// The months of the year y in their order, from Tishrei.
pub fn months_of(y: i64) -> Vec<i64> {
    let mut v: Vec<i64> = (7..=last_month(y)).collect();
    v.extend(1..=6);
    v
}
pub fn fixed_from_hebrew(y: i64, m: i64, d: i64) -> i64 {
    let mut r = new_year(y) + d - 1;
    if m < 7 {
        for mm in 7..=last_month(y) {
            r += month_len(y, mm);
        }
        for mm in 1..m {
            r += month_len(y, mm);
        }
    } else {
        for mm in 7..m {
            r += month_len(y, mm);
        }
    }
    r
}
/// (year, month, day)
pub fn hebrew_from_fixed(rd: i64) -> (i64, i64, i64) {
    // whole numbers only (Calendrical Calculations): never a year off by the rounding of a float
    let approx = ((rd - EPOCH) * 98496).div_euclid(35975351) + 1;
    let mut y = approx - 1;
    while new_year(y + 1) <= rd {
        y += 1;
    }
    let mut m = if rd < fixed_from_hebrew(y, 1, 1) { 7 } else { 1 };
    while rd > fixed_from_hebrew(y, m, month_len(y, m)) {
        m += 1;
    }
    (y, m, rd - fixed_from_hebrew(y, m, 1) + 1)
}

fn greg_leap(y: i64) -> bool {
    y % 4 == 0 && (y % 100 != 0 || y % 400 == 0)
}
pub fn fixed_from_greg(y: i64, m: i64, d: i64) -> i64 {
    let p = y - 1;
    365 * p + p.div_euclid(4) - p.div_euclid(100)
        + p.div_euclid(400)
        + (367 * m - 362).div_euclid(12)
        + if m <= 2 {
            0
        } else if greg_leap(y) {
            -1
        } else {
            -2
        }
        + d
}
fn greg_year(rd: i64) -> i64 {
    let d0 = rd - 1;
    let n400 = d0.div_euclid(146097);
    let d1 = d0.rem_euclid(146097);
    let n100 = d1 / 36524;
    let d2 = d1 % 36524;
    let n4 = d2 / 1461;
    let d3 = d2 % 1461;
    let n1 = d3 / 365;
    let y = 400 * n400 + 100 * n100 + 4 * n4 + n1;
    if n100 == 4 || n1 == 4 {
        y
    } else {
        y + 1
    }
}
pub fn greg_from_fixed(rd: i64) -> (i64, i64, i64) {
    let y = greg_year(rd);
    let prior = rd - fixed_from_greg(y, 1, 1);
    let corr = if rd < fixed_from_greg(y, 3, 1) {
        0
    } else if greg_leap(y) {
        1
    } else {
        2
    };
    let m = (12 * (prior + corr) + 373) / 367;
    (y, m, rd - fixed_from_greg(y, m, 1) + 1)
}
pub fn greg_month_len(y: i64, m: i64) -> i64 {
    match m {
        2 => {
            if greg_leap(y) {
                29
            } else {
                28
            }
        }
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}
/// 0 = Sunday … 6 = Shabbat
pub fn dow(rd: i64) -> i64 {
    rd.rem_euclid(7)
}
/// The day `wd` on or before rd
pub fn on_or_before(wd: i64, rd: i64) -> i64 {
    rd - dow(rd - wd)
}
/// The Shabbat on or after rd
pub fn shabbat_on_or_after(rd: i64) -> i64 {
    on_or_before(6, rd + 6)
}

pub fn iso(rd: i64) -> String {
    let (y, m, d) = greg_from_fixed(rd);
    format!("{y:04}-{m:02}-{d:02}")
}
pub fn parse_iso(s: &str) -> Option<i64> {
    let p: Vec<i64> = s.trim().splitn(3, '-').map(|x| x.parse().ok()).collect::<Option<Vec<_>>>()?;
    if p.len() != 3 || !(1..=12).contains(&p[1]) || p[2] < 1 || p[2] > greg_month_len(p[0], p[1]) {
        return None;
    }
    Some(fixed_from_greg(p[0], p[1], p[2]))
}

pub const DAY_NAMES: [&str; 7] = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
pub const DAY_LETTERS: [&str; 7] = ["א'", "ב'", "ג'", "ד'", "ה'", "ו'", "ש'"];
pub const GREG_MONTHS: [&str; 12] = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

pub fn month_name(y: i64, m: i64) -> &'static str {
    match m {
        1 => "ניסן",
        2 => "אייר",
        3 => "סיון",
        4 => "תמוז",
        5 => "אב",
        6 => "אלול",
        7 => "תשרי",
        8 => "חשון",
        9 => "כסלו",
        10 => "טבת",
        11 => "שבט",
        12 => {
            if is_leap(y) {
                "אדר א'"
            } else {
                "אדר"
            }
        }
        _ => "אדר ב'",
    }
}
/// The month for a name the user wrote (חשון / מרחשון, אדר א / אדר ראשון …); `leap` decides plain אדר
pub fn month_of_name(s: &str, leap: bool) -> Option<i64> {
    let t: String = s.chars().filter(|c| !matches!(c, '\'' | '"' | '׳' | '״' | '-' | '־')).collect::<String>();
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    Some(match t.as_str() {
        "ניסן" | "ניסן " | "נסן" => 1,
        "אייר" | "איר" | "אייאר" => 2,
        "סיון" | "סיוון" => 3,
        "תמוז" => 4,
        "אב" | "מנחם אב" => 5,
        "אלול" => 6,
        "תשרי" => 7,
        "חשון" | "חשוון" | "מרחשון" | "מרחשוון" | "מרחשון " => 8,
        "כסלו" | "כסליו" => 9,
        "טבת" => 10,
        "שבט" => 11,
        "אדר" => {
            if leap {
                13
            } else {
                12
            }
        }
        "אדר א" | "אדר ראשון" => 12,
        "אדר ב" | "אדר שני" => 13,
        _ => return None,
    })
}
/// ה׳תשפ״ז → "תשפ״ז" (with the thousands when `full`)
pub fn year_label(y: i64, full: bool) -> String {
    let r = crate::hebnum::heb(y % 1000);
    if full {
        format!("{}'{}", heb_letter(y / 1000), r)
    } else {
        r
    }
}
fn heb_letter(n: i64) -> String {
    crate::hebnum::heb(n).replace(['\'', '"'], "")
}
pub fn day_label(d: i64) -> String {
    crate::hebnum::heb(d)
}
/// כ״ד כסלו תשפ״ז
pub fn hebrew_text(rd: i64) -> String {
    let (y, m, d) = hebrew_from_fixed(rd);
    format!("{} {} {}", day_label(d), month_name(y, m), year_label(y, false))
}

/// A Hebrew date written in letters: "כ״ד כסלו תשפ״ז", "כד בכסלו ה'תשפ"ז", "ט"ו שבט" (this year), "1 ניסן 5787".
pub fn parse_hebrew(text: &str, near_year: i64) -> Option<(i64, i64, i64)> {
    let words: Vec<String> = text.split(|c: char| c.is_whitespace() || c == ',').filter(|w| !w.is_empty()).map(|w| w.to_string()).collect();
    if words.is_empty() {
        return None;
    }
    let num = |w: &str| -> Option<i64> {
        if let Ok(n) = w.parse::<i64>() {
            return Some(n);
        }
        crate::hebnum::gem(w).map(|n| n as i64)
    };
    let d = num(&words[0])?;
    let mut i = 1;
    // the month may take two words (אדר א, אדר שני, מנחם אב), and may start with ב (בכסלו)
    let mut month: Option<(String, usize)> = None;
    for take in [2usize, 1] {
        if i + take <= words.len() {
            let mut cand = words[i..i + take].join(" ");
            for strip in [false, true] {
                if strip {
                    if !cand.starts_with('ב') {
                        continue;
                    }
                    cand = cand['ב'.len_utf8()..].to_string();
                }
                if month_of_name(&cand, false).is_some() {
                    month = Some((cand.clone(), take));
                    break;
                }
            }
            if month.is_some() {
                break;
            }
        }
    }
    let (mname, take) = month?;
    i += take;
    let y = if i < words.len() {
        let w = words[i].replace(['\'', '׳'], "");
        let n = if let Ok(n) = w.parse::<i64>() {
            n
        } else {
            // ה'תשפ"ז, התשפ"ז, תשפ"ז
            let w2: String = words[i].chars().filter(|c| !matches!(c, '"' | '״')).collect();
            let parts: Vec<&str> = w2.split(['\'', '׳']).filter(|s| !s.is_empty()).collect();
            if parts.len() == 2 {
                crate::hebnum::gem(parts[0])? as i64 * 1000 + crate::hebnum::gem(parts[1])? as i64
            } else {
                let g = crate::hebnum::gem(&w2)? as i64;
                if g < 1000 {
                    let base = near_year - near_year % 1000;
                    // the nearest thousand: תשפ"ז → 5787
                    let c = base + g;
                    if c - near_year > 500 {
                        c - 1000
                    } else if near_year - c > 500 {
                        c + 1000
                    } else {
                        c
                    }
                } else {
                    g
                }
            }
        };
        n
    } else {
        near_year
    };
    let m = month_of_name(&mname, is_leap(y))?;
    if m == 13 && !is_leap(y) {
        return None;
    }
    if d < 1 || d > month_len(y, m) {
        return None;
    }
    Some((y, m, d))
}

/// The molad of the month (y, m): the fixed day and the clock time (Jerusalem mean time) with its chalakim.
pub struct Molad {
    pub rd: i64,
    pub hour: i64,
    pub minute: i64,
    pub chalakim: i64,
}
pub fn molad(y: i64, m: i64) -> Molad {
    let mut months = (235 * y - 234).div_euclid(19);
    for mm in months_of(y) {
        if mm == m {
            break;
        }
        months += 1;
    }
    let parts = 31524 + months * 765433; // בהר"ד + the months since
    let day = parts.div_euclid(25920);
    let rem = parts.rem_euclid(25920);
    let mut hour = 18 + rem / 1080;
    let mut rd = -1373429 + day; // parts are counted from the Saturday evening before the creation, 6 PM
    if hour >= 24 {
        hour -= 24;
        rd += 1;
    }
    let p = rem % 1080;
    Molad { rd, hour, minute: p / 18, chalakim: p % 18 }
}
pub fn molad_text(y: i64, m: i64) -> String {
    let ml = molad(y, m);
    let part = if ml.hour < 6 {
        "לפנות בוקר"
    } else if ml.hour < 12 {
        "בבוקר"
    } else if ml.hour < 18 {
        "אחר הצהריים"
    } else {
        "בערב"
    };
    let h12 = if ml.hour % 12 == 0 { 12 } else { ml.hour % 12 };
    format!("יום {}, {}:{:02} {}{}", DAY_NAMES[dow(ml.rd) as usize], h12, ml.minute, part, if ml.chalakim > 0 { format!(" ו־{} חלקים", ml.chalakim) } else { String::new() })
}

/// The settings that change what a day holds.
#[derive(Clone)]
pub struct Opts {
    pub israel: bool,
    pub ashkenaz: bool,
    pub learn: Vec<String>,
    pub events: Vec<Value>,
    /// the groups of days the user does not want told (`holidays::GROUPS`)
    pub hide: Vec<String>,
    /// Purim as in a city walled since Joshua's days: on the 15th of Adar
    pub walled: bool,
    /// the day of the month is written without its marks (יח; the year keeps them): the owner's wish, Dec 28 2026
    pub plain_day: bool,
}

impl Opts {
    /// The day of the month in letters, as the user wants it written
    pub fn day(&self, d: i64) -> String {
        if self.plain_day {
            day_label(d).replace(['"', '\''], "")
        } else {
            day_label(d)
        }
    }
}

/// The same as the window sends them: the calendar's settings and the user's own days, which are the user's
/// data as they were kept, so a value of another kind counts as one not said, never as a mistake.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "HcalOpts"))]
pub struct OptsIn {
    /// in the land of Israel (so when none is said)
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    israel: Option<bool>,
    /// `sef` (when none is said) or `ash`: only the selichot and the Omer's words differ
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    minhag: Option<String>,
    /// the cycles of daily learning shown, by their ids (the daf when none is said)
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    learn: Option<Vec<String>>,
    /// the user's own days, as the settings keep them
    #[serde(default, deserialize_with = "lenient::list")]
    #[cfg_attr(test, ts(optional = nullable))]
    events: Option<Vec<Untyped>>,
    /// the groups of days not told, by their ids (`hcal_places`' `kinds`)
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    hide: Option<Vec<String>>,
    /// Purim on the 15th of Adar, as in the walled cities
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    walled: Option<bool>,
    /// the day of the month without its marks
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    day_plain: Option<bool>,
}

impl From<OptsIn> for Opts {
    fn from(a: OptsIn) -> Opts {
        Opts {
            israel: a.israel.unwrap_or(true),
            ashkenaz: a.minhag.as_deref().unwrap_or("sef") != "sef",
            learn: a.learn.unwrap_or_else(|| vec!["daf".into()]),
            events: a.events.unwrap_or_default().into_iter().map(|x| x.0).collect(),
            hide: a.hide.unwrap_or_default(),
            walled: a.walled.unwrap_or(false),
            plain_day: a.day_plain.unwrap_or(false),
        }
    }
}

/// One day: its dates, and everything that falls on it.
pub fn day_info(rd: i64, o: &Opts, yc: &mut holidays::YearCache) -> Value {
    let (y, m, d) = hebrew_from_fixed(rd);
    let (gy, gm, gd) = greg_from_fixed(rd);
    let mut items: Vec<Value> = yc.items(rd, o).into_iter().map(|(t, k)| json!({ "t": t, "k": k })).collect();
    for ev in holidays::personal(rd, &o.events) {
        items.push(ev);
    }
    let mut out = json!({
        "rd": rd,
        "date": iso(rd),
        "g": [gy, gm, gd],
        "h": [y, m, d],
        "hd": o.day(d),
        "hm": month_name(y, m),
        "hy": year_label(y, false),
        "dow": dow(rd),
        "items": items,
    });
    if dow(rd) == 6 {
        if let Some(p) = parasha::of(rd, o.israel) {
            out["parasha"] = json!(p);
        }
    }
    if let Some(n) = holidays::omer(rd) {
        out["omer"] = json!(n);
    }
    // the count said this evening (for the day after)
    if let Some(n) = holidays::omer(rd + 1) {
        out["omerTonight"] = json!(holidays::omer_text(n, o.ashkenaz));
    }
    out["full"] = json!(format!("יום {}, {} {} {}", DAY_NAMES[dow(rd) as usize], o.day(d), month_name(y, m), year_label(y, true)));
    if dow(rd) != 6 {
        if let Some(p) = parasha::of_week(rd, o.israel) {
            out["week"] = json!(p);
        }
    }
    let l = learn::day(rd, o);
    if !l.is_empty() {
        out["learn"] = json!(l);
    }
    out
}

// ---- the commands (`contract::TABLE` names each; the answers are still trees of values)

/// A day written `YYYY-MM-DD`.
fn rd_of(date: Option<&str>) -> Result<i64> {
    date.and_then(parse_iso).ok_or_else(|| anyhow!("תאריך לא תקין"))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "HcalDaysArgs"))]
pub(crate) struct DaysArgs {
    /// the first day, `YYYY-MM-DD`, and how many days (1 to 400)
    #[cfg_attr(test, ts(optional = nullable))]
    from: Option<String>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    days: Loose,
    #[serde(flatten)]
    opts: OptsIn,
}

/// Days in a row, each with its dates and everything that falls on it.
pub(crate) fn hcal_days(_: &Arc<Engine>, a: DaysArgs) -> Result<Untyped> {
    let from = rd_of(a.from.as_deref())?;
    let n = a.days.int().unwrap_or(1).clamp(1, 400);
    let o = Opts::from(a.opts);
    let mut yc = holidays::YearCache::default();
    Ok(Untyped(json!((from..from + n).map(|rd| day_info(rd, &o, &mut yc)).collect::<Vec<_>>())))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "HcalMonthArgs"))]
pub(crate) struct MonthIn {
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    y: Loose,
    /// from Nisan = 1; Adar II = 13
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    m: Loose,
}

/// A Hebrew month: where it starts, its length, its name, the molad, the months around it.
pub(crate) fn hcal_hmonth(_: &Arc<Engine>, a: MonthIn) -> Result<Untyped> {
    let (y, m) = (a.y.int().unwrap_or(5787), a.m.int().unwrap_or(7));
    let m = if m == 13 && !is_leap(y) { 12 } else { m };
    let start = fixed_from_hebrew(y, m, 1);
    let len = month_len(y, m);
    let (py, pm, _) = hebrew_from_fixed(start - 1);
    let (ny, nm, _) = hebrew_from_fixed(start + len);
    Ok(Untyped(json!({
        "y": y, "m": m, "start": iso(start), "len": len, "dow": dow(start),
        "name": month_name(y, m), "year": year_label(y, false), "yearFull": year_label(y, true),
        "molad": molad_text(y, m),
        "prev": [py, pm], "next": [ny, nm],
        "months": months_of(y).into_iter().map(|mm| json!([mm, month_name(y, mm)])).collect::<Vec<_>>(),
        "leap": is_leap(y),
    })))
}

/// A date to show in both calendars: a Hebrew date in letters (`text`, the year near `near` when it names
/// none), else a Hebrew day in numbers (`y`, `m`, `d`), else a civil day (`date`, `YYYY-MM-DD`).
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "HcalConvertArgs"))]
pub(crate) struct ConvertArgs {
    #[cfg_attr(test, ts(optional = nullable))]
    text: Option<String>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    near: Loose,
    #[serde(default, deserialize_with = "Loose::sent")]
    #[cfg_attr(test, ts(optional = nullable))]
    y: Option<Loose>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    m: Loose,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    d: Loose,
    #[cfg_attr(test, ts(optional = nullable))]
    date: Option<String>,
    /// the day of the month without its marks (the calendar's setting)
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    day_plain: Option<bool>,
}

pub(crate) fn hcal_convert(_: &Arc<Engine>, a: ConvertArgs) -> Result<Untyped> {
    let rd = if let Some(t) = a.text.as_deref() {
        let near = a.near.int().unwrap_or(5787);
        let (y, m, d) = parse_hebrew(t, near).ok_or_else(|| anyhow!("התאריך העברי לא הובן"))?;
        fixed_from_hebrew(y, m, d)
    } else if let Some(y) = &a.y {
        let (y, m, d) = (y.int().unwrap_or(1), a.m.int().unwrap_or(1), a.d.int().unwrap_or(1));
        if m < 1 || m > last_month(y) || d < 1 || d > month_len(y, m) {
            return Err(anyhow!("אין תאריך כזה"));
        }
        fixed_from_hebrew(y, m, d)
    } else {
        rd_of(a.date.as_deref())?
    };
    let (y, m, d) = hebrew_from_fixed(rd);
    let day = if a.day_plain == Some(true) { day_label(d).replace(['"', '\''], "") } else { day_label(d) };
    Ok(Untyped(
        json!({ "rd": rd, "date": iso(rd), "h": [y, m, d], "text": format!("{day} {} {}", month_name(y, m), year_label(y, false)), "full": format!("יום {}, {day} {} {}", DAY_NAMES[dow(rd) as usize], month_name(y, m), year_label(y, true)), "dow": dow(rd) }),
    ))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "HcalDiffArgs"))]
pub(crate) struct DiffArgs {
    /// two days, each `YYYY-MM-DD`
    #[cfg_attr(test, ts(optional = nullable))]
    from: Option<String>,
    #[cfg_attr(test, ts(optional = nullable))]
    to: Option<String>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "HcalDiff"))]
pub(crate) struct Diff {
    days: i64,
}

/// The number of days between two dates.
pub(crate) fn hcal_diff(_: &Arc<Engine>, a: DiffArgs) -> Result<Diff> {
    let (x, y) = (rd_of(a.from.as_deref())?, rd_of(a.to.as_deref())?);
    Ok(Diff { days: y - x })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "HcalYearArgs"))]
pub(crate) struct YearArgs {
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    y: Loose,
    #[serde(flatten)]
    opts: OptsIn,
}

/// Everything special in a Hebrew year, for the list of the year.
pub(crate) fn hcal_year(_: &Arc<Engine>, a: YearArgs) -> Result<Untyped> {
    let y = a.y.int().unwrap_or(5787);
    let o = Opts::from(a.opts);
    Ok(Untyped(json!({ "y": y, "label": year_label(y, true), "leap": is_leap(y), "days": days_in_year(y), "items": holidays::year_list(y, &o) })))
}

/// The times of a day at a place.
pub(crate) fn hcal_zmanim(_: &Arc<Engine>, a: zmanim::DayArgs) -> Result<Untyped> {
    zmanim::day(&a).map(Untyped)
}

/// The places offered, the cycles of daily learning and the times the tool knows.
pub(crate) fn hcal_places(_: &Arc<Engine>, _: Nothing) -> Result<Untyped> {
    Ok(Untyped(zmanim::places()))
}

#[cfg(test)]
mod tests;
