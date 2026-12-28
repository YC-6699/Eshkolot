//! The times of the day for a place, by the opinions. The sun's place is the NOAA formula (Jean Meeus); a time
//! "in degrees" is the moment the sun's centre is that many degrees below the horizon. Times are answered as UTC
//! milliseconds: the window writes them in the place's own time zone.
use super::*;

const RD_1970: i64 = 719163;

fn rad(d: f64) -> f64 {
    d.to_radians()
}
fn deg(r: f64) -> f64 {
    r.to_degrees()
}
/// (equation of time in minutes, declination in degrees) at the Julian century t
fn sun(t: f64) -> (f64, f64) {
    let l0 = (280.46646 + t * (36000.76983 + 0.0003032 * t)).rem_euclid(360.0);
    let m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
    let e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
    let c = rad(m).sin() * (1.914602 - t * (0.004817 + 0.000014 * t)) + rad(2.0 * m).sin() * (0.019993 - 0.000101 * t) + rad(3.0 * m).sin() * 0.000289;
    let omega = 125.04 - 1934.136 * t;
    let app = l0 + c - 0.00569 - 0.00478 * rad(omega).sin();
    let obl0 = 23.0 + (26.0 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60.0) / 60.0;
    let obl = obl0 + 0.00256 * rad(omega).cos();
    let decl = deg((rad(obl).sin() * rad(app).sin()).asin());
    let y = (rad(obl) / 2.0).tan().powi(2);
    let eq = 4.0 * deg(y * (2.0 * rad(l0)).sin() - 2.0 * e * rad(m).sin() + 4.0 * e * y * rad(m).sin() * (2.0 * rad(l0)).cos() - 0.5 * y * y * (4.0 * rad(l0)).sin() - 1.25 * e * e * (2.0 * rad(m)).sin());
    (eq, decl)
}
fn century(rd: i64, minutes: f64) -> f64 {
    let jd = rd as f64 + 1721424.5 + minutes / 1440.0;
    (jd - 2451545.0) / 36525.0
}
/// Solar noon of the day, minutes after 0:00 UTC
fn noon(rd: i64, lon: f64) -> f64 {
    let mut t = 720.0 - 4.0 * lon;
    for _ in 0..3 {
        let (eq, _) = sun(century(rd, t));
        t = 720.0 - 4.0 * lon - eq;
    }
    t
}
/// The moment the sun's centre is at `zenith` degrees from the point overhead, in the morning or the evening
pub(super) fn at_zenith(rd: i64, lat: f64, lon: f64, zenith: f64, morning: bool) -> Option<f64> {
    let mut t = noon(rd, lon) + if morning { -360.0 } else { 360.0 };
    for _ in 0..4 {
        let (eq, decl) = sun(century(rd, t));
        let c = rad(zenith).cos() / (rad(lat).cos() * rad(decl).cos()) - rad(lat).tan() * rad(decl).tan();
        if !(-1.0..=1.0).contains(&c) {
            return None; // the sun never gets there that day (summer nights far north)
        }
        let ha = deg(c.acos());
        let n = 720.0 - 4.0 * lon - eq;
        t = if morning { n - 4.0 * ha } else { n + 4.0 * ha };
    }
    Some(t)
}

/// The sun's rim at the horizon, with the air's bending: its centre is that many degrees below
pub(super) const SUN: f64 = 0.833;

/// How far below the level the horizon is seen from a height in metres, in degrees
pub(super) fn dip(elev: f64) -> f64 {
    if elev > 0.0 {
        deg((6356.9 / (6356.9 + elev / 1000.0)).acos())
    } else {
        0.0
    }
}

#[derive(Clone, Copy)]
pub struct Place {
    pub lat: f64,
    pub lon: f64,
    pub elev: f64,
}

/// The groups of the times, in the order of the day: (id, name)
pub const GROUPS: &[(&str, &str)] = &[
    ("alot", "עלות השחר"),
    ("mish", "משיכיר (זמן ציצית ותפילין)"),
    ("netz", "הנץ החמה"),
    ("shma", "סוף זמן קריאת שמע"),
    ("tfila", "סוף זמן תפילה"),
    ("chatzot", "חצות היום"),
    ("mincha", "מנחה גדולה ומנחה קטנה"),
    ("plag", "פלג המנחה"),
    ("shkia", "שקיעה ובין השמשות"),
    ("tzeit", "צאת הכוכבים"),
    ("rt", "צאת הכוכבים לרבנו תם"),
    ("night", "הלילה"),
];

/// One time of the day: (id, group, name, minutes after 0:00 UTC of that day)
pub type Zman = (&'static str, &'static str, &'static str, Option<f64>);

/// All the times of the day rd, by the opinions. The ids already in use never change (the user's choice keeps them).
/// "A day" of an opinion runs from its morning to its evening, and its hours are a twelfth of it ("שעות זמניות"):
/// the GRA from sunrise to sunset; the Magen Avraham from dawn to the stars, each by its measure (72 or 90 minutes,
/// or the same as minutes zmaniyot, or the sun's depth of 16.1° / 19.8°); the Baal HaTanya from the true sunrise to
/// the true sunset (the sun's centre 1.583° below). Degrees are measured for the sun's centre at sea level.
pub fn times(rd: i64, p: &Place) -> Vec<Zman> {
    let (lat, lon) = (p.lat, p.lon);
    let z = |deg_below: f64, m: bool| at_zenith(rd, lat, lon, 90.0 + deg_below, m);
    let dip = dip(p.elev);
    let rise = z(0.833, true);
    let set = z(0.833, false);
    let rise_v = z(0.833 + dip, true);
    let set_v = z(0.833 + dip, false);
    let chatzot = noon(rd, lon);
    let a16 = z(16.1, true);
    let t16 = z(16.1, false);
    let a198 = z(19.8, true);
    let t198 = z(19.8, false);
    let rise_bt = z(1.583, true);
    let set_bt = z(1.583, false);
    // h hours zmaniyot into the day that runs from a to b
    let hour = |a: Option<f64>, b: Option<f64>, h: f64| -> Option<f64> { Some(a? + (b? - a?) * h / 12.0) };
    let zm = |n: f64| -> Option<f64> { Some((set? - rise?) / 720.0 * n) }; // n minutes zmaniyot (GRA)
    let before = |t: Option<f64>, m: Option<f64>| -> Option<f64> { Some(t? - m?) };
    let after = |t: Option<f64>, m: Option<f64>| -> Option<f64> { Some(t? + m?) };
    let plus = |t: Option<f64>, m: f64| t.map(|t| t + m);
    // the Magen Avraham's days
    let (a72, t72) = (plus(rise, -72.0), plus(set, 72.0));
    let (a90, t90) = (plus(rise, -90.0), plus(set, 90.0));
    let (a72z, t72z) = (before(rise, zm(72.0)), after(set, zm(72.0)));
    let (a90z, t90z) = (before(rise, zm(90.0)), after(set, zm(90.0)));
    let (a96, t96) = (plus(rise, -96.0), plus(set, 96.0));
    let (a120, t120) = (plus(rise, -120.0), plus(set, 120.0));
    let gra = |h: f64| hour(rise, set, h);
    let bt = |h: f64| hour(rise_bt, set_bt, h);
    let mincha_g = gra(6.5).map(|g| g.max(chatzot + 30.0));
    vec![
        ("alot90", "alot", "עלות השחר (19.8°, 90 דקות במעלות)", a198),
        ("alot72", "alot", "עלות השחר (16.1°, 72 דקות במעלות)", a16),
        ("alot18", "alot", "עלות השחר (18°)", z(18.0, true)),
        ("alot26", "alot", "עלות השחר (26°, 120 דקות במעלות)", z(26.0, true)),
        ("alotbt", "alot", "עלות השחר לבעל התניא (16.9°)", z(16.9, true)),
        ("alot72f", "alot", "עלות השחר (72 דקות לפני הנץ)", a72),
        ("alot90f", "alot", "עלות השחר (90 דקות לפני הנץ)", a90),
        ("alot96f", "alot", "עלות השחר (96 דקות לפני הנץ)", a96),
        ("alot120f", "alot", "עלות השחר (120 דקות לפני הנץ)", a120),
        ("alot72z", "alot", "עלות השחר (72 דקות זמניות)", a72z),
        ("alot90z", "alot", "עלות השחר (90 דקות זמניות)", a90z),
        ("misheyakir115", "mish", "משיכיר (11.5°)", z(11.5, true)),
        ("misheyakir11", "mish", "משיכיר (11°)", z(11.0, true)),
        ("misheyakir102", "mish", "משיכיר (10.2°)", z(10.2, true)),
        ("misheyakir95", "mish", "משיכיר (9.5°)", z(9.5, true)),
        ("misheyakir60", "mish", "משיכיר (60 דקות לפני הנץ)", plus(rise, -60.0)),
        ("netz", "netz", "הנץ החמה (מישורי)", rise),
        ("netzv", "netz", "הנץ החמה (לפי גובה המקום)", rise_v),
        ("netzbt", "netz", "הנץ האמיתי לבעל התניא (1.583°)", rise_bt),
        ("shma_gra", "shma", "סוף זמן קריאת שמע – גר\"א", gra(3.0)),
        ("shma_mga", "shma", "סוף זמן קריאת שמע – מג\"א (72 דקות)", hour(a72, t72, 3.0)),
        ("shma_mga72z", "shma", "סוף זמן קריאת שמע – מג\"א (72 דקות זמניות)", hour(a72z, t72z, 3.0)),
        ("shma_mga16", "shma", "סוף זמן קריאת שמע – מג\"א (16.1°)", hour(a16, t16, 3.0)),
        ("shma_mga90", "shma", "סוף זמן קריאת שמע – מג\"א (90 דקות)", hour(a90, t90, 3.0)),
        ("shma_mga90z", "shma", "סוף זמן קריאת שמע – מג\"א (90 דקות זמניות)", hour(a90z, t90z, 3.0)),
        ("shma_mga198", "shma", "סוף זמן קריאת שמע – מג\"א (19.8°)", hour(a198, t198, 3.0)),
        ("shma_mga96", "shma", "סוף זמן קריאת שמע – מג\"א (96 דקות)", hour(a96, t96, 3.0)),
        ("shma_mga120", "shma", "סוף זמן קריאת שמע – מג\"א (120 דקות)", hour(a120, t120, 3.0)),
        ("shma_bt", "shma", "סוף זמן קריאת שמע – בעל התניא", bt(3.0)),
        ("shma_mga16_7", "shma", "סוף זמן קריאת שמע – מג\"א (16.1° עד צאת הכוכבים 7.083°)", hour(a16, z(7.083, false), 3.0)),
        ("tfila_gra", "tfila", "סוף זמן תפילה – גר\"א", gra(4.0)),
        ("tfila_mga", "tfila", "סוף זמן תפילה – מג\"א (72 דקות)", hour(a72, t72, 4.0)),
        ("tfila_mga72z", "tfila", "סוף זמן תפילה – מג\"א (72 דקות זמניות)", hour(a72z, t72z, 4.0)),
        ("tfila_mga16", "tfila", "סוף זמן תפילה – מג\"א (16.1°)", hour(a16, t16, 4.0)),
        ("tfila_mga90", "tfila", "סוף זמן תפילה – מג\"א (90 דקות)", hour(a90, t90, 4.0)),
        ("tfila_mga90z", "tfila", "סוף זמן תפילה – מג\"א (90 דקות זמניות)", hour(a90z, t90z, 4.0)),
        ("tfila_mga198", "tfila", "סוף זמן תפילה – מג\"א (19.8°)", hour(a198, t198, 4.0)),
        ("tfila_mga96", "tfila", "סוף זמן תפילה – מג\"א (96 דקות)", hour(a96, t96, 4.0)),
        ("tfila_mga120", "tfila", "סוף זמן תפילה – מג\"א (120 דקות)", hour(a120, t120, 4.0)),
        ("tfila_bt", "tfila", "סוף זמן תפילה – בעל התניא", bt(4.0)),
        ("chatzot", "chatzot", "חצות היום", Some(chatzot)),
        ("mincha_g", "mincha", "מנחה גדולה (גר\"א, לא לפני חצי שעה אחרי חצות)", mincha_g),
        ("mincha_g30", "mincha", "מנחה גדולה (חצי שעה אחרי חצות)", Some(chatzot + 30.0)),
        ("mincha_gmga", "mincha", "מנחה גדולה – מג\"א (72 דקות)", hour(a72, t72, 6.5)),
        ("mincha_gbt", "mincha", "מנחה גדולה – בעל התניא", bt(6.5)),
        ("mincha_k", "mincha", "מנחה קטנה (גר\"א)", gra(9.5)),
        ("mincha_kmga", "mincha", "מנחה קטנה – מג\"א (72 דקות)", hour(a72, t72, 9.5)),
        ("mincha_kmga16", "mincha", "מנחה קטנה – מג\"א (16.1°)", hour(a16, t16, 9.5)),
        ("mincha_kbt", "mincha", "מנחה קטנה – בעל התניא", bt(9.5)),
        ("plag", "plag", "פלג המנחה (גר\"א)", gra(10.75)),
        ("plag_mga", "plag", "פלג המנחה – מג\"א (72 דקות)", hour(a72, t72, 10.75)),
        ("plag_mga72z", "plag", "פלג המנחה – מג\"א (72 דקות זמניות)", hour(a72z, t72z, 10.75)),
        ("plag_mga16", "plag", "פלג המנחה – מג\"א (16.1°)", hour(a16, t16, 10.75)),
        ("plag_mga90", "plag", "פלג המנחה – מג\"א (90 דקות)", hour(a90, t90, 10.75)),
        ("plag_mga198", "plag", "פלג המנחה – מג\"א (19.8°)", hour(a198, t198, 10.75)),
        ("plag_bt", "plag", "פלג המנחה – בעל התניא", bt(10.75)),
        ("shkia", "shkia", "שקיעה (מישורית)", set),
        ("shkiav", "shkia", "שקיעה (לפי גובה המקום)", set_v),
        ("shkiabt", "shkia", "השקיעה האמיתית לבעל התניא (1.583°)", set_bt),
        ("bhs_yereim18", "shkia", "תחילת בין השמשות ליראים (18 דקות לפני השקיעה)", plus(set, -18.0)),
        ("bhs_yereim135", "shkia", "תחילת בין השמשות ליראים (13.5 דקות לפני השקיעה)", plus(set, -13.5)),
        ("bhs_rt", "shkia", "סוף בין השמשות לרבנו תם (58.5 דקות)", plus(set, 58.5)),
        ("tzeit365", "tzeit", "צאת הכוכבים (3.65°, שלושת רבעי מיל של 18 דקות)", z(3.65, false)),
        ("tzeit38", "tzeit", "צאת הכוכבים (3.8°)", z(3.8, false)),
        ("tzeit461", "tzeit", "צאת הכוכבים (4.61°, שלושת רבעי מיל של 22.5 דקות)", z(4.61, false)),
        ("tzeit595", "tzeit", "צאת הכוכבים (5.95°)", z(5.95, false)),
        ("tzeitbt", "tzeit", "צאת הכוכבים לבעל התניא (6°)", z(6.0, false)),
        ("tzeit645", "tzeit", "צאת הכוכבים (6.45°)", z(6.45, false)),
        ("tzeit7", "tzeit", "צאת הכוכבים (7.083°, שלושה כוכבים בינוניים)", z(7.083, false)),
        ("tzeit767", "tzeit", "צאת הכוכבים (7.67°)", z(7.67, false)),
        ("tzeit85", "tzeit", "צאת הכוכבים (8.5°)", z(8.5, false)),
        ("tzeit135", "tzeit", "צאת הכוכבים (13.5 דקות)", plus(set, 13.5)),
        ("tzeit135z", "tzeit", "צאת הכוכבים (13.5 דקות זמניות)", after(set, zm(13.5))),
        ("tzeit18", "tzeit", "צאת הכוכבים (18 דקות)", plus(set, 18.0)),
        ("tzeit20", "tzeit", "צאת הכוכבים (20 דקות)", plus(set, 20.0)),
        ("tzeit22", "tzeit", "צאת הכוכבים (22 דקות)", plus(set, 22.0)),
        ("tzeit24", "tzeit", "צאת הכוכבים (24 דקות)", plus(set, 24.0)),
        ("tzeit30", "tzeit", "צאת הכוכבים (30 דקות)", plus(set, 30.0)),
        ("tzeit40", "tzeit", "צאת הכוכבים (40 דקות)", plus(set, 40.0)),
        ("tzeit50", "tzeit", "צאת הכוכבים (50 דקות)", plus(set, 50.0)),
        ("tzeit60", "tzeit", "צאת הכוכבים (60 דקות)", plus(set, 60.0)),
        ("rt72", "rt", "רבנו תם (72 דקות)", t72),
        ("rt72z", "rt", "רבנו תם (72 דקות זמניות)", t72z),
        ("rt16", "rt", "רבנו תם (16.1°)", t16),
        ("rt90", "rt", "רבנו תם (90 דקות)", t90),
        ("rt90z", "rt", "רבנו תם (90 דקות זמניות)", t90z),
        ("rt198", "rt", "רבנו תם (19.8°)", t198),
        ("rt96", "rt", "רבנו תם (96 דקות)", t96),
        ("rt120", "rt", "רבנו תם (120 דקות)", t120),
        ("chatzotl", "night", "חצות הלילה", Some(chatzot + 720.0)),
    ]
}

/// A day (`YYYY-MM-DD`) at a place: its latitude and longitude in degrees, its height in metres.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "HcalZmanimArgs"))]
pub struct DayArgs {
    #[cfg_attr(test, ts(optional = nullable))]
    date: Option<String>,
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(optional = nullable))]
    lat: Option<f64>,
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(optional = nullable))]
    lon: Option<f64>,
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(optional = nullable))]
    elev: Option<f64>,
    /// the place's name (its own customs), and what the user wants shown (the calendar's settings)
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    name: Option<String>,
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    israel: Option<bool>,
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    luach: Option<String>,
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    luach_off: Option<Vec<String>>,
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    zm: Option<Vec<String>>,
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    shab_end: Option<Vec<String>>,
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable, type = "number"))]
    candles: Option<i64>,
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    round: Option<bool>,
}

impl DayArgs {
    pub fn want(&self) -> luach::Want {
        let d = luach::Want::default();
        luach::Want {
            luach: luach::Luach::of(self.luach.as_deref().unwrap_or("")),
            off: self.luach_off.clone().unwrap_or_default(),
            zm: self.zm.clone().unwrap_or(d.zm),
            shab_end: self.shab_end.clone().unwrap_or(d.shab_end),
            candles: self.candles.filter(|m| (0..=90).contains(m)),
            round: self.round.unwrap_or(true),
        }
    }
}

/// → {times: every opinion [{id, name, t}], shown: the day's times as the user wants them [{id, name, t, hi}]
/// (luach.rs), hour: the length of an hour zmanit (GRA) in minutes}
pub fn day(a: &DayArgs) -> Result<Value> {
    let rd = a.date.as_deref().and_then(parse_iso).ok_or_else(|| anyhow!("תאריך לא תקין"))?;
    let p = Place { lat: a.lat.ok_or_else(|| anyhow!("חסר מיקום"))?, lon: a.lon.ok_or_else(|| anyhow!("חסר מיקום"))?, elev: a.elev.unwrap_or(0.0) };
    let base = (rd - RD_1970) as f64 * 86400000.0;
    let list = times(rd, &p);
    let israel = a.israel.unwrap_or(true);
    let shown = luach::shown(rd, &p, a.name.as_deref().unwrap_or(""), israel, &a.want(), luach::holy(rd, israel));
    let get = |id: &str| list.iter().find(|x| x.0 == id).and_then(|x| x.3);
    let hour = match (get("netz"), get("shkia")) {
        (Some(r), Some(s)) => Some((s - r) / 12.0),
        _ => None,
    };
    Ok(json!({
        "times": list.iter().map(|(id, g, name, t)| json!({ "id": id, "g": g, "name": name, "t": t.map(|m| (base + m * 60000.0).round() as i64) })).collect::<Vec<_>>(),
        "shown": shown.iter().map(|x| json!({ "id": x.id, "name": x.name, "t": (base + x.t * 60000.0).round() as i64, "hi": x.hi })).collect::<Vec<_>>(),
        "hour": hour,
    }))
}

/// The places offered (the user may also give his own): name, latitude, longitude, height in metres, time zone,
/// minutes before sunset for the candles (as is common there; the user may change it)
pub const PLACES: &[(&str, f64, f64, f64, &str, i64)] = &[
    ("ירושלים", 31.7780, 35.2354, 754.0, "Asia/Jerusalem", 40),
    ("בני ברק", 32.0807, 34.8338, 40.0, "Asia/Jerusalem", 22),
    ("תל אביב", 32.0853, 34.7818, 20.0, "Asia/Jerusalem", 22),
    ("פתח תקווה", 32.0840, 34.8878, 50.0, "Asia/Jerusalem", 40),
    ("חיפה", 32.7940, 34.9896, 50.0, "Asia/Jerusalem", 30),
    ("בית שמש", 31.7470, 34.9881, 300.0, "Asia/Jerusalem", 40),
    ("ביתר עילית", 31.6960, 35.1153, 750.0, "Asia/Jerusalem", 40),
    ("מודיעין עילית", 31.9330, 35.0420, 300.0, "Asia/Jerusalem", 30),
    ("אלעד", 32.0520, 34.9510, 150.0, "Asia/Jerusalem", 30),
    ("אשדוד", 31.8014, 34.6435, 30.0, "Asia/Jerusalem", 22),
    ("נתניה", 32.3215, 34.8532, 30.0, "Asia/Jerusalem", 22),
    ("רחובות", 31.8928, 34.8113, 76.0, "Asia/Jerusalem", 22),
    ("אשקלון", 31.6688, 34.5743, 50.0, "Asia/Jerusalem", 20),
    ("באר שבע", 31.2520, 34.7915, 280.0, "Asia/Jerusalem", 20),
    ("אופקים", 31.3140, 34.6200, 150.0, "Asia/Jerusalem", 20),
    ("נתיבות", 31.4220, 34.5890, 140.0, "Asia/Jerusalem", 20),
    ("קרית גת", 31.6100, 34.7642, 130.0, "Asia/Jerusalem", 22),
    ("לוד", 31.9510, 34.8880, 60.0, "Asia/Jerusalem", 30),
    ("רמלה", 31.9250, 34.8667, 70.0, "Asia/Jerusalem", 30),
    ("רעננה", 32.1840, 34.8710, 50.0, "Asia/Jerusalem", 22),
    ("חדרה", 32.4340, 34.9196, 30.0, "Asia/Jerusalem", 30),
    ("עפולה", 32.6100, 35.2900, 60.0, "Asia/Jerusalem", 30),
    ("עמנואל", 32.1610, 35.1350, 400.0, "Asia/Jerusalem", 30),
    ("טבריה", 32.7959, 35.5310, 0.0, "Asia/Jerusalem", 30),
    ("צפת", 32.9646, 35.4960, 850.0, "Asia/Jerusalem", 30),
    ("ראשון לציון", 31.9730, 34.7925, 30.0, "Asia/Jerusalem", 22),
    ("הרצליה", 32.1663, 34.8436, 30.0, "Asia/Jerusalem", 22),
    ("עכו", 32.9280, 35.0817, 5.0, "Asia/Jerusalem", 30),
    ("כרמיאל", 32.9186, 35.2952, 220.0, "Asia/Jerusalem", 30),
    ("קרית שמונה", 33.2075, 35.5697, 150.0, "Asia/Jerusalem", 30),
    ("אריאל", 32.1058, 35.1749, 550.0, "Asia/Jerusalem", 30),
    ("מעלה אדומים", 31.7728, 35.2975, 490.0, "Asia/Jerusalem", 40),
    ("דימונה", 31.0689, 35.0325, 585.0, "Asia/Jerusalem", 22),
    ("אילת", 29.5577, 34.9519, 10.0, "Asia/Jerusalem", 20),
    ("ניו יורק", 40.7128, -74.0060, 10.0, "America/New_York", 18),
    ("ברוקלין", 40.6782, -73.9442, 20.0, "America/New_York", 18),
    ("לייקווד", 40.0821, -74.2097, 20.0, "America/New_York", 18),
    ("מונסי", 41.1112, -74.0685, 150.0, "America/New_York", 18),
    ("מיאמי", 25.7617, -80.1918, 2.0, "America/New_York", 18),
    ("שיקגו", 41.8781, -87.6298, 180.0, "America/Chicago", 18),
    ("לוס אנג'לס", 34.0522, -118.2437, 90.0, "America/Los_Angeles", 18),
    ("טורונטו", 43.6532, -79.3832, 76.0, "America/Toronto", 18),
    ("מונטריאול", 45.5017, -73.5673, 30.0, "America/Toronto", 18),
    ("מקסיקו סיטי", 19.4326, -99.1332, 2240.0, "America/Mexico_City", 18),
    ("בואנוס איירס", -34.6037, -58.3816, 25.0, "America/Argentina/Buenos_Aires", 18),
    ("לונדון", 51.5074, -0.1278, 20.0, "Europe/London", 18),
    ("מנצ'סטר", 53.4808, -2.2426, 40.0, "Europe/London", 18),
    ("גייטסהד", 54.9527, -1.6034, 30.0, "Europe/London", 18),
    ("פריז", 48.8566, 2.3522, 35.0, "Europe/Paris", 18),
    ("אנטוורפן", 51.2194, 4.4025, 10.0, "Europe/Brussels", 18),
    ("ציריך", 47.3769, 8.5417, 410.0, "Europe/Zurich", 18),
    ("וינה", 48.2082, 16.3738, 190.0, "Europe/Vienna", 18),
    ("מוסקבה", 55.7558, 37.6173, 150.0, "Europe/Moscow", 18),
    ("יוהנסבורג", -26.2041, 28.0473, 1750.0, "Africa/Johannesburg", 18),
    ("מלבורן", -37.8136, 144.9631, 30.0, "Australia/Melbourne", 18),
];

pub fn places() -> Value {
    json!({
        "places": PLACES.iter().map(|p| json!({ "name": p.0, "lat": p.1, "lon": p.2, "elev": p.3, "tz": p.4, "candles": p.5 })).collect::<Vec<_>>(),
        "learn": learn::CYCLES.iter().map(|c| json!({ "id": c.0, "name": c.1 })).collect::<Vec<_>>(),
        "zmanim": times(fixed_from_greg(2026, 1, 1), &Place { lat: 31.78, lon: 35.23, elev: 0.0 }).iter().map(|x| json!({ "id": x.0, "g": x.1, "name": x.2 })).collect::<Vec<_>>(),
        "luach": luach::TIMES.iter().map(|x| json!({ "id": x.0, "name": x.1 })).collect::<Vec<_>>(),
        "kinds": holidays::GROUPS.iter().map(|g| json!({ "id": g.0, "name": g.1 })).collect::<Vec<_>>(),
        "zgroups": GROUPS.iter().map(|g| json!({ "id": g.0, "name": g.1 })).collect::<Vec<_>>(),
    })
}
