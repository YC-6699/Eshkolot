//! The tool "חשבון ושיעורים" (reader/src/73-calc.js): every calculation is here, the window only draws.
//! - dates: a day in the Hebrew calendar, the Gregorian (and Julian, before the reform), the Hijri
//!   (the fixed, tabular count) and the Persian, from any of them to all the others, and also the Indian
//!   national calendar, the Maya counts, the ISO week, the Julian day and Unix time (as fourmilab's converter
//!   shows them; a user's request); the years of the other counts
//!   (לשטרות, לחורבן …); the time between two days; a day with years, months or days added.
//!   The Hebrew calendar is the fixed calendar (molad, dehiyyot), by the arithmetic of Dershowitz and
//!   Reingold, on "fixed" day numbers (day 1 = Monday, 1 January of the year 1, Gregorian).
//! - gematria: a word or a verse by several ways of counting, a sum written in letters, and the words,
//!   phrases and verses of books whose value is a given number (`gem_find`, in slices like `text_grep`).
//!
//! Commands (`api.rs`): `cal_info`, `cal_months`, `cal_diff`, `cal_add`, `cal_year`, `gem`, `gem_calc`, `gem_find`.

use crate::booktext;
use crate::contract::{Loose, Untyped};
use crate::engine::Engine;
use crate::hebnum::{heb, strip_all_marks};
use anyhow::{anyhow, Result};
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

/* ------------------------------------------------------------------ arithmetic of days */

fn fdiv(a: i64, b: i64) -> i64 {
    a.div_euclid(b)
}
fn fmod(a: i64, b: i64) -> i64 {
    a.rem_euclid(b)
}

// the Gregorian and the Hebrew calendars are the calendar tool's (hcal): one copy of the arithmetic
use crate::hcal::{
    days_in_year as heb_year_days, fixed_from_greg, fixed_from_hebrew as fixed_from_heb, greg_from_fixed, greg_month_len as greg_days, hebrew_from_fixed as heb_from_fixed, is_leap as heb_leap, last_month as heb_last_month,
    month_len as heb_month_days, month_name as heb_month_name, months_of as heb_months_in_order, new_year as heb_new_year, DAY_NAMES as DAYS, EPOCH as HEB_EPOCH, GREG_MONTHS,
};

// Julian: years before 1 are counted as astronomers do here too (0 = 1 BCE)
fn jul_leap(y: i64) -> bool {
    fmod(y, 4) == 0
}
const JUL_EPOCH: i64 = -1; // fixed_from_greg(0, 12, 30)
pub fn fixed_from_jul(y: i64, m: i64, d: i64) -> i64 {
    JUL_EPOCH - 1
        + 365 * (y - 1)
        + fdiv(y - 1, 4)
        + fdiv(367 * m - 362, 12)
        + if m <= 2 {
            0
        } else if jul_leap(y) {
            -1
        } else {
            -2
        }
        + d
}
pub fn jul_from_fixed(date: i64) -> (i64, i64, i64) {
    let y = fdiv(4 * (date - JUL_EPOCH) + 1464, 1461);
    let prior = date - fixed_from_jul(y, 1, 1);
    let corr = if date < fixed_from_jul(y, 3, 1) {
        0
    } else if jul_leap(y) {
        1
    } else {
        2
    };
    let m = fdiv(12 * (prior + corr) + 373, 367);
    (y, m, date - fixed_from_jul(y, m, 1) + 1)
}
fn jul_days(y: i64, m: i64) -> i64 {
    if m == 2 {
        if jul_leap(y) {
            29
        } else {
            28
        }
    } else {
        greg_days(1, m)
    }
}
/// the first day of the Gregorian calendar: 15 October 1582
fn reform() -> i64 {
    fixed_from_greg(1582, 10, 15)
}

/* Hebrew (hcal): months numbered from Nisan (1) to Adar (12) and Adar II (13); the year begins in Tishrei (7) */

/* Hijri, the fixed (tabular) count: it may differ by a day or two from the months as they are seen */
const ISL_EPOCH: i64 = 227015; // fixed_from_jul(622, 7, 16)
pub fn fixed_from_hijri(y: i64, m: i64, d: i64) -> i64 {
    ISL_EPOCH - 1 + (y - 1) * 354 + fdiv(3 + 11 * y, 30) + 29 * (m - 1) + fdiv(m, 2) + d
}
pub fn hijri_from_fixed(date: i64) -> (i64, i64, i64) {
    let y = fdiv(30 * (date - ISL_EPOCH) + 10646, 10631);
    let prior = date - fixed_from_hijri(y, 1, 1);
    let m = fdiv(11 * prior + 330, 325);
    (y, m, date - fixed_from_hijri(y, m, 1) + 1)
}
fn hijri_days(y: i64, m: i64) -> i64 {
    if m % 2 == 1 {
        30
    } else if m < 12 {
        29
    } else if fmod(14 + 11 * y, 30) < 11 {
        30
    } else {
        29
    }
}
const HIJRI_MONTHS: [&str; 12] = ["מוחרם", "צפר", "רביע אל-אוול", "רביע אל-ת'אני", "ג'ומאדא אל-אולא", "ג'ומאדא אל-אח'רה", "רג'ב", "שעבאן", "רמדאן", "שוואל", "ד'ו אל-קעדה", "ד'ו אל-חג'ה"];

/* ------------------------------------------------------------------ more calendars (as fourmilab's converter shows them) */

fn greg_leap(y: i64) -> bool {
    fmod(y, 4) == 0 && (fmod(y, 100) != 0 || fmod(y, 400) == 0)
}
/// JavaScript's division and remainder (towards zero), as the Persian count below was written with them
fn tdiv(a: i64, b: i64) -> i64 {
    a / b
}
fn tmod(a: i64, b: i64) -> i64 {
    a % b
}

// The Persian (Solar Hijri) calendar, the official calendar of Iran: its leap years by the years in which
// the count of 33 breaks (Borkowski 1996, as in jalaali-js), which agree with the vernal equinox at Tehran
// for the years -61 to 3177.
const PERSIAN_BREAKS: [i64; 20] = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];
const PERSIAN_MONTHS: [&str; 12] = ["פרוורדין", "אורדיבהשת", "ח'ורדאד", "תיר", "מורדאד", "שהריור", "מהר", "אבאן", "אאד'ר", "דיי", "בהמן", "אספנד"];
fn persian_ok(y: i64) -> bool {
    (PERSIAN_BREAKS[0]..PERSIAN_BREAKS[19]).contains(&y)
}
/// (leap: 0 = a leap year, gregorian year of its start, the day of March on which it starts)
fn persian_cal(jy: i64) -> (i64, i64, i64) {
    let gy = jy + 621;
    let mut leap_j = -14;
    let mut jp = PERSIAN_BREAKS[0];
    let mut jump = 0;
    for &jm in &PERSIAN_BREAKS[1..] {
        jump = jm - jp;
        if jy < jm {
            break;
        }
        leap_j += tdiv(jump, 33) * 8 + tdiv(tmod(jump, 33), 4);
        jp = jm;
    }
    let mut n = jy - jp;
    leap_j += tdiv(n, 33) * 8 + tdiv(tmod(n, 33) + 3, 4);
    if tmod(jump, 33) == 4 && jump - n == 4 {
        leap_j += 1;
    }
    let leap_g = tdiv(gy, 4) - tdiv((tdiv(gy, 100) + 1) * 3, 4) - 150;
    let march = 20 + leap_j - leap_g;
    if jump - n < 6 {
        n = n - jump + tdiv(jump + 4, 33) * 33;
    }
    let mut leap = tmod(tmod(n + 1, 33) - 1, 4);
    if leap == -1 {
        leap = 4;
    }
    (leap, gy, march)
}
pub fn fixed_from_persian(y: i64, m: i64, d: i64) -> i64 {
    let (_, gy, march) = persian_cal(y);
    fixed_from_greg(gy, 3, march) + (m - 1) * 31 - tdiv(m, 7) * (m - 7) + d - 1
}
pub fn persian_from_fixed(f: i64) -> (i64, i64, i64) {
    let gy = greg_from_fixed(f).0;
    let mut jy = gy - 621;
    let (leap, _, march) = persian_cal(jy);
    let mut k = f - fixed_from_greg(gy, 3, march);
    if k >= 0 {
        if k <= 185 {
            return (jy, 1 + tdiv(k, 31), tmod(k, 31) + 1);
        }
        k -= 186;
    } else {
        jy -= 1;
        k += 179;
        if leap == 1 {
            k += 1;
        }
    }
    (jy, 7 + tdiv(k, 30), tmod(k, 30) + 1)
}
fn persian_days(y: i64, m: i64) -> i64 {
    if m <= 6 {
        31
    } else if m < 12 || persian_cal(y).0 == 0 {
        30
    } else {
        29
    }
}

// The Indian national calendar (Saka): the year begins on 22 March (21 in a Gregorian leap year)
const INDIAN_MONTHS: [&str; 12] = ["צ'איטרה", "וישאקה", "ג'יישטה", "אשאדהה", "שרוואנה", "בהאדרה", "אשווינה", "קארטיקה", "אגרהאיאנה", "פאושה", "מאגהה", "פאלגונה"];
fn indian_from_fixed(f: i64) -> (i64, i64, i64) {
    let start = |gy: i64| fixed_from_greg(gy, 3, if greg_leap(gy) { 21 } else { 22 });
    let mut gy = greg_from_fixed(f).0;
    if f < start(gy) {
        gy -= 1;
    }
    let mut day = f - start(gy);
    let chaitra = if greg_leap(gy) { 31 } else { 30 };
    let (m, d) = if day < chaitra {
        (1, day + 1)
    } else {
        day -= chaitra;
        if day < 5 * 31 {
            (2 + day / 31, day % 31 + 1)
        } else {
            day -= 5 * 31;
            (7 + day / 30, day % 30 + 1)
        }
    };
    (gy - 78, m, d)
}

// The Maya long count (the GMT correlation, 584283), the tzolk'in and the haab'
const TZOLKIN: [&str; 20] = ["Imix", "Ik", "Akbal", "Kan", "Chicchan", "Cimi", "Manik", "Lamat", "Muluc", "Oc", "Chuen", "Eb", "Ben", "Ix", "Men", "Cib", "Caban", "Etznab", "Cauac", "Ahau"];
const HAAB: [&str; 19] = ["Pop", "Uo", "Zip", "Zotz", "Tzec", "Xul", "Yaxkin", "Mol", "Chen", "Yax", "Zac", "Ceh", "Mac", "Kankin", "Muan", "Pax", "Kayab", "Cumku", "Uayeb"];
const JDN_OF_FIXED: i64 = 1721425; // the Julian day number at noon of fixed day 0
fn maya_text(f: i64) -> Option<String> {
    let c = f + JDN_OF_FIXED - 584283;
    if c < 0 {
        return None;
    }
    let lc = [c / 144000, c % 144000 / 7200, c % 7200 / 360, c % 360 / 20, c % 20];
    let tz = (fmod(c + 3, 13) + 1, TZOLKIN[fmod(c + 19, 20) as usize]);
    let h = fmod(c + 8 + 17 * 20, 365);
    Some(format!("{} · {} {} · {} {}", lc.iter().map(|x| x.to_string()).collect::<Vec<_>>().join("."), tz.0, tz.1, h % 20, HAAB[(h / 20) as usize]))
}

/// ISO 8601: (year, week, day 1 = Monday)
fn iso_from_fixed(f: i64) -> (i64, i64, i64) {
    // the Monday of week 1: the Monday on or before 4 January
    let week1 = |y: i64| {
        let j4 = fixed_from_greg(y, 1, 4);
        j4 - fmod(j4 - 1, 7)
    };
    let mut y = greg_from_fixed(f).0;
    if f >= week1(y + 1) {
        y += 1;
    } else if f < week1(y) {
        y -= 1;
    }
    (y, (f - week1(y)) / 7 + 1, fmod(f - 1, 7) + 1)
}

/// the rows of the other calendars for one day
fn more_rows(f: i64) -> Value {
    let mut v = vec![];
    let (py, pm, pd) = persian_from_fixed(f);
    if py >= 1 && persian_ok(py) {
        v.push(json!(["פרסי", format!("{} ב{} {}", pd, PERSIAN_MONTHS[(pm - 1) as usize], py), "שמשי, הלוח הרשמי של איראן"]));
    }
    let (sy, sm, sd) = indian_from_fixed(f);
    if sy >= 1 {
        v.push(json!(["הודי", format!("{} ב{} {}", sd, INDIAN_MONTHS[(sm - 1) as usize], sy), "הלוח הלאומי, לספירת שאקה"]));
    }
    if let Some(m) = maya_text(f) {
        v.push(json!(["מאיה", m, "הספירה הארוכה, צולקין וחאאב"]));
    }
    let (gy, _, _) = greg_from_fixed(f);
    if gy >= 1 {
        let (iy, iw, id) = iso_from_fixed(f);
        let yday = f - fixed_from_greg(gy, 1, 1) + 1;
        v.push(json!(["שבוע ISO", format!("{}-W{:02}-{}", iy, iw, id), format!("היום ה-{} בשנה", yday)]));
    }
    v.push(json!(["יום יוליאני", format!("{}", f + JDN_OF_FIXED), format!("משעת צהריים; JD {}.5 בחצות, ומתוקן (MJD) {}", f + JDN_OF_FIXED - 1, f + JDN_OF_FIXED - 2400001)]));
    // Excel's serial day: the 1900 system counts a 29 February 1900 that never was
    let x1900 = f - fixed_from_greg(1899, 12, 31) + if f >= fixed_from_greg(1900, 3, 1) { 1 } else { 0 };
    if (1..=2958465).contains(&x1900) {
        let x1904 = f - fixed_from_greg(1904, 1, 1);
        v.push(json!(["אקסל", format!("{}", x1900), if x1904 >= 0 { format!("המספר של היום בגיליון; בשיטת 1904 (מק): {}", x1904) } else { "המספר של היום בגיליון".to_string() }]));
    }
    if gy >= 1 {
        v.push(json!(["זמן יוניקס", format!("{}", (f - fixed_from_greg(1970, 1, 1)) * 86400), "שניות מ-1.1.1970 עד חצות היום הזה (UTC)"]));
    }
    json!(v)
}

/// a year of the common count as it is written: 0 and below are before it
fn ce_text(y: i64) -> String {
    if y > 0 {
        y.to_string()
    } else {
        format!("{} לפנה\"ס", 1 - y)
    }
}
/// a Hebrew year in letters: with the thousands (ה׳תשפ״ז) or without (תשפ״ז)
pub fn heb_year_text(y: i64, thousands: bool) -> String {
    if y <= 0 {
        return y.to_string();
    }
    let k = y / 1000;
    let r = y % 1000;
    let rest = if r == 0 { String::new() } else { heb(r) };
    if !thousands || k == 0 {
        return if r == 0 { format!("{}'", heb(k).trim_end_matches('\'')) } else { rest };
    }
    format!("{}'{}", heb(k).trim_end_matches('\''), rest)
}

/* ------------------------------------------------------------------ the counts of years */

/// the counts of years by the year from creation: (id, name, the year from creation that is their year 0, a note)
const ERAS: &[(&str, &str, i64, &str)] = &[
    ("yetzia", "ליציאת מצרים", 2448, "יציאת מצרים בשנת ב'תמ\"ח"),
    ("churban1", "לחורבן הבית הראשון", 3338, "החורבן בשנת ג'של\"ח, לפי סדר עולם"),
    ("shtarot", "לשטרות (למלכות יוון)", 3449, "המניין מתחיל בתשרי, כמנהג הגאונים"),
    ("churban2", "לחורבן הבית השני", 3828, "החורבן בשנת ג'תתכ\"ח, לפי סדר עולם"),
];

fn era_rows(am: i64) -> Vec<Value> {
    let mut v = vec![json!({"id": "briah", "name": "לבריאת העולם", "year": am, "text": heb_year_text(am, true)})];
    let ce = am - 3761;
    v.push(json!({"id": "ce", "name": "למניינם", "year": ce, "text": format!("{}/{}", ce_text(ce), ce_text(ce + 1)), "note": "השנה העברית מתחילה בסתיו, ולכן היא חלה בשתי שנים שלהם"}));
    for &(id, name, base, note) in ERAS {
        let n = am - base;
        if n > 0 {
            v.push(json!({"id": id, "name": name, "year": n, "text": format!("{} ({})", heb_year_text(n, true), n), "note": note}));
        }
    }
    let (h1, _, _) = hijri_from_fixed(heb_new_year(am));
    let (h2, _, _) = hijri_from_fixed(heb_new_year(am + 1) - 1);
    if h2 > 0 {
        let t = if h1 == h2 { h1.to_string() } else { format!("{}/{}", h1.max(1), h2) };
        v.push(json!({"id": "hijri", "name": "להג'רה", "year": h2, "text": t, "note": "לפי החשבון הקבוע של שנות הירח"}));
    }
    v
}

/// a year written in one of the counts → the year from creation
fn am_of(era: &str, n: i64) -> Result<i64> {
    Ok(match era {
        "briah" => n,
        "ce" => n + 3760, // the year from creation that begins in the autumn of the year before … ends in the autumn of n
        "hijri" => heb_from_fixed(fixed_from_hijri(n, 1, 1)).0,
        _ => {
            let e = ERAS.iter().find(|e| e.0 == era).ok_or_else(|| anyhow!("אין מניין כזה"))?;
            n + e.2
        }
    })
}

/* ------------------------------------------------------------------ a day, from the window */

/// A day of a calendar (`cal`: h Hebrew, g Gregorian — when none is named —, j Julian, i Hijri, p Persian).
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CalDay"))]
pub struct DayIn {
    #[cfg_attr(test, ts(optional = nullable))]
    cal: Option<String>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    y: Loose,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    m: Loose,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    d: Loose,
    /// after sunset: in a civil calendar the Hebrew day is already the next (`cal_info`)
    #[cfg_attr(test, ts(optional = nullable))]
    eve: Option<bool>,
}

/// The day's fixed number, and its calendar.
fn fixed_of(a: &DayIn) -> Result<(i64, String)> {
    let cal = a.cal.as_deref().unwrap_or("g").to_string();
    let (y, m, d) = (a.y.num().ok_or_else(|| anyhow!("חסרה השנה"))?, a.m.num().unwrap_or(1), a.d.num().unwrap_or(1));
    let ok = match cal.as_str() {
        "h" => {
            if !(1..=9999).contains(&y) {
                return Err(anyhow!("שנה עברית בין 1 ל-9999"));
            }
            (1..=heb_last_month(y)).contains(&m) && d >= 1 && d <= heb_month_days(y, m)
        }
        "g" | "j" => (-4000..=6300).contains(&y) && (1..=12).contains(&m) && d >= 1 && d <= if cal == "g" { greg_days(y, m) } else { jul_days(y, m) },
        "i" => (1..=6000).contains(&y) && (1..=12).contains(&m) && d >= 1 && d <= hijri_days(y, m),
        "p" => (1..PERSIAN_BREAKS[19]).contains(&y) && (1..=12).contains(&m) && d >= 1 && d <= persian_days(y, m),
        _ => return Err(anyhow!("אין לוח כזה")),
    };
    if !ok {
        return Err(anyhow!("אין יום כזה בחודש הזה"));
    }
    let f = match cal.as_str() {
        "h" => fixed_from_heb(y, m, d),
        "g" => fixed_from_greg(y, m, d),
        "j" => fixed_from_jul(y, m, d),
        "p" => fixed_from_persian(y, m, d),
        _ => fixed_from_hijri(y, m, d),
    };
    if f < HEB_EPOCH + 1 {
        return Err(anyhow!("היום הזה קודם לבריאת העולם"));
    }
    Ok((f, cal))
}

fn heb_text(y: i64, m: i64, d: i64) -> String {
    format!("{} {} {}", heb(d), heb_month_name(y, m), heb_year_text(y, false))
}

/// all that is known of one day
pub fn day_info(f: i64) -> Value {
    let (hy, hm, hd) = heb_from_fixed(f);
    let (gy, gm, gd) = greg_from_fixed(f);
    let (jy, jm, jd) = jul_from_fixed(f);
    let (iy, im, id) = hijri_from_fixed(f);
    let dow = fmod(f, 7) as usize;
    let greg = |y: i64, m: i64, d: i64| format!("{} ב{} {}", d, GREG_MONTHS[(m - 1) as usize], ce_text(y));
    let mut v = json!({
        "fixed": f,
        "dow": dow,
        "dowName": if dow == 6 { "שבת".to_string() } else { format!("יום {}", DAYS[dow]) },
        "h": {"y": hy, "m": hm, "d": hd, "text": heb_text(hy, hm, hd), "full": format!("{} {} {}", heb(hd), heb_month_name(hy, hm), heb_year_text(hy, true)), "leap": heb_leap(hy), "yearDays": heb_year_days(hy), "monthName": heb_month_name(hy, hm)},
        "g": {"y": gy, "m": gm, "d": gd, "text": greg(gy, gm, gd), "iso": if gy > 0 { format!("{:04}-{:02}-{:02}", gy, gm, gd) } else { String::new() }},
        "eras": era_rows(hy),
    });
    // before the reform the books count by the Julian calendar
    if f < reform() {
        v["j"] = json!({"y": jy, "m": jm, "d": jd, "text": greg(jy, jm, jd)});
    }
    if iy >= 1 {
        v["i"] = json!({"y": iy, "m": im, "d": id, "text": format!("{} ב{} {}", id, HIJRI_MONTHS[(im - 1) as usize], iy)});
    }
    let (py, pm, pd) = persian_from_fixed(f);
    if py >= 1 && persian_ok(py) {
        v["p"] = json!({"y": py, "m": pm, "d": pd});
    }
    v["more"] = more_rows(f);
    v
}

/// `cal_info`: all that is known of a day.
pub fn info(a: &DayIn) -> Result<Value> {
    let (f, cal) = fixed_of(a)?;
    let eve = a.eve.unwrap_or(false) && cal != "h";
    if !eve {
        return Ok(day_info(f));
    }
    // after sunset: the civil day stays, the Hebrew day (and its count of years) is already the next
    let civil = day_info(f);
    let mut v = day_info(f + 1);
    v["more"] = civil["more"].clone();
    for k in ["g", "j", "i", "p"] {
        match civil.get(k) {
            Some(x) => v[k] = x.clone(),
            None => {
                v.as_object_mut().map(|o| o.remove(k));
            }
        }
    }
    v["dowName"] = json!(format!("{} בערב, ליל {}", civil["dowName"].as_str().unwrap_or(""), v["dowName"].as_str().unwrap_or("")));
    v["eve"] = json!(true);
    Ok(v)
}

/// A year of a calendar (the Hebrew one when none is named).
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CalYear"))]
pub struct YearIn {
    #[cfg_attr(test, ts(optional = nullable))]
    cal: Option<String>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    y: Loose,
}

/// `cal_months` → the months of that year, `[[m, name, days]]` in their order
pub fn months(a: &YearIn) -> Result<Value> {
    let cal = a.cal.as_deref().unwrap_or("h");
    let y = a.y.num().ok_or_else(|| anyhow!("חסרה השנה"))?;
    Ok(match cal {
        "h" => {
            if !(1..=9999).contains(&y) {
                return Err(anyhow!("שנה עברית בין 1 ל-9999"));
            }
            json!({"months": heb_months_in_order(y).into_iter().map(|m| json!([m, heb_month_name(y, m), heb_month_days(y, m)])).collect::<Vec<_>>(), "leap": heb_leap(y), "days": heb_year_days(y), "text": heb_year_text(y, true)})
        }
        "i" => json!({"months": (1..=12).map(|m| json!([m, HIJRI_MONTHS[(m - 1) as usize], hijri_days(y, m)])).collect::<Vec<_>>()}),
        "j" => json!({"months": (1..=12).map(|m| json!([m, GREG_MONTHS[(m - 1) as usize], jul_days(y, m)])).collect::<Vec<_>>()}),
        "p" => {
            if !(1..PERSIAN_BREAKS[19]).contains(&y) {
                return Err(anyhow!("שנה פרסית בין 1 ל-3177"));
            }
            json!({"months": (1..=12).map(|m| json!([m, PERSIAN_MONTHS[(m - 1) as usize], persian_days(y, m)])).collect::<Vec<_>>()})
        }
        _ => json!({"months": (1..=12).map(|m| json!([m, GREG_MONTHS[(m - 1) as usize], greg_days(y, m)])).collect::<Vec<_>>()}),
    })
}

/// a Hebrew day moved by whole years / months (a day the month lacks becomes its last day;
/// Adar of a plain year is Adar II of a leap year and back, as the anniversary of a death is kept)
fn heb_add_months(y: i64, m: i64, n: i64) -> (i64, i64) {
    let (mut y, mut i) = (y, heb_months_in_order(y).iter().position(|&x| x == m).unwrap_or(0) as i64);
    i += n;
    loop {
        let len = heb_last_month(y);
        if i < 0 {
            y -= 1;
            i += heb_last_month(y);
        } else if i >= len {
            i -= len;
            y += 1;
        } else {
            break;
        }
    }
    (y, heb_months_in_order(y)[i as usize])
}
fn heb_same_day_in(y: i64, m: i64, d: i64, ny: i64) -> (i64, i64, i64) {
    let nm = match m {
        13 => 12 + heb_leap(ny) as i64,
        12 if heb_leap(y) => 12,
        12 => 12 + heb_leap(ny) as i64,
        _ => m,
    };
    (ny, nm, d.min(heb_month_days(ny, nm)))
}
fn civil_add(y: i64, m: i64, d: i64, months: i64, jul: bool) -> (i64, i64, i64) {
    let t = y * 12 + (m - 1) + months;
    let (ny, nm) = (fdiv(t, 12), fmod(t, 12) + 1);
    (ny, nm, d.min(if jul { jul_days(ny, nm) } else { greg_days(ny, nm) }))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CalAddArgs"))]
pub struct AddArgs {
    date: DayIn,
    /// how many (less than nothing: back)
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    n: Loose,
    /// of what: `d` days (when none is named), `w` weeks, `m` months, `y` years
    #[cfg_attr(test, ts(optional = nullable))]
    unit: Option<String>,
    /// months and years of which calendar: `h` the Hebrew (when none is named), `g` the civil
    #[cfg_attr(test, ts(optional = nullable))]
    by: Option<String>,
}

/// `cal_add` → the day reached
pub fn add(a: &AddArgs) -> Result<Value> {
    let (f, _) = fixed_of(&a.date)?;
    let n = a.n.num().unwrap_or(0);
    let unit = a.unit.as_deref().unwrap_or("d");
    let by = a.by.as_deref().unwrap_or("h");
    let r = match unit {
        "d" => f + n,
        "w" => f + 7 * n,
        "y" | "m" if by == "h" => {
            let (y, m, d) = heb_from_fixed(f);
            let (ny, nm, nd) = if unit == "y" {
                heb_same_day_in(y, m, d, y + n)
            } else {
                let (ny, nm) = heb_add_months(y, m, n);
                (ny, nm, d.min(heb_month_days(ny, nm)))
            };
            if !(1..=9999).contains(&ny) {
                return Err(anyhow!("מחוץ לטווח השנים"));
            }
            fixed_from_heb(ny, nm, nd)
        }
        "y" | "m" => {
            let jul = f < reform();
            let (y, m, d) = if jul { jul_from_fixed(f) } else { greg_from_fixed(f) };
            let (ny, nm, nd) = civil_add(y, m, d, if unit == "y" { 12 * n } else { n }, jul);
            if jul {
                fixed_from_jul(ny, nm, nd)
            } else {
                fixed_from_greg(ny, nm, nd)
            }
        }
        _ => return Err(anyhow!("אין יחידה כזאת")),
    };
    if r <= HEB_EPOCH {
        return Err(anyhow!("היום הזה קודם לבריאת העולם"));
    }
    Ok(day_info(r))
}

/// whole years, months and days from one Hebrew day to a later one
fn heb_ymd(a: i64, b: i64) -> (i64, i64, i64) {
    let (y1, m1, d1) = heb_from_fixed(a);
    let (y2, _, _) = heb_from_fixed(b);
    let mut years = y2 - y1;
    while years > 0 && {
        let (y, m, d) = heb_same_day_in(y1, m1, d1, y1 + years);
        fixed_from_heb(y, m, d) > b
    } {
        years -= 1;
    }
    let (by, bm, bd) = heb_same_day_in(y1, m1, d1, y1 + years);
    let base = fixed_from_heb(by, bm, bd);
    let mut months = 0;
    loop {
        let (ny, nm) = heb_add_months(by, bm, months + 1);
        if fixed_from_heb(ny, nm, bd.min(heb_month_days(ny, nm))) > b {
            break;
        }
        months += 1;
    }
    let (ny, nm) = heb_add_months(by, bm, months);
    let from = if months == 0 { base } else { fixed_from_heb(ny, nm, bd.min(heb_month_days(ny, nm))) };
    (years, months, b - from)
}
fn civil_ymd(a: i64, b: i64) -> (i64, i64, i64) {
    let (y1, m1, d1) = greg_from_fixed(a);
    let (y2, m2, _) = greg_from_fixed(b);
    let mut months = (y2 - y1) * 12 + (m2 - m1);
    let at = |n: i64| {
        let (y, m, d) = civil_add(y1, m1, d1, n, false);
        fixed_from_greg(y, m, d)
    };
    while months > 0 && at(months) > b {
        months -= 1;
    }
    (months / 12, months % 12, b - at(months))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CalDiffArgs"))]
pub struct DiffArgs {
    a: DayIn,
    b: DayIn,
}

/// `cal_diff` → the time between two days
pub fn diff(a: &DiffArgs) -> Result<Value> {
    let (fa, _) = fixed_of(&a.a)?;
    let (fb, _) = fixed_of(&a.b)?;
    let (lo, hi) = (fa.min(fb), fa.max(fb));
    let (hy, hm, hd) = heb_ymd(lo, hi);
    let (gy, gm, gd) = civil_ymd(lo, hi);
    Ok(json!({
        "days": hi - lo,
        "weeks": [(hi - lo) / 7, (hi - lo) % 7],
        "h": [hy, hm, hd],
        "g": [gy, gm, gd],
        "later": fb >= fa,
        "a": day_info(fa),
        "b": day_info(fb),
    }))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "CalEraYear"))]
pub struct EraYear {
    /// the count the year is of (from creation when none is named)
    #[cfg_attr(test, ts(optional = nullable))]
    era: Option<String>,
    /// the year, in digits or in letters
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    n: Loose,
}

/// `cal_year` → the year from creation and its year in every count
pub fn year(a: &EraYear) -> Result<Value> {
    let era = a.era.as_deref().unwrap_or("briah");
    let n = match &a.n.0 {
        Value::String(s) if !s.trim().chars().all(|c| c.is_ascii_digit() || c == '-') => year_of_letters(s).ok_or_else(|| anyhow!("השנה אינה מובנת"))?,
        _ => a.n.num().ok_or_else(|| anyhow!("חסרה השנה"))?,
    };
    let am = am_of(era, n)?;
    if !(1..=9999).contains(&am) {
        return Err(anyhow!("השנה מחוץ לטווח"));
    }
    let f = heb_new_year(am);
    Ok(json!({
        "am": am,
        "text": heb_year_text(am, true),
        "leap": heb_leap(am),
        "days": heb_year_days(am),
        "first": day_info(f),
        "last": day_info(heb_new_year(am + 1) - 1),
        "rows": era_rows(am),
    }))
}

/// a year written in letters: ה׳תשפ״ז, תשפ״ז (the fifth thousand is meant when none is written)
pub fn year_of_letters(s: &str) -> Option<i64> {
    let t: String = strip_all_marks(s).chars().filter(|c| !c.is_whitespace()).collect();
    let ch: Vec<char> = t.chars().collect();
    // a thousands letter: the first letter followed by a geresh and more letters
    if ch.len() >= 3 && matches!(ch[1], '׳' | '\'') && LETTERS.contains(&ch[0]) && val(ch[0]) < 10 {
        let rest: String = ch[2..].iter().collect();
        return Some(val(ch[0]) as i64 * 1000 + letters_value(&rest) as i64);
    }
    let v = letters_value(&t);
    if v == 0 {
        return None;
    }
    Some(if v < 1000 { 5000 + v as i64 } else { v as i64 })
}

/* ------------------------------------------------------------------ gematria */

const LETTERS: [char; 22] = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ', 'ק', 'ר', 'ש', 'ת'];
fn base_letter(c: char) -> char {
    match c {
        'ך' => 'כ',
        'ם' => 'מ',
        'ן' => 'נ',
        'ף' => 'פ',
        'ץ' => 'צ',
        _ => c,
    }
}
fn final_of(c: char) -> char {
    match c {
        'כ' => 'ך',
        'מ' => 'ם',
        'נ' => 'ן',
        'פ' => 'ף',
        'צ' => 'ץ',
        _ => c,
    }
}
fn ord(c: char) -> Option<usize> {
    LETTERS.iter().position(|&x| x == base_letter(c))
}
fn val(c: char) -> u32 {
    match ord(c) {
        Some(i) if i < 10 => i as u32 + 1,
        Some(i) if i < 19 => (i as u32 - 8) * 10,
        Some(i) => (i as u32 - 17) * 100,
        None => 0,
    }
}
fn letters_value(s: &str) -> u32 {
    s.chars().map(val).sum()
}
/// the names of the letters, for the מילוי
const NAMES: [&str; 22] = ["אלף", "בית", "גימל", "דלת", "הא", "וו", "זין", "חית", "טית", "יוד", "כף", "למד", "מם", "נון", "סמך", "עין", "פא", "צדי", "קוף", "ריש", "שין", "תו"];

pub const METHODS: &[(&str, &str, &str)] = &[
    ("std", "רגיל", "מספר הכרחי: א=1 … י=10 … ק=100 … ת=400"),
    ("big", "גדול", "האותיות הסופיות: ך=500 ם=600 ן=700 ף=800 ץ=900"),
    ("small", "קטן", "בלי האפסים: י=1, ק=1, ש=3 …"),
    ("ord", "סידורי", "מקום האות באלף־בית: א=1 … ת=22"),
    ("kolel", "עם הכולל", "הרגיל ועוד מספר המילים"),
    ("milui", "מילוי", "שם כל אות במלואו: א = אלף = 111"),
    ("atbash", "אתב\"ש", "א↔ת, ב↔ש …: הערך של האותיות המוחלפות"),
    ("albam", "אלב\"ם", "א↔ל, ב↔מ …: הערך של האותיות המוחלפות"),
];

/// the letters of a text, without niqqud, teamim and everything that is not a letter, word by word
pub fn words_of(s: &str) -> Vec<String> {
    strip_all_marks(s).split(|c: char| !(('א'..='ת').contains(&c))).filter(|w| !w.is_empty()).map(String::from).collect()
}
/// a letter replaced by its pair: אתב״ש (i ↔ 21 − i) or אלב״ם (the first half ↔ the second)
fn swap(w: &str, atbash: bool) -> String {
    let n = w.chars().count();
    w.chars()
        .enumerate()
        .map(|(k, c)| match ord(c) {
            Some(i) => {
                let j = if atbash { 21 - i } else { (i + 11) % 22 };
                let x = LETTERS[j];
                if k + 1 == n {
                    final_of(x)
                } else {
                    x
                }
            }
            None => c,
        })
        .collect()
}
/// the value of words by a method (kolel adds the number of the words)
pub fn value(words: &[String], method: &str) -> u64 {
    let one = |w: &str| -> u64 {
        match method {
            "big" => w
                .chars()
                .map(|c| match c {
                    'ך' => 500,
                    'ם' => 600,
                    'ן' => 700,
                    'ף' => 800,
                    'ץ' => 900,
                    _ => val(c) as u64,
                })
                .sum(),
            "small" => w
                .chars()
                .map(|c| {
                    let v = val(c) as u64;
                    if v >= 100 {
                        v / 100
                    } else if v >= 10 {
                        v / 10
                    } else {
                        v
                    }
                })
                .sum(),
            "ord" => w.chars().map(|c| ord(c).map(|i| i as u64 + 1).unwrap_or(0)).sum(),
            "milui" => w.chars().map(|c| ord(c).map(|i| letters_value(NAMES[i]) as u64).unwrap_or(0)).sum(),
            "atbash" => letters_value(&swap(w, true)) as u64,
            "albam" => letters_value(&swap(w, false)) as u64,
            _ => letters_value(w) as u64,
        }
    };
    words.iter().map(|w| one(w)).sum::<u64>() + if method == "kolel" { words.len() as u64 } else { 0 }
}

/// a number in letters, for any size: thousands before a geresh (5787 = ה׳תשפ״ז)
pub fn number_letters(n: u64) -> String {
    if n == 0 {
        return "0".into();
    }
    if n < 1000 {
        return heb(n as i64);
    }
    let (k, r) = (n / 1000, n % 1000);
    let head = number_letters(k).replace(['\'', '"'], "");
    if r == 0 {
        format!("{}'", head)
    } else {
        format!("{}'{}", head, heb(r as i64))
    }
}

/// `gem` → the value of the text in every method, and the letters when a number was written
pub fn gem(text: &str) -> Result<Value> {
    let text = text.trim();
    if !text.is_empty() && text.chars().all(|c| c.is_ascii_digit() || c == ',') {
        let n: u64 = text.replace(',', "").parse().map_err(|_| anyhow!("המספר גדול מדי"))?;
        return Ok(json!({"number": n, "letters": number_letters(n)}));
    }
    let words = words_of(text);
    let rows: Vec<Value> = METHODS
        .iter()
        .map(|&(id, name, about)| {
            let v = value(&words, id);
            let mut r = json!({"id": id, "name": name, "about": about, "value": v, "letters": number_letters(v)});
            if id == "atbash" || id == "albam" {
                r["text"] = json!(words.iter().map(|w| swap(w, id == "atbash")).collect::<Vec<_>>().join(" "));
            }
            if id == "milui" {
                r["text"] = json!(words.iter().map(|w| w.chars().filter_map(|c| ord(c).map(|i| NAMES[i])).collect::<Vec<_>>().join(" ")).collect::<Vec<_>>().join(" · "));
            }
            r
        })
        .collect();
    let per: Vec<Value> = if words.len() > 1 { words.iter().take(60).map(|w| json!([w, value(std::slice::from_ref(w), "std")])).collect() } else { vec![] };
    Ok(json!({"words": words.len(), "rows": rows, "per": per}))
}

/* a sum with numbers in letters: תשפ״ז - תר״ח, ה׳תשפ״ז + 3, (ק + כ) * 2 */
#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Num(f64),
    Op(char),
}
fn tokens(s: &str) -> Result<Vec<Tok>> {
    let s = strip_all_marks(s).replace(['״', '"'], "").replace(['×', 'x', 'X'], "*").replace(['÷', ':'], "/").replace(['−', '–'], "-");
    let ch: Vec<char> = s.chars().collect();
    let mut out = vec![];
    let mut i = 0;
    while i < ch.len() {
        let c = ch[i];
        if c.is_whitespace() || c == ',' {
            i += 1;
        } else if "+-*/()".contains(c) {
            out.push(Tok::Op(c));
            i += 1;
        } else if c.is_ascii_digit() || c == '.' {
            let st = i;
            while i < ch.len() && (ch[i].is_ascii_digit() || ch[i] == '.') {
                i += 1;
            }
            out.push(Tok::Num(ch[st..i].iter().collect::<String>().parse().map_err(|_| anyhow!("מספר לא תקין"))?));
        } else if ('א'..='ת').contains(&c) {
            let st = i;
            while i < ch.len() && (('א'..='ת').contains(&ch[i]) || ch[i] == '׳' || ch[i] == '\'') {
                i += 1;
            }
            let w: String = ch[st..i].iter().collect();
            // a thousands letter: ה׳תשפז
            let wc: Vec<char> = w.chars().collect();
            let v = if wc.len() >= 3 && matches!(wc[1], '׳' | '\'') && val(wc[0]) < 10 { val(wc[0]) as f64 * 1000.0 + letters_value(&wc[2..].iter().collect::<String>()) as f64 } else { letters_value(&w) as f64 };
            out.push(Tok::Num(v));
        } else {
            return Err(anyhow!("התו „{}” אינו מובן", c));
        }
    }
    // words side by side are one sum, as in a phrase: שלום עולם
    let mut joined: Vec<Tok> = vec![];
    for t in out {
        match (joined.last_mut(), &t) {
            (Some(Tok::Num(a)), Tok::Num(b)) => *a += b,
            _ => joined.push(t),
        }
    }
    Ok(joined)
}
struct Parser {
    t: Vec<Tok>,
    i: usize,
}
impl Parser {
    fn peek(&self) -> Option<&Tok> {
        self.t.get(self.i)
    }
    fn expr(&mut self) -> Result<f64> {
        let mut v = self.term()?;
        while let Some(Tok::Op(c @ ('+' | '-'))) = self.peek().cloned() {
            self.i += 1;
            let r = self.term()?;
            v = if c == '+' { v + r } else { v - r };
        }
        Ok(v)
    }
    fn term(&mut self) -> Result<f64> {
        let mut v = self.atom()?;
        loop {
            match self.peek().cloned() {
                Some(Tok::Op(c @ ('*' | '/'))) => {
                    self.i += 1;
                    let r = self.atom()?;
                    if c == '/' && r == 0.0 {
                        return Err(anyhow!("אין חלוקה באפס"));
                    }
                    v = if c == '*' { v * r } else { v / r };
                }
                _ => return Ok(v),
            }
        }
    }
    fn atom(&mut self) -> Result<f64> {
        match self.peek().cloned() {
            Some(Tok::Num(n)) => {
                self.i += 1;
                Ok(n)
            }
            Some(Tok::Op('-')) => {
                self.i += 1;
                Ok(-self.atom()?)
            }
            Some(Tok::Op('(')) => {
                self.i += 1;
                let v = self.expr()?;
                if self.peek() != Some(&Tok::Op(')')) {
                    return Err(anyhow!("חסר סוגר"));
                }
                self.i += 1;
                Ok(v)
            }
            _ => Err(anyhow!("החשבון אינו שלם")),
        }
    }
}
/// `gem_calc` → `{value, letters}`
pub fn calc(s: &str) -> Result<Value> {
    let t = tokens(s)?;
    if t.is_empty() {
        return Err(anyhow!("אין מה לחשב"));
    }
    let mut p = Parser { t, i: 0 };
    let v = p.expr()?;
    if p.i < p.t.len() {
        return Err(anyhow!("החשבון אינו שלם"));
    }
    let whole = (v - v.round()).abs() < 1e-9;
    Ok(json!({
        "value": if whole { json!(v.round() as i64) } else { json!((v * 1e6).round() / 1e6) },
        "letters": if whole && v.round() >= 1.0 && v < 1e15 { number_letters(v.round() as u64) } else { String::new() },
    }))
}

/* ------------------------------------------------------------------ the same value in books */

fn tags() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r#"(?s)<i class="footnote">.*?</i>|<[^>]*>"#).unwrap())
}
/// what is not the words of the text: verse numbers (א), {פ} {ס}, [notes]
fn marks() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"\([^()]{0,8}\)|\{[^{}]*\}|\[[^\[\]]{0,40}\]").unwrap())
}
fn heading() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?is)^\s*<h([1-6])[^>]*>(.*?)</h[1-6]>").unwrap())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "GemFindArgs"))]
pub struct FindArgs {
    /// the books to read, each as `book_text` names a book
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    books: Option<Vec<Untyped>>,
    /// the value looked for (a whole number above nothing)
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    value: Loose,
    /// the method of counting (the plain one when none is named)
    #[cfg_attr(test, ts(optional = nullable))]
    method: Option<String>,
    /// `word` (when none is named), `phrase`, `verse`
    #[cfg_attr(test, ts(optional = nullable))]
    kind: Option<String>,
    /// stop after so many were found (2000), or after so many milliseconds (250)
    #[cfg_attr(test, ts(optional = nullable))]
    max: Option<u64>,
    #[cfg_attr(test, ts(optional = nullable))]
    ms: Option<u64>,
}

/// `gem_find`: like `text_grep`, a slice of the books at a time. Words and phrases (2–5 words in a row, in one
/// line) come once each with how many times they were found and the first place: `[text, count, book index,
/// line]`; verses (whole lines): `[book index, line, heading, sub-heading, text]`. `done` = how many books
/// were read.
pub fn find(data_dir: &Path, a: &FindArgs) -> Result<Value> {
    let target = a.value.0.as_u64().filter(|&v| v > 0).ok_or_else(|| anyhow!("חסר המספר"))?;
    let method = a.method.as_deref().unwrap_or("std");
    let kind = a.kind.as_deref().unwrap_or("word");
    let max = a.max.unwrap_or(2000) as usize;
    let budget = Duration::from_millis(a.ms.unwrap_or(250));
    let books: &[Untyped] = a.books.as_deref().unwrap_or(&[]);
    let t0 = Instant::now();
    let mut done = 0;
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut found: Vec<Value> = vec![];
    for (k, src) in books.iter().enumerate() {
        if found.len() >= max || (k > 0 && t0.elapsed() >= budget) {
            break;
        }
        done = k + 1;
        let Ok(src) = booktext::Src::from_args(&src.0) else { continue };
        let Ok(bt) = booktext::get(data_dir, &src) else { continue };
        let (mut head, mut head3) = (String::new(), String::new());
        for (l, line) in bt.text.split('\n').enumerate() {
            if found.len() >= max {
                break;
            }
            if let Some(c) = heading().captures(line) {
                let t = tags().replace_all(&c[2], "").trim().to_string();
                match &c[1] {
                    "1" => {}
                    "2" => {
                        head = t;
                        head3.clear();
                    }
                    _ => head3 = t,
                }
                continue;
            }
            let plain = tags().replace_all(line, "");
            let plain = marks().replace_all(&plain, " ");
            let words = words_of(&plain);
            if words.is_empty() {
                continue;
            }
            match kind {
                "verse" => {
                    if value(&words, method) == target {
                        found.push(json!([k, l, head, head3, plain.split_whitespace().collect::<Vec<_>>().join(" ")]));
                    }
                }
                "phrase" => {
                    for s in 0..words.len() {
                        let mut sum = 0;
                        for e in s..(s + 5).min(words.len()) {
                            sum += value(std::slice::from_ref(&words[e]), method);
                            if sum > target + 5 {
                                break;
                            }
                            if e > s && sum == target {
                                let t = words[s..=e].join(" ");
                                add_seen(&mut seen, &mut found, t, k, l);
                            }
                        }
                    }
                }
                _ => {
                    for w in &words {
                        if value(std::slice::from_ref(w), method) == target {
                            add_seen(&mut seen, &mut found, w.clone(), k, l);
                        }
                    }
                }
            }
        }
    }
    Ok(json!({"hits": found, "done": done}))
}
fn add_seen(seen: &mut HashMap<String, usize>, found: &mut Vec<Value>, t: String, k: usize, l: usize) {
    if let Some(&i) = seen.get(&t) {
        let c = found[i][1].as_u64().unwrap_or(1) + 1;
        found[i][1] = json!(c);
    } else {
        seen.insert(t.clone(), found.len());
        found.push(json!([t, 1, k, l]));
    }
}

/* ------------------------------------------------------------------ the commands */

// (`contract::TABLE` names each; the answers are still trees of values, each to get its type)

pub(crate) fn cal_info(_: &Arc<Engine>, a: DayIn) -> Result<Untyped> {
    info(&a).map(Untyped)
}

pub(crate) fn cal_months(_: &Arc<Engine>, a: YearIn) -> Result<Untyped> {
    months(&a).map(Untyped)
}

pub(crate) fn cal_diff(_: &Arc<Engine>, a: DiffArgs) -> Result<Untyped> {
    diff(&a).map(Untyped)
}

pub(crate) fn cal_add(_: &Arc<Engine>, a: AddArgs) -> Result<Untyped> {
    add(&a).map(Untyped)
}

pub(crate) fn cal_year(_: &Arc<Engine>, a: EraYear) -> Result<Untyped> {
    year(&a).map(Untyped)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct GemArgs {
    /// words, or a number in digits
    #[cfg_attr(test, ts(optional = nullable))]
    text: Option<String>,
}

pub(crate) fn gem_cmd(_: &Arc<Engine>, a: GemArgs) -> Result<Untyped> {
    gem(a.text.as_deref().unwrap_or("")).map(Untyped)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct GemCalcArgs {
    /// a sum of numbers in digits and in letters
    #[cfg_attr(test, ts(optional = nullable))]
    expr: Option<String>,
}

pub(crate) fn gem_calc(_: &Arc<Engine>, a: GemCalcArgs) -> Result<Untyped> {
    calc(a.expr.as_deref().unwrap_or("")).map(Untyped)
}

pub(crate) fn gem_find(e: &Arc<Engine>, a: FindArgs) -> Result<Untyped> {
    find(&e.data_dir, &a).map(Untyped)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// arguments as the window gives them
    fn of<T: serde::de::DeserializeOwned>(v: Value) -> T {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn more_calendars() {
        // checked against fourmilab's converter
        let f = fixed_from_greg(2012, 12, 21);
        assert_eq!(f + JDN_OF_FIXED, 2456283);
        assert_eq!(maya_text(f).unwrap(), "13.0.0.0.0 · 4 Ahau · 3 Kankin");
        assert_eq!(persian_from_fixed(f), (1391, 10, 1));
        assert_eq!(indian_from_fixed(f), (1934, 9, 30));
        assert_eq!(iso_from_fixed(f), (2012, 51, 5));
        assert_eq!(fixed_from_greg(2000, 1, 1) + JDN_OF_FIXED, 2451545);
        let more = |f: i64| more_rows(f).as_array().unwrap().iter().map(|r| (r[0].as_str().unwrap().to_string(), r[1].as_str().unwrap().to_string(), r[2].as_str().unwrap().to_string())).collect::<Vec<_>>();
        let x = |f: i64| more(f).into_iter().find(|r| r.0 == "אקסל").map(|r| r.1);
        assert_eq!(x(fixed_from_greg(1900, 1, 1)).as_deref(), Some("1"));
        assert_eq!(x(fixed_from_greg(1900, 3, 1)).as_deref(), Some("61"));
        assert_eq!(x(fixed_from_greg(2026, 12, 16)).as_deref(), Some("46372"));
        assert!(more(fixed_from_greg(1858, 11, 17)).iter().any(|r| r.0 == "יום יוליאני" && r.2.ends_with("(MJD) 0")));
        // Nowruz, and a Persian leap year (1403 has 30 Esfand)
        assert_eq!(persian_from_fixed(fixed_from_greg(2024, 3, 20)), (1403, 1, 1));
        assert_eq!(persian_from_fixed(fixed_from_greg(2025, 3, 20)), (1403, 12, 30));
        assert_eq!(persian_from_fixed(fixed_from_greg(2025, 3, 21)), (1404, 1, 1));
        assert_eq!(persian_days(1403, 12), 30);
        assert_eq!(persian_days(1404, 12), 29);
        // there and back, every day of 1000 years
        for f in fixed_from_greg(1600, 1, 1)..fixed_from_greg(2600, 1, 1) {
            let (y, m, d) = persian_from_fixed(f);
            assert_eq!(fixed_from_persian(y, m, d), f);
            assert!(d <= persian_days(y, m));
        }
        assert_eq!(indian_from_fixed(fixed_from_greg(2024, 3, 21)), (1946, 1, 1));
        assert_eq!(indian_from_fixed(fixed_from_greg(2023, 3, 22)), (1945, 1, 1));
        assert_eq!(iso_from_fixed(fixed_from_greg(2021, 1, 3)), (2020, 53, 7));
        assert_eq!(iso_from_fixed(fixed_from_greg(2026, 12, 16)), (2026, 51, 3));
        assert_eq!(iso_from_fixed(fixed_from_greg(2019, 12, 30)), (2020, 1, 1));
        // a Persian day given by the window
        let v = info(&of(json!({"cal": "p", "y": 1403, "m": 1, "d": 1}))).unwrap();
        assert_eq!(v["g"]["iso"], "2024-03-20");
        assert!(v["more"].as_array().unwrap().iter().any(|r| r[0] == "מאיה"));
    }

    #[test]
    fn days_round_trip() {
        for f in (-1_000_000..1_200_000).step_by(37) {
            let (y, m, d) = greg_from_fixed(f);
            assert_eq!(fixed_from_greg(y, m, d), f);
            let (y, m, d) = jul_from_fixed(f);
            assert_eq!(fixed_from_jul(y, m, d), f);
            if f > HEB_EPOCH {
                let (y, m, d) = heb_from_fixed(f);
                assert_eq!(fixed_from_heb(y, m, d), f, "{} {} {}", y, m, d);
            }
            if f >= ISL_EPOCH {
                let (y, m, d) = hijri_from_fixed(f);
                assert_eq!(fixed_from_hijri(y, m, d), f);
            }
        }
        assert_eq!(fixed_from_greg(1, 1, 1), 1);
        assert_eq!(fmod(fixed_from_greg(2026, 12, 15), 7), 2); // a Tuesday
        assert_eq!(fixed_from_jul(1582, 10, 5), fixed_from_greg(1582, 10, 15));
        assert_eq!(fixed_from_jul(-3760, 10, 7), HEB_EPOCH);
    }

    #[test]
    fn known_days() {
        // the days checked against the calendars as they are printed
        let h = |y, m, d| heb_from_fixed(fixed_from_greg(y, m, d));
        assert_eq!(h(2026, 12, 15), (5787, 10, 5)); // ה׳ טבת תשפ״ז
        assert_eq!(h(2025, 9, 23), (5786, 7, 1)); // ראש השנה תשפ״ו
        assert_eq!(h(2024, 3, 24), (5784, 13, 14)); // פורים, אדר ב׳ תשפ״ד
        assert_eq!(h(2000, 1, 1), (5760, 10, 23));
        assert_eq!(h(1948, 5, 14), (5708, 2, 5));
        for y in [5700, 5784, 5785, 5786, 5787, 5790] {
            assert!(matches!(heb_year_days(y), 353 | 354 | 355 | 383 | 384 | 385));
            // Rosh Hashana never falls on Sunday, Wednesday or Friday
            assert!(![0, 3, 5].contains(&fmod(heb_new_year(y), 7)), "{}", y);
        }
        assert_eq!(hijri_from_fixed(fixed_from_greg(2026, 12, 15)).0, 1448);
    }

    #[test]
    fn years_and_letters() {
        assert_eq!(heb_year_text(5787, true), "ה'תשפ\"ז");
        assert_eq!(heb_year_text(5787, false), "תשפ\"ז");
        assert_eq!(year_of_letters("ה׳תשפ״ז"), Some(5787));
        assert_eq!(year_of_letters("תשפ\"ז"), Some(5787));
        assert_eq!(number_letters(5787), "ה'תשפ\"ז");
        assert_eq!(number_letters(15), "ט\"ו");
        assert_eq!(number_letters(1000), "א'");
        let r = year(&of(json!({"era": "churban2", "n": 1957}))).unwrap();
        assert_eq!(r["am"], 5785);
        let r = year(&of(json!({"era": "ce", "n": 2026}))).unwrap();
        assert_eq!(r["am"], 5786);
    }

    #[test]
    fn diff_and_add() {
        let g = |y, m, d| json!({"cal": "g", "y": y, "m": m, "d": d});
        let r = diff(&of(json!({"a": g(2000, 1, 1), "b": g(2026, 12, 15)}))).unwrap();
        assert_eq!(r["g"], json!([26, 11, 14]));
        assert_eq!(r["days"], fixed_from_greg(2026, 12, 15) - fixed_from_greg(2000, 1, 1));
        let h = |y, m, d| json!({"cal": "h", "y": y, "m": m, "d": d});
        let r = diff(&of(json!({"a": h(5784, 7, 1), "b": h(5787, 7, 1)}))).unwrap();
        assert_eq!(r["h"], json!([3, 0, 0]));
        let r = add(&of(json!({"date": h(5784, 13, 14), "n": 1, "unit": "y", "by": "h"}))).unwrap();
        assert_eq!((r["h"]["m"].as_i64(), r["h"]["d"].as_i64()), (Some(12), Some(14))); // Adar II → Adar
        let r = add(&of(json!({"date": h(5787, 6, 29), "n": 1, "unit": "m", "by": "h"}))).unwrap();
        assert_eq!((r["h"]["y"].as_i64(), r["h"]["m"].as_i64()), (Some(5788), Some(7)));
        assert!(info(&of(json!({"cal": "h", "y": 5786, "m": 13, "d": 1}))).is_err()); // a plain year
        let r = info(&of(json!({"cal": "g", "y": 2026, "m": 12, "d": 15, "eve": true}))).unwrap();
        assert_eq!((r["h"]["d"].as_i64(), r["g"]["d"].as_i64()), (Some(6), Some(15)));
        assert_eq!(r["dowName"], "יום שלישי בערב, ליל יום רביעי");
    }

    #[test]
    fn gematria() {
        let w = words_of("בְּרֵאשִׁית");
        assert_eq!(value(&w, "std"), 913);
        assert_eq!(value(&words_of("אמן"), "big"), 741);
        assert_eq!(value(&words_of("יהוה"), "small"), 17);
        assert_eq!(value(&words_of("תת"), "ord"), 44);
        assert_eq!(value(&words_of("א"), "milui"), 111);
        assert_eq!(value(&words_of("אב גד"), "kolel"), 12);
        assert_eq!(swap("אב", true), "תש");
        assert_eq!(swap("בבל", true), "ששך");
        assert_eq!(swap("אל", false), "לא");
        assert_eq!(calc("תשפ\"ז - תר\"ח").unwrap()["value"], 179);
        assert_eq!(calc("ה'תשפז + 3").unwrap()["letters"], "ה'תש\"צ");
        assert_eq!(calc("(ק + כ) * 2").unwrap()["value"], 240);
        assert!(calc("5 / 0").is_err());
        assert_eq!(gem("26").unwrap()["letters"], "כ\"ו");
    }
}
