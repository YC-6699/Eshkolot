//! Daily learning: what is learnt on a day in the known cycles. The cycles' tables (`learn.json`: the dapim of
//! the Bavli and the Yerushalmi, the mishnayot of each chapter, the chapters of the Rambam and of Nach, the Kitzur's
//! days) and their starting dates are those of hebcal's @hebcal/learning (BSD-2-Clause, © hebcal), turned into
//! Hebrew names; the arithmetic is written here again.
use super::*;
use std::sync::OnceLock;

struct Data {
    bavli: Vec<(String, i64)>,
    mishna: Vec<(String, Vec<i64>)>,
    rambam: Vec<(String, i64)>,
    nach: Vec<(String, i64)>,
    yerushalmi: Vec<(String, i64)>,
    kitzur: Value,
}
fn data() -> &'static Data {
    static D: OnceLock<Data> = OnceLock::new();
    D.get_or_init(|| {
        let v: Value = serde_json::from_str(include_str!("learn.json")).expect("learn.json");
        let pairs = |k: &str| -> Vec<(String, i64)> { v[k].as_array().unwrap().iter().map(|x| (x[0].as_str().unwrap().to_string(), x[1].as_i64().unwrap())).collect() };
        Data {
            bavli: pairs("bavli"),
            mishna: v["mishna"].as_array().unwrap().iter().map(|x| (x[0].as_str().unwrap().to_string(), x[1].as_array().unwrap().iter().map(|n| n.as_i64().unwrap()).collect())).collect(),
            rambam: pairs("rambam"),
            nach: pairs("nach"),
            yerushalmi: pairs("yerushalmi"),
            kitzur: v["kitzur"].clone(),
        }
    })
}

/// The cycles the window may ask for, in their order: (id, name)
pub const CYCLES: &[(&str, &str)] = &[
    ("daf", "דף יומי בבלי"),
    ("yeru", "דף יומי ירושלמי"),
    ("mishna", "משנה יומית"),
    ("rambam3", "רמב\"ם – שלושה פרקים"),
    ("rambam1", "רמב\"ם – פרק אחד"),
    ("halacha", "קיצור שולחן ערוך יומי"),
    ("nach", "נ\"ך יומי"),
    ("tehillim", "תהילים לפי ימי החודש"),
    ("tehillimw", "תהילים לפי ימי השבוע"),
    ("avot", "פרקי אבות (שבתות הקיץ)"),
];

fn h(n: i64) -> String {
    crate::hebnum::heb(n)
}

/// One cycle's learning of the day: {k, name, t (what to learn), open: {book, ch?, daf?, siman?}}
pub fn one(id: &str, rd: i64, o: &Opts) -> Option<Value> {
    let name = CYCLES.iter().find(|c| c.0 == id)?.1;
    let (t, open) = match id {
        "daf" => {
            let (m, daf) = daf_yomi(rd)?;
            (format!("{} {}", m, h(daf)), json!({ "kind": "bavli", "book": m, "daf": daf }))
        }
        "yeru" => {
            let (m, daf) = yerushalmi(rd)?;
            (format!("{} {}", m, h(daf)), json!({ "kind": "yerushalmi", "book": m, "daf": daf }))
        }
        "mishna" => {
            let [(m1, c1, v1), (m2, c2, v2)] = mishna(rd)?;
            let t = if m1 == m2 && c1 == c2 {
                format!("{} {}, {}–{}", m1, h(c1), h(v1), h(v2))
            } else if m1 == m2 {
                format!("{} {}, {} – {}, {}", m1, h(c1), h(v1), h(c2), h(v2))
            } else {
                format!("{} {}, {} – {} {}, {}", m1, h(c1), h(v1), m2, h(c2), h(v2))
            };
            (t, json!({ "kind": "mishna", "book": m1, "ch": c1, "v": v1 }))
        }
        "rambam1" => {
            let (b, c) = rambam(rd, 1)?.into_iter().next()?;
            (format!("{} {}", b, c), json!({ "kind": "rambam", "book": b, "ch": first_num(&c) }))
        }
        "rambam3" => {
            let r = rambam(rd, 3)?;
            let mut parts: Vec<String> = Vec::new();
            let mut last = String::new();
            for (b, c) in &r {
                if *b == last {
                    parts.push(c.clone());
                } else {
                    parts.push(format!("{} {}", b, c));
                    last = b.clone();
                }
            }
            (parts.join(", "), json!({ "kind": "rambam", "book": r[0].0, "ch": first_num(&r[0].1) }))
        }
        "nach" => {
            let (b, c) = nach(rd)?;
            (format!("{} {}", b, h(c)), json!({ "kind": "tanakh", "book": b, "ch": c }))
        }
        "tehillim" => {
            let (a, b) = tehillim_month(rd);
            (a.clone() + "–" + &b, json!({ "kind": "tanakh", "book": "תהלים", "ch": first_num(&a) }))
        }
        "tehillimw" => {
            const W: [(i64, i64); 7] = [(1, 29), (30, 50), (51, 72), (73, 89), (90, 106), (107, 119), (120, 150)];
            let (a, b) = W[dow(rd) as usize];
            (format!("{}–{}", h(a), h(b)), json!({ "kind": "tanakh", "book": "תהלים", "ch": a }))
        }
        "halacha" => {
            let (a, b) = kitzur(rd)?;
            if b.is_empty() {
                return Some(json!({ "k": id, "name": name, "t": a, "open": { "kind": "kitzur", "book": "קיצור שולחן ערוך", "ch": 1 } }));
            }
            let same = a.split(',').next() == b.split(',').next();
            let t = if same { format!("סימן {} – {}", a, b.split_once(", ").map(|x| x.1).unwrap_or(&b)) } else { format!("סימן {} – סימן {}", a, b) };
            (t, json!({ "kind": "kitzur", "book": "קיצור שולחן ערוך", "ch": first_num(&a) }))
        }
        "avot" => {
            let p = avot(rd, o.israel)?;
            (format!("פרק {}", p.iter().map(|n| h(*n)).collect::<Vec<_>>().join(" ו")), json!({ "kind": "mishna", "book": "אבות", "ch": p[0], "v": 1 }))
        }
        _ => return None,
    };
    Some(json!({ "k": id, "name": name, "t": t, "open": open }))
}
fn first_num(s: &str) -> i64 {
    let w: String = s.chars().take_while(|c| !matches!(c, ':' | '–' | '-' | ',' | ' ')).collect();
    crate::hebnum::gem(&w).map(|n| n as i64).unwrap_or(1)
}

pub fn day(rd: i64, o: &Opts) -> Vec<Value> {
    o.learn.iter().filter_map(|id| one(id, rd, o)).collect()
}

/// Daf Yomi: from 11 September 1923; Shekalim has 22 dapim from the 8th cycle (24 June 1975), before it 13
pub fn daf_yomi(rd: i64) -> Option<(String, i64)> {
    let d = data();
    let old_start = fixed_from_greg(1923, 9, 11);
    let new_start = fixed_from_greg(1975, 6, 24);
    if rd < old_start {
        return None;
    }
    let (cycle, day) = if rd >= new_start { (8 + (rd - new_start) / 2711, (rd - new_start) % 2711) } else { (1 + (rd - old_start) / 2702, (rd - old_start) % 2702) };
    let mut so_far = 0;
    for (i, (name, last)) in d.bavli.iter().enumerate() {
        let last = if i == 4 && cycle < 8 { 13 } else { *last };
        so_far += last - 1;
        if day < so_far {
            let off = match i {
                36 => 21,
                37 => 24,
                38 => 32,
                _ => 0,
            };
            return Some((name.clone(), last + 1 - (so_far - day) + off));
        }
    }
    None
}

/// Mishna Yomit: two mishnayot a day, from 20 May 1947
pub fn mishna(rd: i64) -> Option<[(String, i64, i64); 2]> {
    let d = data();
    let start = fixed_from_greg(1947, 5, 20);
    if rd < start {
        return None;
    }
    let total: i64 = d.mishna.iter().map(|(_, v)| v.iter().sum::<i64>()).sum();
    let n = ((rd - start) % (total / 2)) * 2;
    let at = |mut k: i64| -> (String, i64, i64) {
        for (name, chs) in &d.mishna {
            for (c, cnt) in chs.iter().enumerate() {
                if k < *cnt {
                    return (name.clone(), c as i64 + 1, k + 1);
                }
                k -= cnt;
            }
        }
        (String::new(), 0, 0)
    };
    Some([at(n), at(n + 1)])
}

/// The Rambam: one or three chapters a day, from 29 April 1984 (1017 chapters)
pub fn rambam(rd: i64, per: i64) -> Option<Vec<(String, String)>> {
    let d = data();
    let start = fixed_from_greg(1984, 4, 29);
    if rd < start {
        return None;
    }
    const FIRST4: [[&str; 3]; 4] = [["א–כא", "כב–לג", "לד–מה"], ["א–פג", "פד–קסו", "קסז–רמח"], ["א–קכב", "קכג–רמה", "רמו–שסה"], ["א–ד", "ה–ט", "י–יד"]];
    let mut books: Vec<(String, i64)> = d.rambam.clone();
    if per == 3 {
        books[15].1 = 5; // סדר התפילה has one more day in the cycle of three
        books[20].1 = 8; // the last two chapters of חמץ ומצה are one day
    }
    let get = |mut idx: i64| -> (String, String) {
        for (j, (name, ch)) in books.iter().enumerate() {
            if idx < *ch {
                let c = idx + 1;
                let lbl = if j < 4 { format!("({})", FIRST4[j][(c - 1) as usize]) } else { h(c) };
                return (name.clone(), lbl);
            }
            idx -= ch;
        }
        (String::new(), String::new())
    };
    if per == 1 {
        let (b, mut c) = get((rd - start) % 1017);
        if b == "סדר התפילה" && c == h(4) {
            c = format!("{}–{}", h(4), h(5));
        }
        Some(vec![(b, c)])
    } else {
        let i = ((rd - start) % 339) * 3;
        let mut r = vec![get(i), get(i + 1), get(i + 2)];
        if r[0].0 == "הלכות חמץ ומצה" && r[0].1 == h(8) {
            r[0].1 = format!("{}–{}", h(8), h(9));
        }
        Some(r)
    }
}

/// Nach Yomi: a chapter a day, from 1 November 2007
pub fn nach(rd: i64) -> Option<(String, i64)> {
    let d = data();
    let start = fixed_from_greg(2007, 11, 1);
    if rd < start {
        return None;
    }
    let mut k = (rd - start) % 742;
    for (b, n) in &d.nach {
        if k < *n {
            return Some((b.clone(), k + 1));
        }
        k -= n;
    }
    None
}

/// Tehillim by the days of the month (a month of 29 days reads the 30th day's on the 29th)
pub fn tehillim_month(rd: i64) -> (String, String) {
    #[rustfmt::skip] // a table laid out by hand
    const S: [(&str, &str); 30] = [
        ("1", "9"), ("10", "17"), ("18", "22"), ("23", "28"), ("29", "34"), ("35", "38"), ("39", "43"), ("44", "48"), ("49", "54"), ("55", "59"),
        ("60", "65"), ("66", "68"), ("69", "71"), ("72", "76"), ("77", "78"), ("79", "82"), ("83", "87"), ("88", "89"), ("90", "96"), ("97", "103"),
        ("104", "105"), ("106", "107"), ("108", "112"), ("113", "118"), ("119:1", "119:96"), ("119:97", "119:176"), ("120", "134"), ("135", "139"), ("140", "144"), ("145", "150"),
    ];
    let (y, m, d) = hebrew_from_fixed(rd);
    let f = |s: &str| -> String { s.split(':').map(|n| h(n.parse().unwrap_or(0))).collect::<Vec<_>>().join(", ") };
    if d == 29 && month_len(y, m) == 29 {
        return (f("140"), f("150"));
    }
    let (a, b) = S[(d - 1) as usize];
    (f(a), f(b))
}

/// Yerushalmi Yomi (the Vilna edition): a daf a day from 2 February 1980, none on Yom Kippur and Tisha B'Av
pub fn yerushalmi(rd: i64) -> Option<(String, i64)> {
    let d = data();
    let start = fixed_from_greg(1980, 2, 2);
    if rd < start || yeru_skip(rd) {
        return None;
    }
    let total: i64 = d.yerushalmi.iter().map(|x| x.1).sum();
    let mut k = (readings_before(rd) - readings_before(start)).rem_euclid(total);
    for (m, n) in &d.yerushalmi {
        if k < *n {
            return Some((m.clone(), k + 1));
        }
        k -= n;
    }
    None
}
fn yeru_skip(rd: i64) -> bool {
    let (_, m, d) = hebrew_from_fixed(rd);
    (m == 7 && d == 10) || (m == 5 && ((d == 9 && dow(rd) != 6) || (d == 10 && dow(rd) == 0)))
}
/// the days before rd, less the days without a daf (two a year)
fn readings_before(rd: i64) -> i64 {
    let (y, _, _) = hebrew_from_fixed(rd);
    let mut n = 2 * y;
    if fixed_from_hebrew(y, 7, 10) < rd {
        n += 1;
    }
    let mut av9 = fixed_from_hebrew(y, 5, 9);
    if dow(av9) == 6 {
        av9 += 1;
    }
    if av9 < rd {
        n += 1;
    }
    rd - n
}

/// קיצור שולחן ערוך יומי (the cycle of a year, by the Hebrew date)
pub fn kitzur(rd: i64) -> Option<(String, String)> {
    let (y, m, d) = hebrew_from_fixed(rd);
    if d == 30 && ((m == 12 && is_leap(y)) || m == 8) {
        return None;
    }
    let key = match m {
        7 => "Tishrei",
        8 => "Cheshvan",
        9 => "Kislev",
        10 => "Tevet",
        11 => "Sh'vat",
        12 => "Adar",
        13 => "Leap Option A",
        1 => "Nisan",
        2 => "Iyyar",
        3 => "Sivan",
        4 => "Tamuz",
        5 => "Av",
        _ => "Elul",
    };
    let r = data().kitzur.get(key)?.get((d - 1) as usize)?.as_str()?;
    if r == "Klalim" {
        return Some(("כללים".to_string(), String::new()));
    }
    let (a, b) = r.split_once('-')?;
    let f = |s: &str| -> String {
        let (si, se) = s.split_once(':').unwrap_or((s, ""));
        let si = h(si.parse().unwrap_or(0));
        match se {
            "" => si,
            "E" => format!("{} (עד סופו)", si),
            n => format!("{}, {}", si, h(n.parse().unwrap_or(0))),
        }
    };
    Some((f(a), f(b)))
}

/// פרקי אבות on the Shabbatot of the summer, from the Shabbat after Pesach until Rosh Hashana
pub fn avot(rd: i64, israel: bool) -> Option<Vec<i64>> {
    if dow(rd) != 6 {
        return None;
    }
    let (y, _, _) = hebrew_from_fixed(rd);
    let pesach7 = fixed_from_hebrew(y, 1, 21);
    if rd <= pesach7 {
        return None;
    }
    let first = shabbat_on_or_after(pesach7 + 1);
    let mut week = (rd - first + 6).div_euclid(7);
    let mut skip = vec![];
    if !israel {
        skip.push(pesach7 + 1);
        skip.push(fixed_from_hebrew(y, 3, 7));
    }
    let av8 = fixed_from_hebrew(y, 5, 8);
    skip.push(av8);
    skip.push(av8 + 1);
    for s in skip {
        if s == rd {
            return None;
        }
        if s <= rd && dow(s) == 6 {
            week -= 1;
        }
    }
    if week < 0 {
        return None;
    }
    if week < 18 {
        return Some(vec![week % 6 + 1]);
    }
    let last = on_or_before(6, new_year(y + 1) - 1);
    let remain = (last - rd + 6).div_euclid(7);
    match remain {
        0 => Some(vec![5, 6]),
        1 => Some(vec![3, 4]),
        2 => Some(if week % 6 == 1 { vec![2] } else { vec![1, 2] }),
        3 => Some(vec![1]),
        _ => None,
    }
}
