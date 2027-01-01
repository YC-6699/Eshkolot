//! The times of a day as they are shown — one list, for the calendar tool and for the small calendar of the taskbar
//! alike: the opinions the user chose one by one (zmanim.rs), or, by his choice, all of them as a printed calendar
//! gives them (the owner's request, Dec 25 2026): "עתים לבינה" or "אור החיים". With them the candles, the end of
//! Shabbat and of a festival, the chametz on the eve of Pesach, and the minutes rounded to the strict side.
//!
//! How each printed calendar counts was worked out by the Tarichon's authors against the calendars themselves, and is
//! used with their permission; tests.rs holds it to the published times.
use super::zmanim::{self, at_zenith, dip, Place, Zman, PLACES};
use super::*;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Luach {
    /// the opinions chosen one by one
    #[default]
    Own,
    Itim,
    OrHaChaim,
}

impl Luach {
    pub fn of(s: &str) -> Luach {
        match s {
            "itim" => Luach::Itim,
            "ohc" => Luach::OrHaChaim,
            _ => Luach::Own,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Luach::Own => "",
            Luach::Itim => "itim",
            Luach::OrHaChaim => "ohc",
        }
    }
}

/// Which times of the day the user wants shown
#[derive(Clone, Debug, PartialEq)]
pub struct Want {
    pub luach: Luach,
    /// the times of a printed calendar the user does not want
    pub off: Vec<String>,
    /// the opinions chosen one by one, by their ids
    pub zm: Vec<String>,
    /// and those of the end of Shabbat and of a festival
    pub shab_end: Vec<String>,
    /// minutes before sunset for the candles, when the user set them; else as is common at the place
    pub candles: Option<i64>,
    /// the minutes to the strict side: the end of a time down, its beginning up; else to the nearest
    pub round: bool,
}

impl Default for Want {
    fn default() -> Want {
        Want { luach: Luach::Own, off: vec![], zm: ["netz", "shma_gra", "shkia", "tzeit85"].map(String::from).to_vec(), shab_end: ["tzeit85", "rt72"].map(String::from).to_vec(), candles: None, round: true }
    }
}

/// What a day is, as far as its times ask
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Holy {
    /// the eve of Shabbat or of a festival (a day of work before it)
    pub eve: bool,
    /// a festival on a Friday: candles are lit before its sunset too, for Shabbat
    pub friday: bool,
    /// Shabbat or a festival with a festival after it: its candles are lit in the evening, after the day went out
    pub evening: bool,
    /// Shabbat or a festival with a day of work after it
    pub ends: bool,
    pub shabbat: bool,
    pub erev_pesach: bool,
}

/// A time as it is shown: its moment in minutes after 0:00 UTC of the day; `hi` = the candles, the end of Shabbat
#[derive(Clone, Debug, PartialEq)]
pub struct Shown {
    pub id: String,
    pub name: String,
    pub t: f64,
    pub hi: bool,
}

/// How a city keeps the calendar עתים לבינה
struct City {
    name: &'static str,
    /// sunset, and the candles before it, as seen from the city's height
    high: bool,
    candles: i64,
    /// the end of Shabbat: degrees, or minutes after sunset; and minutes added
    end: End,
    /// טלית ותפילין, in degrees
    mish: f64,
}

#[derive(Clone, Copy)]
enum End {
    Deg(f64, f64),
    Min(f64),
}

const fn city(name: &'static str, high: bool, candles: i64) -> City {
    City { name, high, candles, end: End::Deg(8.5, 0.0), mish: 11.5 }
}

const CITIES: &[City] = &[
    city("ירושלים", true, 40),
    city("תל אביב", false, 22),
    city("חיפה", true, 30),
    city("ראשון לציון", false, 22),
    city("פתח תקווה", false, 40),
    city("אשדוד", true, 22),
    city("נתניה", false, 22),
    city("באר שבע", true, 20),
    city("בני ברק", false, 22),
    city("אשקלון", true, 20),
    city("רחובות", false, 22),
    city("הרצליה", false, 22),
    City { end: End::Min(45.0), ..city("חדרה", false, 30) },
    city("לוד", false, 30),
    city("רעננה", false, 22),
    city("טבריה", false, 30),
    city("צפת", true, 30),
    city("בית שמש", true, 40),
    city("קרית גת", false, 22),
    city("עכו", false, 30),
    city("עפולה", false, 30),
    city("כרמיאל", true, 30),
    city("קרית שמונה", false, 30),
    city("אריאל", true, 30),
    city("ביתר עילית", true, 40),
    city("אלעד", true, 30),
    City { mish: 10.5, ..city("מודיעין עילית", true, 30) },
    city("מעלה אדומים", false, 40),
    city("דימונה", true, 22),
    city("לונדון", false, 15),
    City { end: End::Deg(8.0, 0.0), mish: 11.0, ..city("מנצ'סטר", false, 15) },
    City { mish: 11.0, ..city("פריז", false, 18) },
    City { end: End::Deg(7.083, 3.0), mish: 10.5, ..city("יוהנסבורג", false, 18) },
    City { end: End::Min(45.0), ..city("בואנוס איירס", false, 18) },
];

/// The times of a printed calendar, in the order of the day: (id, name); the last three only on their days
#[rustfmt::skip]
pub const TIMES: &[(&str, &str)] = &[
    ("alot", "עלות השחר"),
    ("mish", "זמן טלית ותפילין"),
    ("netz", "הנץ החמה"),
    ("shma_mga", "סוף זמן קריאת שמע – מג\"א"),
    ("shma_gra", "סוף זמן קריאת שמע – גר\"א"),
    ("tfila_mga", "סוף זמן תפילה – מג\"א"),
    ("tfila_gra", "סוף זמן תפילה – גר\"א"),
    ("chatzot", "חצות היום"),
    ("mincha_g", "מנחה גדולה"),
    ("mincha_k", "מנחה קטנה"),
    ("plag", "פלג המנחה"),
    ("shkia", "שקיעת החמה"),
    ("tzeit", "צאת הכוכבים"),
    ("rt", "צאת הכוכבים לרבנו תם"),
];

struct Day {
    /// by the order of TIMES
    t: Vec<Option<f64>>,
    /// the end of eating chametz and of burning it
    chametz: [Option<f64>; 2],
    /// the sunset the candles are counted from, and their minutes
    candles: (Option<f64>, i64),
    end: Option<f64>,
}

fn hour(a: Option<f64>, b: Option<f64>, h: f64) -> Option<f64> {
    Some(a? + (b? - a?) * h / 12.0)
}

/// מנחה גדולה: half an hour zmanit after midday, and never less than half an hour
fn mincha(a: Option<f64>, b: Option<f64>) -> Option<f64> {
    Some(hour(a, b, 6.5)?.max(hour(a, b, 6.0)? + 30.0))
}

/// "אור החיים" (the calendar of the yeshiva, by Rabbi Ovadia Yosef): everything in minutes zmaniyot, from sunrise to
/// sunset as seen from the city's height; the sunrise shown is the plain's
fn or_hachaim(rd: i64, p: &Place, name: &str) -> Day {
    // the horizon's dip as that calendar has it, a little more than the plain geometry's
    let z = 90.0 + zmanim::SUN + 0.0347 * p.elev.max(0.0).sqrt();
    let (a, b) = (at_zenith(rd, p.lat, p.lon, z, true), at_zenith(rd, p.lat, p.lon, z, false));
    let h = |from: Option<f64>, n: f64| Some(from? + (b? - a?) / 12.0 * n);
    let (alot, tzeit) = (h(a, -1.2), h(b, 0.225));
    Day {
        t: vec![alot, h(a, -1.1), at_zenith(rd, p.lat, p.lon, 90.0 + zmanim::SUN, true), h(alot, 3.6), hour(a, b, 3.0), h(alot, 4.8), hour(a, b, 4.0), hour(a, b, 6.0), mincha(a, b), hour(a, b, 9.5), h(tzeit, -1.25), b, tzeit, h(b, 1.2)],
        chametz: [h(alot, 4.8), h(alot, 6.0)],
        candles: (b, if name == "ירושלים" { 40 } else { 20 }),
        end: b.map(|b| b + 30.0),
    }
}

/// "עתים לבינה": the GRA's day from sunrise to sunset in the plain; dawn and the Magen Avraham's day by 90 minutes "in
/// degrees" (72 abroad), the stars by 18 — each measured under the horizon that is seen —, sunset and the candles as
/// each city keeps them
fn itim(rd: i64, p: &Place, name: &str, israel: bool) -> Day {
    let other = city("", false, if israel { 20 } else { 18 });
    let c = CITIES.iter().find(|c| c.name == name).unwrap_or(&other);
    let z = |d: f64, m: bool| at_zenith(rd, p.lat, p.lon, 90.0 + d, m);
    let (a, b) = (z(zmanim::SUN, true), z(zmanim::SUN, false));
    let set = if c.high { z(zmanim::SUN + dip(p.elev), false) } else { b };
    let mga = zmanim::SUN + if israel { 18.9712 } else { 15.2193 };
    let (alot, night) = (z(mga, true), z(mga, false));
    Day {
        t: vec![
            alot,
            z(c.mish, true),
            a,
            hour(alot, night, 3.0),
            hour(a, b, 3.0),
            hour(alot, night, 4.0),
            hour(a, b, 4.0),
            hour(a, b, 6.0),
            mincha(a, b),
            hour(a, b, 9.5),
            hour(a, b, 10.75),
            set,
            z(zmanim::SUN + 3.8217, false),
            set.map(|s| s + 72.0),
        ],
        chametz: [hour(alot, night, 4.0), hour(alot, night, 5.0)],
        candles: (set, c.candles),
        end: match c.end {
            End::Deg(d, more) => z(d, false).map(|t| t + more),
            End::Min(m) => b.map(|b| b + m),
        },
    }
}

/// The candles of a festival's evening that follows a holy day: a time they are not lit before, one for each opinion
/// of the day's end that is shown (the owner's decision, Jan 2027)
const EVENING: &str = "candles_";
const NOT_BEFORE: &str = "הדלקת נרות לא לפני";

/// A time that ends something (קריאת שמע, sunset), or that is kept from before it (dawn, for a fast): the minutes
/// are rounded down for it; the others begin something, and are rounded up
fn ends(id: &str) -> bool {
    !id.starts_with(EVENING) && ["alot", "shma", "tfila", "chatzot", "shkia", "bhs_yereim", "candles", "chametz"].iter().any(|p| id.starts_with(p))
}

fn rounded(id: &str, t: f64, strict: bool) -> f64 {
    match (strict, ends(id)) {
        (false, _) => t.round(),
        (true, true) => (t + 1e-6).floor(),
        (true, false) => (t - 1e-6).ceil(),
    }
}

/// The minutes before sunset for the candles as is common at the place
fn common_candles(name: &str) -> i64 {
    PLACES.iter().find(|p| p.0 == name).map_or(18, |p| p.5)
}

/// The times of the day rd at a place, as the user wants them shown, in the order of the day
pub fn shown(rd: i64, p: &Place, name: &str, israel: bool, w: &Want, holy: Holy) -> Vec<Shown> {
    let mut v: Vec<Shown> = vec![];
    let mut add = |id: &str, name: String, t: Option<f64>, hi: bool| {
        if let Some(t) = t {
            v.push(Shown { id: id.to_string(), name, t: rounded(id, t, w.round), hi });
        }
    };
    let of = if holy.shabbat { "השבת" } else { "החג" };
    if w.luach == Luach::Own {
        let all = zmanim::times(rd, p);
        let get = |id: &String| all.iter().find(|x: &&Zman| x.0 == id);
        for (id, _, name, t) in w.zm.iter().filter_map(get) {
            add(id, name.to_string(), *t, false);
        }
        let sunset = all.iter().find(|x| x.0 == "shkia").and_then(|x| x.3);
        if holy.eve || holy.friday {
            add("candles", "הדלקת נרות".into(), sunset.map(|s| s - w.candles.unwrap_or_else(|| common_candles(name)) as f64), true);
        }
        if holy.ends || holy.evening {
            for (id, _, name, t) in w.shab_end.iter().filter_map(get) {
                let what = name.trim_start_matches("צאת הכוכבים").trim();
                let what = what.strip_prefix('(').and_then(|x| x.strip_suffix(')')).unwrap_or(what);
                let (id, first) = if holy.evening { (format!("{EVENING}{id}"), NOT_BEFORE.to_string()) } else { (id.to_string(), format!("צאת {of}")) };
                add(&id, if what.is_empty() { first } else { format!("{first} – {what}") }, *t, true);
            }
        }
    } else {
        let d = if w.luach == Luach::Itim { itim(rd, p, name, israel) } else { or_hachaim(rd, p, name) };
        for ((id, name), t) in TIMES.iter().zip(&d.t) {
            // רבנו תם is said when Shabbat or the festival ends, as the calendars print it
            if !w.off.iter().any(|x| x == id) && (*id != "rt" || holy.ends) {
                add(id, name.to_string(), *t, false);
            }
        }
        if holy.erev_pesach {
            add("chametz1", "סוף זמן אכילת חמץ".into(), d.chametz[0], true);
            add("chametz2", "סוף זמן ביעור חמץ".into(), d.chametz[1], true);
        }
        if holy.eve || holy.friday {
            add("candles", "הדלקת נרות".into(), d.candles.0.map(|s| s - w.candles.unwrap_or(d.candles.1) as f64), true);
        }
        if holy.evening {
            add(&format!("{EVENING}end"), NOT_BEFORE.into(), d.end, true);
        }
        if holy.ends {
            add("end", format!("צאת {of}"), d.end, true);
        }
    }
    v.sort_by(|a, b| a.t.total_cmp(&b.t));
    v
}

/// What the day rd is, for its times
pub fn holy(rd: i64, israel: bool) -> Holy {
    let o = Opts { israel, ashkenaz: false, learn: vec![], events: vec![], hide: vec![], walled: false, plain_day: false };
    let mut yc = holidays::YearCache::default();
    let mut on = |rd: i64| dow(rd) == 6 || yc.items(rd, &o).iter().any(|(_, k)| *k == "yt");
    let (now, next) = (on(rd), on(rd + 1));
    let (_, m, d) = hebrew_from_fixed(rd);
    Holy { eve: next && !now, friday: now && dow(rd) == 5, evening: now && next && dow(rd) != 5, ends: now && !next, shabbat: dow(rd) == 6, erev_pesach: (m, d) == (NISAN, 14) }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Minutes after 0:00 UTC of "HH:MM" or "HH:MM:SS" by a clock that many hours ahead
    fn at(s: &str, ahead: f64) -> f64 {
        let v: Vec<f64> = s.split(':').map(|x| x.parse().unwrap()).collect();
        v[0] * 60.0 + v[1] + v.get(2).unwrap_or(&0.0) / 60.0 - ahead * 60.0
    }
    fn time(d: &Day, id: &str) -> f64 {
        d.t[TIMES.iter().position(|t| t.0 == id).unwrap()].unwrap()
    }

    #[test]
    fn itim_labina_as_published() {
        // itimlabina.co.il, Jerusalem (Kikar HaShabbat, 800 m), 6, 9 and 10 October 2026: the middle of the half
        // minute that is printed
        let p = Place { lat: 31.7889, lon: 35.2153, elev: 800.0 };
        let d = itim(fixed_from_greg(2026, 10, 6), &p, "ירושלים", true);
        for (id, t) in [("shma_mga", "08:47:15"), ("shma_gra", "09:31:45"), ("tfila_gra", "10:30:15"), ("chatzot", "12:27:15"), ("mincha_g", "12:57:15"), ("shkia", "18:22:15")] {
            let off = time(&d, id) - at(t, 3.0);
            assert!(off.abs() <= 0.5, "{id}: {off:.2} minutes apart");
        }
        let fri = itim(fixed_from_greg(2026, 10, 9), &p, "ירושלים", true).candles;
        assert!((fri.0.unwrap() - fri.1 as f64 - at("17:38:45", 3.0)).abs() <= 0.5);
        let end = itim(fixed_from_greg(2026, 10, 10), &p, "ירושלים", true).end.unwrap();
        assert!((end - at("18:49:15", 3.0)).abs() <= 0.5);
        // a city's own custom
        let bb = Place { lat: 32.0807, lon: 34.8338, elev: 30.0 };
        let d = itim(fixed_from_greg(2026, 10, 9), &bb, "בני ברק", true);
        assert_eq!((d.candles.1, d.candles.0), (22, Some(time(&d, "shkia"))));
    }

    #[test]
    fn or_hachaim_as_published() {
        // maor.orhachaim.org: dawn, the stars, קריאת שמע of the two opinions, תפילה; it rounds to the strict side
        let j = Place { lat: 31.7683, lon: 35.2137, elev: 754.0 };
        let ta = Place { lat: 32.0853, lon: 34.7818, elev: 60.0 };
        #[rustfmt::skip]
        let rows = [
            (&j, (2026, 6, 21), 3.0, ["04:01", "20:09", "08:21", "09:04", "10:16"]),
            (&j, (2026, 12, 21), 2.0, ["05:27", "16:55", "08:32", "09:03", "09:54"]),
            (&j, (2026, 10, 5), 3.0, ["05:18", "18:38", "08:53", "09:28", "10:28"]),
            (&j, (2026, 3, 20), 2.0, ["04:24", "18:10", "08:05", "08:42", "09:43"]),
            (&ta, (2026, 6, 21), 3.0, ["04:07", "20:08", "08:25", "09:08", "10:19"]),
            (&ta, (2026, 12, 21), 2.0, ["05:35", "16:54", "08:36", "09:07", "09:57"]),
            (&ta, (2026, 10, 4), 3.0, ["05:24", "18:37", "08:56", "09:32", "10:31"]),
            (&ta, (2026, 3, 20), 2.0, ["04:30", "18:08", "08:09", "08:45", "09:46"]),
        ];
        for (p, (y, m, d), ahead, want) in rows {
            let day = or_hachaim(fixed_from_greg(y, m, d), p, "");
            for (id, t) in ["alot", "tzeit", "shma_mga", "shma_gra", "tfila_gra"].iter().zip(want) {
                let off = rounded(id, time(&day, id), true) - at(t, ahead);
                assert!(off.abs() <= 1.01, "{y}-{m}-{d} {id}: {off:.2} minutes apart");
            }
        }
    }

    #[test]
    fn a_day_is_shown_as_the_user_wants_it() {
        let p = Place { lat: 31.778, lon: 35.2354, elev: 754.0 };
        let ids = |rd: i64, w: &Want| -> Vec<String> { shown(rd, &p, "ירושלים", true, w, holy(rd, true)).into_iter().map(|x| x.id).collect() };
        let fri = fixed_from_greg(2026, 12, 25);
        let w = Want { luach: Luach::OrHaChaim, off: vec!["mish".into()], ..Want::default() };
        let v = ids(fri, &w);
        assert!(v.contains(&"candles".to_string()) && !v.contains(&"mish".to_string()) && !v.contains(&"rt".to_string()), "{v:?}");
        let v = ids(fri + 1, &w);
        assert!(v.contains(&"end".to_string()) && v.contains(&"rt".to_string()) && !v.contains(&"candles".to_string()), "{v:?}");
        // Shavuot 5787 is a Friday: the candles of Shabbat are told on the festival itself, and nothing ends there
        let shavuot = fixed_from_hebrew(5787, SIVAN, 6);
        for w in [Want::default(), w.clone(), Want { luach: Luach::Itim, ..Want::default() }] {
            assert_eq!(dow(shavuot), 5);
            let n = |rd: i64| shown(rd, &p, "ירושלים", true, &w, holy(rd, true)).iter().filter(|x| x.hi).map(|x| x.id.clone()).collect::<Vec<_>>();
            assert_eq!((n(shavuot - 1), n(shavuot)), (vec!["candles".to_string()], vec!["candles".to_string()]));
            assert!(!n(shavuot + 1).contains(&"candles".to_string()));
        }
        // the New Year 5787, Shabbat and Sunday: on Shabbat's evening the candles not before its end, by every opinion of
        // the end that is shown, at the very minute the end would have; no end is told there, and no other candles
        let rosh = fixed_from_hebrew(5787, 7, 1);
        for (w, n) in [(Want::default(), 2), (w.clone(), 1), (Want { luach: Luach::Itim, ..Want::default() }, 1)] {
            let hi = |h: Holy| shown(rosh, &p, "ירושלים", true, &w, h).into_iter().filter(|x| x.hi).collect::<Vec<_>>();
            let (now, end) = (hi(holy(rosh, true)), hi(Holy { ends: true, shabbat: true, ..Holy::default() }));
            assert!(now.len() == n && now.iter().all(|x| x.id.starts_with(EVENING) && x.name.starts_with(NOT_BEFORE)), "{now:?}");
            assert_eq!(now.iter().map(|x| x.t).collect::<Vec<_>>(), end.iter().map(|x| x.t).collect::<Vec<_>>());
            assert!(shown(rosh + 1, &p, "ירושלים", true, &w, holy(rosh + 1, true)).iter().all(|x| !x.id.starts_with("candles")));
        }
        // the eve of Pesach 5787
        let v = ids(fixed_from_hebrew(5787, NISAN, 14), &Want { luach: Luach::Itim, ..Want::default() });
        assert!(v.contains(&"chametz1".to_string()) && v.contains(&"chametz2".to_string()), "{v:?}");
        // the opinions one by one: whole minutes, the end of a time never after it, a beginning never before it
        let w = Want { zm: vec!["shma_gra".into(), "tzeit85".into()], ..Want::default() };
        let exact = zmanim::times(fri, &p);
        for x in shown(fri, &p, "ירושלים", true, &w, Holy::default()) {
            let t = exact.iter().find(|e| e.0 == x.id).unwrap().3.unwrap();
            assert!(x.t.fract() == 0.0 && if x.id == "shma_gra" { x.t <= t && t < x.t + 1.0 } else { x.t >= t && t > x.t - 1.0 }, "{x:?} {t}");
        }
    }
}
