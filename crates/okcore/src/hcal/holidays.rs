//! What falls on a day: festivals, fasts, Rosh Chodesh, the special Shabbatot, the Omer, the tekufot, and the
//! user's own days (yahrzeits, birthdays …).
use super::*;
use std::collections::HashMap;

/// kinds: yt = yom tov, chol = chol hamoed, fast, rc = rosh chodesh, minor = chanuka, purim …, shabbat = a special
/// Shabbat, erev, info = a note (tekufa, the molad, ותן טל ומטר …)
pub type Item = (String, &'static str);

#[derive(Default)]
pub struct YearCache {
    years: HashMap<(i64, bool, bool, bool, Vec<String>), HashMap<i64, Vec<Item>>>,
}
impl YearCache {
    pub fn items(&mut self, rd: i64, o: &Opts) -> Vec<Item> {
        let (y, _, _) = hebrew_from_fixed(rd);
        let map = self.years.entry((y, o.israel, o.ashkenaz, o.walled, o.hide.clone())).or_insert_with(|| {
            let mut m: HashMap<i64, Vec<Item>> = HashMap::new();
            for (d, t, k) in year(y, o) {
                m.entry(d).or_default().push((t, k));
            }
            m
        });
        map.get(&rd).cloned().unwrap_or_default()
    }
}

/// The groups of days a user may leave out (`S.cal.hide`): (id, name). The festivals themselves, chol hamoed, Chanuka
/// and Purim are always told.
pub const GROUPS: [(&str, &str); 8] = [
    ("rc", "ראשי חודשים"),
    ("fast", "תעניות"),
    ("erev", "ערבי חג"),
    ("small", "ימים קטנים (אסרו חג, ט\"ו בשבט, פסח שני, ל\"ג בעומר, ט\"ו באב ודומיהם)"),
    ("shabbat", "שבתות מיוחדות (שובה, שקלים, זכור, חזון ודומיהן)"),
    ("mev", "שבת מברכים והמולד"),
    ("tekufa", "תקופות"),
    ("notes", "הערות (תחילת הסליחות, ותן טל ומטר)"),
];

/// The group a day belongs to; none = always told
fn group(t: &str, k: &str) -> Option<&'static str> {
    Some(match k {
        "rc" => "rc",
        "fast" => "fast",
        "erev" => "erev",
        "shabbat" if t.starts_with("שבת מברכים") => "mev",
        "shabbat" => "shabbat",
        "info" if t.starts_with("מולד") => "mev",
        "info" if t.starts_with("תקופת") => "tekufa",
        "info" => "notes",
        "minor" if t.starts_with("חנוכה") || (t.contains("פורים") && !t.contains("קטן")) || t == "ברכת החמה" => return None,
        "minor" => "small",
        _ => return None,
    })
}

/// Every special day of the Hebrew year y (Tishrei to Elul), in order, without the groups the user left out.
pub fn year(y: i64, o: &Opts) -> Vec<(i64, String, &'static str)> {
    let il = o.israel;
    let mut v: Vec<(i64, String, &'static str)> = Vec::new();
    let h = |m: i64, d: i64| fixed_from_hebrew(y, m, d);
    let mut add = |rd: i64, t: &str, k: &'static str| v.push((rd, t.to_string(), k));
    let adar = if is_leap(y) { ADAR2 } else { ADAR };
    // ---- Tishrei
    add(h(7, 1), "ראש השנה", "yt");
    add(h(7, 2), "ראש השנה (יום ב')", "yt");
    let g = h(7, 3);
    if dow(g) == 6 {
        add(g + 1, "צום גדליה (נדחה)", "fast");
    } else {
        add(g, "צום גדליה", "fast");
    }
    add(shabbat_on_or_after(h(7, 3)), "שבת שובה", "shabbat");
    add(h(7, 9), "ערב יום הכיפורים", "erev");
    add(h(7, 10), "יום הכיפורים", "yt");
    add(h(7, 14), "ערב סוכות", "erev");
    add(h(7, 15), "סוכות", "yt");
    let ch_from = if il {
        16
    } else {
        add(h(7, 16), "סוכות (יום ב')", "yt");
        17
    };
    for d in ch_from..=20 {
        add(h(7, d), &format!("חול המועד סוכות{}", if dow(h(7, d)) == 6 { " – שבת חול המועד" } else { "" }), "chol");
    }
    add(h(7, 21), "הושענא רבה", "chol");
    if il {
        add(h(7, 22), "שמיני עצרת – שמחת תורה", "yt");
        add(h(7, 23), "אסרו חג", "minor");
    } else {
        add(h(7, 22), "שמיני עצרת", "yt");
        add(h(7, 23), "שמחת תורה", "yt");
        add(h(7, 24), "אסרו חג", "minor");
    }
    if il {
        add(h(8, 7) - 1, "מתחילים לשאול ותן טל ומטר בארץ ישראל (בערבית של ליל ז' חשון)", "info");
    }
    // ---- Chanuka, the fasts and the months of winter
    for i in 0..8 {
        let d = h(9, 25) + i;
        add(d, &if i == 7 { "חנוכה – נר ח' (זאת חנוכה)".to_string() } else { format!("חנוכה – נר {}", ["א'", "ב'", "ג'", "ד'", "ה'", "ו'", "ז'"][i as usize]) }, "minor");
    }
    add(h(9, 25) - 1, "ערב חנוכה", "erev");
    add(h(10, 10), "עשרה בטבת", "fast");
    add(h(11, 15), "ט\"ו בשבט", "minor");
    if is_leap(y) {
        add(h(12, 14), "פורים קטן", "minor");
        add(h(12, 15), "שושן פורים קטן", "minor");
    }
    add(on_or_before(6, h(adar, 1)), "שבת שקלים", "shabbat");
    let te = h(adar, 13);
    add(if dow(te) == 6 { te - 2 } else { te }, if dow(te) == 6 { "תענית אסתר (מוקדם)" } else { "תענית אסתר" }, "fast");
    add(on_or_before(6, h(adar, 13)), "שבת זכור", "shabbat");
    if !o.walled {
        add(h(adar, 14), "פורים", "minor");
        add(h(adar, 15), if dow(h(adar, 15)) == 6 { "שושן פורים (בירושלים: פורים המשולש)" } else { "שושן פורים" }, "minor");
    } else if dow(h(adar, 15)) == 6 {
        // the 15th on Shabbat: the days of Purim are three
        for (i, n) in ["א'", "ב'", "ג'"].iter().enumerate() {
            add(h(adar, 14 + i as i64), &format!("פורים המשולש – יום {n}"), "minor");
        }
    } else {
        add(h(adar, 14), "פורים בערים הפרוזות", "minor");
        add(h(adar, 15), "פורים (בערים המוקפות חומה)", "minor");
    }
    let hachodesh = on_or_before(6, h(1, 1));
    add(hachodesh - 7, "שבת פרה", "shabbat");
    add(hachodesh, "שבת החודש", "shabbat");
    // ---- Nisan
    add(on_or_before(6, h(1, 14)), "שבת הגדול", "shabbat");
    let tb = h(1, 14);
    add(if dow(tb) == 6 { tb - 2 } else { tb }, if dow(tb) == 6 { "תענית בכורות (מוקדם)" } else { "תענית בכורות" }, "fast");
    add(h(1, 14), "ערב פסח", "erev");
    add(h(1, 15), "פסח", "yt");
    let ch_from = if il {
        16
    } else {
        add(h(1, 16), "פסח (יום ב')", "yt");
        17
    };
    for d in ch_from..=20 {
        add(h(1, d), &format!("חול המועד פסח{}", if dow(h(1, d)) == 6 { " – שבת חול המועד" } else { "" }), "chol");
    }
    add(h(1, 21), "שביעי של פסח", "yt");
    if il {
        add(h(1, 22), "אסרו חג", "minor");
    } else {
        add(h(1, 22), "אחרון של פסח", "yt");
        add(h(1, 23), "אסרו חג", "minor");
    }
    add(h(2, 14), "פסח שני", "minor");
    add(h(2, 18), "ל\"ג בעומר", "minor");
    // ---- Sivan
    add(h(3, 5), "ערב שבועות", "erev");
    add(h(3, 6), "שבועות", "yt");
    if il {
        add(h(3, 7), "אסרו חג", "minor");
    } else {
        add(h(3, 7), "שבועות (יום ב')", "yt");
        add(h(3, 8), "אסרו חג", "minor");
    }
    // ---- the summer fasts
    let t17 = h(4, 17);
    add(if dow(t17) == 6 { t17 + 1 } else { t17 }, if dow(t17) == 6 { "שבעה עשר בתמוז (נדחה)" } else { "שבעה עשר בתמוז" }, "fast");
    let av9 = h(5, 9);
    add(on_or_before(6, av9), "שבת חזון", "shabbat");
    if dow(av9) == 6 {
        add(av9 + 1, "תשעה באב (נדחה)", "fast");
    } else {
        add(av9 - 1, "ערב תשעה באב", "erev");
        add(av9, "תשעה באב", "fast");
    }
    add(shabbat_on_or_after(av9 + 1), "שבת נחמו", "shabbat");
    add(h(5, 15), "ט\"ו באב", "minor");
    // ---- Elul: the selichot, Erev Rosh Hashana
    let rh_next = new_year(y + 1);
    if o.ashkenaz {
        // from the night after the Shabbat before Rosh Hashana; a week earlier when it falls on Monday or Tuesday
        let mut s = on_or_before(6, rh_next - 1);
        if rh_next - s < 4 {
            s -= 7;
        }
        add(s, "במוצאי שבת: תחילת אמירת הסליחות", "info");
    } else {
        add(h(6, 2), "תחילת אמירת הסליחות", "info");
    }
    add(rh_next - 1, "ערב ראש השנה", "erev");
    // ---- Rosh Chodesh and Shabbat Mevarchim
    for m in months_of(y) {
        if m == 7 {
            continue;
        }
        let first = h(m, 1);
        let name = format!("ראש חודש {}", month_name(y, m));
        let prev_len = month_len(hebrew_from_fixed(first - 1).0, hebrew_from_fixed(first - 1).1);
        let start = if prev_len == 30 { first - 1 } else { first };
        if prev_len == 30 {
            add(first - 1, &name, "rc");
        }
        add(first, &name, "rc");
        let mev = on_or_before(6, start - 1);
        add(mev, &format!("שבת מברכים חודש {} – המולד: {}", month_name(y, m), molad_text(y, m)), "shabbat");
    }
    // Elul's Shabbat does not bless Tishrei: the molad of Tishrei is still told, as a note
    {
        let ml = molad_text(y + 1, 7);
        v.push((on_or_before(6, rh_next - 1), format!("מולד תשרי: {}", ml), "info"));
    }
    // ---- the tekufot (Shmuel) that fall in this year, ותן טל ומטר in the diaspora, ברכת החמה
    let (a, b) = (new_year(y), new_year(y + 1));
    for t in tekufot(a, b) {
        v.push((t.rd, format!("תקופת {} (לפי שמואל) בשעה {}:{:02}", t.name, t.hour, t.minute), "info"));
        if t.name == "תשרי" && !il {
            v.push((t.rd + if t.hour >= 18 { 1 } else { 0 } + 58, "מתחילים לשאול ותן טל ומטר בחוץ לארץ (בערבית)".into(), "info"));
        }
        if t.name == "ניסן" && t.hour == 18 && t.rd_birkat {
            v.push((t.rd + 1, "ברכת החמה".into(), "minor"));
        }
    }
    if !o.hide.is_empty() {
        v.retain(|(_, t, k)| !group(t, k).is_some_and(|g| o.hide.iter().any(|x| x == g)));
    }
    v.sort_by_key(|x| x.0);
    v
}

pub struct Tekufa {
    pub rd: i64,
    pub name: &'static str,
    pub hour: i64,
    pub minute: i64,
    pub rd_birkat: bool,
}
/// The tekufot of Shmuel (each 91 days 7½ hours) between the days a and b. Anchor: the tekufa of Nisan of 5769
/// fell on Tuesday 7 April 2009 at 6 PM (Jerusalem mean time), the beginning of Wednesday: ברכת החמה, every 28 years.
pub fn tekufot(a: i64, b: i64) -> Vec<Tekufa> {
    const NAMES: [&str; 4] = ["ניסן", "תמוז", "תשרי", "טבת"];
    let anchor = fixed_from_greg(2009, 4, 7) * 24 + 18; // in hours
    let step = 91 * 24 + 7; // and a half: counted in half hours below
    let anchor2 = anchor * 2;
    let step2 = step * 2 + 1;
    let from2 = a * 48;
    let mut k = (from2 - anchor2).div_euclid(step2);
    let mut out = Vec::new();
    loop {
        let t2 = anchor2 + k * step2;
        let rd = t2.div_euclid(48);
        if rd >= b {
            break;
        }
        if rd >= a {
            let half = t2.rem_euclid(48);
            let n = k.rem_euclid(4) as usize;
            out.push(Tekufa { rd, name: NAMES[n], hour: half / 2, minute: (half % 2) * 30, rd_birkat: n == 0 && k.rem_euclid(112) == 0 });
        }
        k += 1;
    }
    out
}

/// The day of the Omer (1–49), counted on the day itself (the count was said the night before)
pub fn omer(rd: i64) -> Option<i64> {
    let (y, _, _) = hebrew_from_fixed(rd);
    let first = fixed_from_hebrew(y, 1, 16);
    let n = rd - first + 1;
    if (1..=49).contains(&n) {
        Some(n)
    } else {
        None
    }
}

/// The count of the Omer said on the evening before the day `n` (1–49), in the words of the count
pub fn omer_text(n: i64, ashkenaz: bool) -> String {
    const ONES: [&str; 10] = ["", "אחד", "שנים", "שלושה", "ארבעה", "חמישה", "שישה", "שבעה", "שמונה", "תשעה"];
    const TENS: [&str; 5] = ["", "עשרה", "עשרים", "שלושים", "ארבעים"];
    let days = match n {
        1 => "יום אחד".to_string(),
        2 => "שני ימים".to_string(),
        3..=9 => format!("{} ימים", ONES[n as usize]),
        10 => "עשרה ימים".to_string(),
        11 => "אחד עשר יום".to_string(),
        12 => "שנים עשר יום".to_string(),
        13..=19 => format!("{} עשר יום", ONES[(n - 10) as usize]),
        _ if n % 10 == 0 => format!("{} יום", TENS[(n / 10) as usize]),
        _ => format!("{} ו{} יום", ONES[(n % 10) as usize], TENS[(n / 10) as usize]),
    };
    let (w, d) = (n / 7, n % 7);
    let weeks = match w {
        0 => String::new(),
        1 => "שבוע אחד".into(),
        2 => "שני שבועות".into(),
        _ => format!("{} שבועות", ONES[w as usize]),
    };
    let rest = match d {
        0 => String::new(),
        1 => " ויום אחד".into(),
        2 => " ושני ימים".into(),
        _ => format!(" ו{} ימים", ONES[d as usize]),
    };
    let tail = if ashkenaz { "לעומר" } else { "בעומר" };
    if w == 0 {
        format!("היום {days} {tail}")
    } else {
        format!("היום {days}, שהם {weeks}{rest}, {tail}")
    }
}

/// The list of the year for the window: every item with its date
pub fn year_list(y: i64, o: &Opts) -> Vec<Value> {
    year(y, o)
        .into_iter()
        .map(|(rd, t, k)| {
            let (_, m, d) = hebrew_from_fixed(rd);
            json!({ "rd": rd, "date": iso(rd), "t": t, "k": k, "dow": dow(rd), "hd": o.day(d), "hm": month_name(hebrew_from_fixed(rd).0, m) })
        })
        .collect()
}

/// The user's own days that fall on rd. An event: {id, name, kind: "yahrzeit"|"birthday"|"other", cal: "h"|"g",
/// y, m, d (of its own calendar), note?, once?}. A Hebrew date falls every year on the same day of the same month;
/// a day the month lacks in that year (30 Cheshvan or Kislev, 30 Adar I) falls on the month's last day; Adar of a
/// common year falls on Adar II in a leap year (for a yahrzeit, `adar1: true` keeps it in Adar I).
pub fn personal(rd: i64, events: &[Value]) -> Vec<Value> {
    let mut out = Vec::new();
    if events.is_empty() {
        return out;
    }
    let (hy, hm, hd) = hebrew_from_fixed(rd);
    let (gy, gm, gd) = greg_from_fixed(rd);
    for e in events {
        let n = |k: &str| e.get(k).and_then(|v| v.as_i64()).unwrap_or(0);
        let (ey, em, ed) = (n("y"), n("m"), n("d"));
        if em == 0 || ed == 0 {
            continue;
        }
        let once = e.get("once").and_then(|v| v.as_bool()).unwrap_or(false);
        let hebrew = e.get("cal").and_then(|v| v.as_str()).unwrap_or("h") != "g";
        let (hit, years) = if hebrew {
            if once {
                (ey == hy && em == hm && ed == hd, 0)
            } else if ey != 0 && hy < ey {
                (false, 0)
            } else {
                // the month in this year
                let mut m = em;
                let src_leap = ey != 0 && is_leap(ey);
                if m == 13 && !is_leap(hy) {
                    m = 12;
                } else if m == 12 && !src_leap && is_leap(hy) && !e.get("adar1").and_then(|v| v.as_bool()).unwrap_or(false) {
                    m = 13;
                }
                let d = ed.min(month_len(hy, m));
                (m == hm && d == hd, hy - ey)
            }
        } else if once {
            (ey == gy && em == gm && ed == gd, 0)
        } else if ey != 0 && gy < ey {
            (false, 0)
        } else {
            // 29 February in a common year: on 28 February
            let d = ed.min(greg_month_len(gy, em));
            (em == gm && d == gd, gy - ey)
        };
        if !hit {
            continue;
        }
        let kind = e.get("kind").and_then(|v| v.as_str()).unwrap_or("other");
        let name = e.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let label = match kind {
            "yahrzeit" => format!(
                "יום פטירת {}{}",
                name,
                match years {
                    _ if ey == 0 || once => String::new(),
                    1 => " (שנה אחת)".into(),
                    n if n > 1 => format!(" ({n} שנים)"),
                    _ => String::new(),
                }
            ),
            "birthday" => format!("יום הולדת {}{}", name, if ey != 0 && years > 0 { format!(" ({})", years) } else { String::new() }),
            _ => name.to_string(),
        };
        out.push(json!({ "t": label, "k": "ev", "id": e.get("id").cloned().unwrap_or(Value::Null), "note": e.get("note").cloned().unwrap_or(Value::Null), "color": e.get("color").cloned().unwrap_or(Value::Null) }));
    }
    out
}
