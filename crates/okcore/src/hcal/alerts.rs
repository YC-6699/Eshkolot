//! Reminders before the times of the day (the calendar's settings, `S.cal.alerts`): which one rings when, and the small
//! card it is shown in, drawn as the small calendar is (paint.rs). The window that shows it is src-tauri/src/alert_win.rs,
//! in the date's helper, so a reminder comes also while the program is closed.
//!
//! Never on Shabbat or a festival: from sunset until their end by the user's own opinion nothing rings and no card
//! comes up. The end itself is told when it comes, never before it.
//!
//! And reminders some days before one of the user's own days, a yahrzeit or a birthday (`days`): the same card, which
//! then stays until it is read; a day that would be told on Shabbat or a festival is told before it.
use super::flyout::Cfg;
use super::flyview;
use super::luach::{self, Want};
use super::paint::{Align, Canvas, Face, Rect};
use super::*;

const MIN: i64 = 60_000;
/// a reminder whose moment passed while the computer slept is still told this long after the time itself
const LATE: i64 = 2 * MIN;

/// What the user asked for: a time of the day by its id (`candles`; `end` = the end of Shabbat and of a festival)
#[derive(Clone, Debug, PartialEq)]
pub struct Alert {
    pub id: String,
    /// minutes before it
    pub before: i64,
    pub sound: bool,
}

/// The settings as the window keeps them: what does not read as a reminder is left out
pub fn read(v: Option<&Value>) -> Vec<Alert> {
    let one = |a: &Value| {
        Some(Alert { id: a.get("id")?.as_str().filter(|s| !s.is_empty())?.to_string(), before: a.get("before").and_then(|x| x.as_i64()).unwrap_or(0).clamp(0, 180), sound: a.get("sound").and_then(|x| x.as_bool()).unwrap_or(true) })
    };
    v.and_then(|v| v.as_array()).map(|l| l.iter().filter_map(one).collect()).unwrap_or_default()
}
pub fn write(l: &[Alert]) -> Value {
    l.iter().map(|a| json!({ "id": a.id, "before": a.before, "sound": a.sound })).collect()
}

/// A reminder that has its moment: the time told, when that time is, and when the card comes up (ms since 1970, UTC)
#[derive(Clone, Debug, PartialEq)]
pub struct Note {
    pub name: String,
    pub at: i64,
    pub ring: i64,
    pub sound: bool,
    /// one of the user's own days: when it falls, in words ("מחר, יום שלישי י"ט טבת"); empty for a time of the day
    pub when: String,
    /// such a day's own key, the event and its day: read once, it is never told again
    pub key: String,
}

impl Note {
    pub fn is_day(&self) -> bool {
        !self.key.is_empty()
    }
}

/// How many days before each of the user's own days it is told: the event's own `remind` (below zero = never), else
/// the general setting
fn remind(e: &Value, general: Option<i64>) -> Option<i64> {
    e.get("remind").and_then(|x| x.as_i64()).or(general).filter(|n| *n >= 0).map(|n| n.min(30))
}
/// Is there any such reminder to watch for
pub fn any_day(events: &[Value], general: Option<i64>) -> bool {
    events.iter().any(|e| remind(e, general).is_some())
}

/// The user's own days that are to be told at the moment `now` of the civil day `civil`: each from the day that is
/// its number of days before it — moved back before a Shabbat or a festival — until the day itself. A day kept by the
/// Hebrew calendar begins at the sunset before it, so after sunset it is counted from tomorrow.
pub fn days(cfg: &Cfg, general: Option<i64>, civil: i64, now: i64) -> Vec<Note> {
    if !any_day(&cfg.events, general) {
        return vec![];
    }
    let p = place(cfg);
    let sunset = p.as_ref().and_then(|p| zmanim::times(civil, p).into_iter().find(|x| x.0 == "shkia").and_then(|x| x.3));
    let night = sunset.is_some_and(|t| now >= ms(civil, t));
    // a day nothing is told on: Shabbat or a festival
    let holy = |rd: i64| if p.is_some() { silent(cfg, ms(rd, 600.0)) } else { dow(rd) == 6 };
    let mut out = vec![];
    for e in &cfg.events {
        let Some(n) = remind(e, general) else { continue };
        let hebrew = e.get("cal").and_then(|v| v.as_str()).unwrap_or("h") != "g";
        let today = civil + (hebrew && night) as i64;
        let one = std::slice::from_ref(e);
        for rd in today..=today + n + 3 {
            let Some(x) = holidays::personal(rd, one).into_iter().next() else { continue };
            let mut due = rd - n;
            while holy(due) && due > rd - n - 4 {
                due -= 1;
            }
            if due > today {
                continue;
            }
            let id = e.get("id").map(|v| v.as_str().map(String::from).unwrap_or_else(|| v.to_string())).unwrap_or_default();
            let name = x.get("t").and_then(|t| t.as_str()).unwrap_or("").to_string();
            out.push(Note { name, at: ms(rd, 0.0), ring: now, sound: true, when: when(rd, rd - today, cfg.plain_day), key: format!("{id}@{rd}") });
        }
    }
    out.sort_by(|a, b| (a.at, &a.name).cmp(&(b.at, &b.name)));
    out
}

const DAYS: [&str; 7] = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
/// "מחר, יום שלישי י"ט טבת"
fn when(rd: i64, left: i64, plain: bool) -> String {
    let (_, m, d) = hebrew_from_fixed(rd);
    let (y, _, _) = hebrew_from_fixed(rd);
    let day = if plain { crate::hebnum::heb(d).replace(['"', '\''], "") } else { crate::hebnum::heb(d) };
    let near = match left {
        i64::MIN..=0 => "היום".to_string(),
        1 => "מחר".into(),
        2 => "בעוד יומיים".into(),
        7 => "בעוד שבוע".into(),
        n => format!("בעוד {n} ימים"),
    };
    let wd = DAYS[dow(rd).rem_euclid(7) as usize];
    format!("{near}, {} {day} {}", if wd == "שבת" { "שבת".to_string() } else { format!("יום {wd}") }, month_name(y, m))
}

/// The next reminder after `from`, of the civil day `civil` and the days after it (all that ring at that very moment)
pub fn next(alerts: &[Alert], cfg: &Cfg, civil: i64, from: i64) -> Vec<Note> {
    let Some(p) = place(cfg).filter(|_| !alerts.is_empty()) else { return vec![] };
    // every time a reminder names, shown in the calendar or not
    let want = Want { off: vec![], zm: alerts.iter().map(|a| a.id.clone()).collect(), ..cfg.want.clone() };
    let mut found: Vec<Note> = vec![];
    let mut last = civil + 8;
    let mut rd = civil - 1; // a time after midnight belongs to the day before
    while rd <= last {
        let holy = luach::holy(rd, cfg.israel);
        let list = luach::shown(rd, &p, &cfg.place_name, cfg.israel, &want, holy);
        for a in alerts {
            let mut add = |name: &str, at: i64, ring: i64| {
                if ring > from && !silent(cfg, ring) {
                    found.push(Note { name: name.to_string(), at, ring, sound: a.sound, when: String::new(), key: String::new() });
                }
            };
            if a.id == "end" {
                // the last of the opinions shown, and at the moment itself: before it nothing rings
                if let Some(x) = list.iter().rfind(|x| is_end(x)) {
                    add(&x.name, ms(rd, x.t), ms(rd, x.t));
                }
            } else if let Some(x) = list.iter().find(|x| x.id == a.id && !is_end(x)) {
                add(&x.name, ms(rd, x.t), ms(rd, x.t) - a.before * MIN);
            }
        }
        // the day after the first that has one is looked at too: a reminder long before its dawn may come first
        if !found.is_empty() {
            last = last.min(rd + 1);
        }
        rd += 1;
    }
    let Some(first) = found.iter().map(|n| n.ring).min() else { return vec![] };
    found.retain(|n| n.ring == first);
    found.sort_by(|a, b| (a.at, &a.name, b.sound).cmp(&(b.at, &b.name, a.sound)));
    found.dedup_by(|a, b| a.name == b.name && a.at == b.at);
    found
}

fn place(cfg: &Cfg) -> Option<zmanim::Place> {
    cfg.place.map(|(lat, lon, elev)| zmanim::Place { lat, lon, elev })
}
/// Minutes after 0:00 UTC of the day rd, as a moment
fn ms(rd: i64, t: f64) -> i64 {
    (rd - 719163) * 86_400_000 + (t * MIN as f64).round() as i64
}
fn is_end(x: &luach::Shown) -> bool {
    x.hi && x.name.starts_with("צאת")
}

/// Is the moment `t` on Shabbat or a festival at the user's place: from the sunset of their eve until their end, the
/// last of the opinions he is shown (two festival days, or a festival beside Shabbat, are one stretch)
pub fn silent(cfg: &Cfg, t: i64) -> bool {
    let Some(p) = place(cfg) else { return false };
    let day = t.div_euclid(86_400_000) + 719163;
    let time = |rd: i64, id: &str| zmanim::times(rd, &p).into_iter().find(|x| x.0 == id).and_then(|x| x.3);
    (day - 4..=day + 1).filter(|rd| luach::holy(*rd, cfg.israel).eve).any(|eve| {
        // the minute of sunset itself is already silent
        let from = ms(eve, time(eve, "shkia").unwrap_or(720.0).floor());
        let Some(last) = (eve + 1..eve + 5).find(|rd| luach::holy(*rd, cfg.israel).ends) else { return false };
        let ends = luach::shown(last, &p, &cfg.place_name, cfg.israel, &Want { zm: vec![], ..cfg.want.clone() }, luach::holy(last, cfg.israel));
        // no opinion is shown (or the sun does not set there): the stars, and at the latest the day's end
        let until = ends.iter().rfind(|x| is_end(x)).map(|x| x.t).or_else(|| time(last, "tzeit85")).unwrap_or(1440.0);
        t >= from && t < ms(last, until)
    })
}

/// Is there still a reason to tell it at `now` (the computer may have slept through its moment)
pub fn worth(n: &Note, now: i64) -> bool {
    n.is_day() || now <= n.at.max(n.ring) + LATE
}

/* ---------------- the card ---------------- */

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Hit {
    #[default]
    None,
    /// read: the card goes
    Done,
    /// told again: in five minutes, or when the time itself comes
    Again,
}

pub const W: f32 = 344.0;
const P: f32 = 18.0;
const ROW: f32 = 58.0;
const FOOT: f32 = 50.0;
const AGAIN: i64 = 5 * MIN;

pub struct Card {
    pub notes: Vec<Note>,
    pub dark: bool,
    pub hover: Hit,
    /// a moment as the computer's clock writes it
    pub hm: fn(i64) -> String,
}

impl Card {
    pub fn height(&self) -> f32 {
        6.0 + self.notes.len() as f32 * ROW + FOOT
    }
    /// the nearest time of the day it tells (the user's own days have no hour)
    fn at(&self) -> i64 {
        self.notes.iter().filter(|n| !n.is_day()).map(|n| n.at).min().unwrap_or(i64::MAX)
    }
    /// More reminders into the card. The user's own days are never pushed out of it — each stays until it is read, and
    /// the card grows by them —, so the limit `most` is on the times of the day alone: the ones that wait there longest
    /// go, and the newest always stays
    pub fn add(&mut self, notes: &[Note], most: usize) {
        for n in notes {
            self.notes.retain(|o| o.name != n.name || o.at != n.at);
            self.notes.push(n.clone());
        }
        let days = self.notes.iter().filter(|n| n.is_day()).count();
        let room = most.saturating_sub(days).max(1);
        while self.notes.len() - days > room {
            let Some(i) = self.notes.iter().position(|n| !n.is_day()) else { break };
            self.notes.remove(i);
        }
    }
    /// Does what the card says change as time goes (the minutes left to a time of the day)? A card of the user's own
    /// days alone says the same until it is read, and needs no timer
    pub fn moves(&self) -> bool {
        self.notes.iter().any(|n| !n.is_day())
    }
    /// The user's own days in it, by their keys: read, they are not told again
    pub fn keys(&self) -> Vec<String> {
        self.notes.iter().filter(|n| n.is_day()).map(|n| n.key.clone()).collect()
    }
    /// A card with one of the user's own days stays until it is read: the times of the day in it that are over go
    pub fn tidy(&mut self, now: i64) -> bool {
        let n = self.notes.len();
        if self.notes.iter().any(|x| x.is_day()) {
            self.notes.retain(|x| x.is_day() || now < x.at + MIN);
        }
        self.notes.len() != n
    }
    /// The moment "again" would tell it, none when the time is upon us
    pub fn again(&self, now: i64) -> Option<i64> {
        let at = self.at();
        if at == i64::MAX {
            return None;
        }
        let left = at - now;
        (left > MIN).then(|| if left > AGAIN + MIN { now + AGAIN } else { self.at() })
    }
    /// When the card goes by itself: a minute after the last of its times, and never before it stood a minute
    pub fn until(&self, opened: i64) -> i64 {
        if self.notes.iter().any(|n| n.is_day()) {
            return i64::MAX;
        }
        self.notes.iter().map(|n| n.at).max().unwrap_or(0).max(opened) + MIN
    }
    fn done(&self) -> Rect {
        let y = self.height() - FOOT + 6.0;
        (W - P - 84.0, y, W - P, y + 32.0)
    }
    fn more(&self) -> Rect {
        let d = self.done();
        (d.0 - 160.0, d.1, d.0 - 10.0, d.3)
    }
    pub fn hit(&self, x: f32, y: f32, now: i64) -> Hit {
        let on = |r: Rect| x >= r.0 && x < r.2 && y >= r.1 && y < r.3;
        if on(self.done()) {
            Hit::Done
        } else if self.again(now).is_some() && on(self.more()) {
            Hit::Again
        } else {
            Hit::None
        }
    }

    pub fn draw(&self, k: f32, now: i64) -> Canvas {
        let c = flyview::pal(self.dark);
        let mut g = Canvas::new(W, self.height(), k, c.bg);
        g.fill((0.0, 0.0, W, 4.0), c.fill);
        g.fill((0.0, 4.0, W, 5.5), c.gold);
        for (i, n) in self.notes.iter().enumerate() {
            let y = 8.0 + i as f32 * ROW;
            if n.is_day() {
                g.text(Face::Strong, 16.0, &n.name, (P, y + 5.0, W - P, y + 31.0), c.ink, Align::Right);
                g.text(Face::Text, 12.5, &n.when, (P, y + 30.0, W - P, y + 50.0), c.muted, Align::Right);
                continue;
            }
            let hour = (self.hm)(n.at);
            let wide = g.width(Face::Strong, 26.0, &hour) + 14.0;
            g.text(Face::Strong, 26.0, &hour, (P, y, P + wide, y + ROW - 4.0), c.brand, Align::Left);
            g.text(Face::Text, 12.5, &left(n.at - now), (P + wide, y + 7.0, W - P, y + 26.0), c.muted, Align::Right);
            g.text(Face::Strong, 16.0, &n.name, (P + wide, y + 25.0, W - P, y + 51.0), c.ink, Align::Right);
        }
        let d = self.done();
        g.round(d, 8.0, if self.hover == Hit::Done { 0x1d6b84 } else { c.fill }, None);
        g.text(Face::Strong, 13.5, "הבנתי", d, 0xffffff, Align::Mid);
        if let Some(t) = self.again(now) {
            let r = self.more();
            g.round(r, 8.0, if self.hover == Hit::Again { c.hover } else { c.soft }, None);
            g.text(Face::Strong, 13.5, if t == self.at() { "להזכיר שוב בזמן עצמו" } else { "להזכיר בעוד 5 דקות" }, r, c.brand, Align::Mid);
        }
        g
    }
}

fn left(ms: i64) -> String {
    match (ms + MIN - 1) / MIN {
        m if m <= 0 => "הגיע הזמן".into(),
        1 => "בעוד דקה".into(),
        2 => "בעוד שתי דקות".into(),
        m if m < 60 => format!("בעוד {m} דקות"),
        60 => "בעוד שעה".into(),
        m => format!("בעוד {}:{:02} שעות", m / 60, m % 60),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> Cfg {
        Cfg { place: Some((31.778, 35.2354, 754.0)), place_name: "ירושלים".into(), ..Cfg::default() }
    }
    fn a(id: &str, before: i64) -> Alert {
        Alert { id: id.into(), before, sound: true }
    }
    /// h:m by Israel's winter clock
    fn at(rd: i64, h: i64, m: i64) -> i64 {
        (rd - 719163) * 86_400_000 + ((h - 2) * 60 + m) * MIN
    }

    #[test]
    fn the_next_reminder_and_never_on_shabbat() {
        let fri = fixed_from_greg(2026, 12, 25);
        let all = [a("shma_gra", 10), a("candles", 15), a("shkia", 0), a("end", 30)];
        // Friday morning: the Shema, ten minutes before its time
        let n = next(&all, &cfg(), fri, at(fri, 6, 0));
        assert_eq!((n.len(), n[0].name.as_str(), n[0].at - n[0].ring), (1, "סוף זמן קריאת שמע – גר\"א", 10 * MIN), "{n:?}");
        // then the candles
        let n = next(&all, &cfg(), fri, n[0].ring);
        assert_eq!((n[0].name.as_str(), n[0].at - n[0].ring), ("הדלקת נרות", 15 * MIN));
        // then nothing until Shabbat ends: not the sunset, not Shabbat morning's Shema, and the end is not told before it
        let n = next(&all, &cfg(), fri, n[0].ring);
        assert!(n[0].name.starts_with("צאת השבת") && n[0].ring == n[0].at && n[0].ring > at(fri + 1, 17, 0), "{n:?}");
        // the festival beside Shabbat: Rosh Hashana 5787, Shabbat and Sunday; from Friday's candles nothing before Sunday night
        let rh = fixed_from_hebrew(5787, TISHREI, 1);
        let n = next(&[a("shma_gra", 10), a("mincha_g", 0)], &cfg(), rh - 1, at(rh - 1, 20, 0));
        assert!(n[0].ring > at(rh + 2, 5, 0), "{} {n:?}", rh);
        // Shavuot that falls on a weekday, with the days before and after it
        let sh = fixed_from_hebrew(5787, 3, 6);
        for h in 0..48 {
            for x in next(&[a("shma_gra", 10), a("netz", 0), a("shkia", 5), a("chatzot", 0)], &cfg(), sh - 1, at(sh - 1, h, 0)) {
                assert!(x.ring <= at(sh - 1, 21, 0) || x.ring > at(sh, 17, 0), "{x:?}");
            }
        }
        // no place, no reminder; and what does not read as one is left out
        assert!(next(&all, &Cfg::default(), fri, 0).is_empty());
        assert_eq!(read(Some(&json!([{ "id": "netz" }, 5, { "before": 3 }, { "id": "shkia", "before": 9999, "sound": false }]))), [a("netz", 0), Alert { id: "shkia".into(), before: 180, sound: false }]);
        assert_eq!(read(Some(&write(&all))), all);
    }

    #[test]
    fn the_users_own_days_are_told_before_them() {
        // a yahrzeit on 19 Tevet 5787 (Tuesday, Dec 29 2026), kept by the Hebrew calendar; a birthday on Jan 3 (Sunday)
        let yz = fixed_from_hebrew(5787, 10, 19);
        assert_eq!(yz, fixed_from_greg(2026, 12, 29));
        let ev = |remind: Value| json!({ "id": "a", "kind": "yahrzeit", "name": "פלוני", "cal": "h", "y": 5775, "m": 10, "d": 19, "remind": remind });
        let with = |e: Vec<Value>| Cfg { events: e, ..cfg() };
        let told = |c: &Cfg, g: Option<i64>, rd: i64, h: i64| days(c, g, rd, at(rd, h, 0)).into_iter().map(|n| (n.key, n.when)).collect::<Vec<_>>();
        // no setting, no reminder; the general setting, a day before
        let c = with(vec![ev(Value::Null)]);
        assert!(told(&c, None, yz - 1, 10).is_empty() && !any_day(&c.events, None) && any_day(&c.events, Some(1)));
        assert!(told(&c, Some(1), yz - 2, 10).is_empty());
        assert_eq!(told(&c, Some(1), yz - 1, 10), [(format!("a@{yz}"), "מחר, יום שלישי י\"ט טבת".to_string())]);
        // after the sunset of the day before that, the Hebrew day before it has begun: told already
        assert_eq!(told(&c, Some(1), yz - 2, 20).len(), 1);
        // still told on the day itself (the computer was off), and not after it
        assert_eq!(told(&c, Some(1), yz, 10), [(format!("a@{yz}"), "היום, יום שלישי י\"ט טבת".to_string())]);
        assert!(told(&c, Some(1), yz + 1, 10).is_empty());
        // the event's own choice comes first: never, or a week
        assert!(told(&with(vec![ev(json!(-1))]), Some(1), yz - 1, 10).is_empty());
        assert_eq!(told(&with(vec![ev(json!(7))]), None, yz - 7, 10)[0].1, "בעוד שבוע, יום שלישי י\"ט טבת");
        // three days before would be Shabbat (Dec 26): told on Friday, and on Shabbat nothing is asked (the helper is silent)
        let c3 = with(vec![ev(json!(3))]);
        assert!(told(&c3, None, yz - 5, 10).is_empty());
        assert_eq!(told(&c3, None, yz - 4, 10)[0].1, "בעוד 4 ימים, יום שלישי י\"ט טבת");
        // a civil birthday: no change at sunset; the day without its marks
        let b = Cfg { events: vec![json!({ "id": 7, "kind": "birthday", "name": "פלונית", "cal": "g", "y": 2000, "m": 1, "d": 3, "remind": 1 })], plain_day: true, ..cfg() };
        let jan3 = fixed_from_greg(2027, 1, 3);
        // the day before it is Shabbat, so it is told on Friday; and once Shabbat is over, "tomorrow"
        assert!(told(&b, None, jan3 - 3, 23).is_empty());
        assert_eq!(told(&b, None, jan3 - 2, 10)[0].1, "בעוד יומיים, יום ראשון כד טבת");
        let n = days(&b, None, jan3 - 1, at(jan3 - 1, 21, 0));
        assert_eq!((n[0].key.as_str(), n[0].name.as_str(), n[0].when.as_str()), (format!("7@{jan3}").as_str(), "יום הולדת פלונית (27)", "מחר, יום ראשון כד טבת"));
    }

    #[test]
    fn the_card() {
        fn hm(t: i64) -> String {
            let m = (t / MIN + 120).rem_euclid(1440);
            format!("{:02}:{:02}", m / 60, m % 60)
        }
        let fri = fixed_from_greg(2026, 12, 25);
        let note = |name: &str, t: i64| Note { name: name.into(), at: t, ring: t - 10 * MIN, sound: true, when: String::new(), key: String::new() };
        let t = at(fri, 9, 8);
        let c = Card { notes: vec![note("סוף זמן קריאת שמע – גר\"א", t)], dark: false, hover: Hit::None, hm };
        let now = t - 10 * MIN;
        assert_eq!(c.again(now), Some(now + AGAIN));
        assert_eq!(c.again(t - 4 * MIN), Some(t));
        assert_eq!(c.again(t), None);
        let (d, m) = (c.done(), c.more());
        assert_eq!((c.hit(d.0 + 2.0, d.1 + 2.0, now), c.hit(m.0 + 2.0, m.1 + 2.0, now), c.hit(m.0 + 2.0, m.1 + 2.0, t), c.hit(5.0, 40.0, now)), (Hit::Done, Hit::Again, Hit::None, Hit::None));
        assert!(worth(&c.notes[0], t) && !worth(&c.notes[0], t + 3 * MIN));
        let two = Card { notes: vec![note("הדלקת נרות", t), note("סוף זמן קריאת שמע – מג\"א", t + 3 * MIN)], dark: true, hover: Hit::Again, hm };
        // one of the user's own days: no hour, no "again", and the card stays until it is read
        let day = Note { name: "יום פטירת פלוני (12 שנים)".into(), at: t + 86_400_000, ring: now, sound: true, when: "מחר, יום שלישי י\"ט טבת".into(), key: "a@1".into() };
        let mut mine = Card { notes: vec![note("הדלקת נרות", t), day.clone()], dark: false, hover: Hit::None, hm };
        assert_eq!((mine.until(now), mine.keys(), mine.again(now).is_some()), (i64::MAX, vec!["a@1".to_string()], true));
        assert!(!mine.tidy(t) && mine.tidy(t + 2 * MIN) && mine.notes == [day.clone()] && mine.again(now).is_none() && worth(&day, t + 9 * 86_400_000));
        // a card of days alone says the same until it is read; more reminders push only times of the day out, a day
        // never, and the time that came last is always there
        assert!(!mine.moves() && two.moves());
        let other = |k: &str| Note { name: format!("יום {k}"), key: k.into(), ..day.clone() };
        mine.add(&[note("א", t), note("ב", t), other("b@1")], 4);
        assert!(mine.notes.len() == 4 && mine.moves());
        mine.add(&[other("c@1"), other("d@1")], 4);
        assert!(mine.keys().len() == 4 && mine.notes.len() == 5 && mine.notes.iter().any(|n| n.name == "ב"));
        for k in ["e@1", "f@1", "e@1"] {
            mine.add(&[other(k)], 4);
        }
        mine.add(&[note("ג", t)], 4);
        assert_eq!(mine.keys(), ["a@1", "b@1", "c@1", "d@1", "f@1", "e@1"].map(String::from).to_vec());
        assert!(mine.notes.len() == 7 && mine.notes.iter().any(|n| n.name == "ג") && !mine.notes.iter().any(|n| n.name == "ב"));
        let both = Card { notes: vec![note("הדלקת נרות", t), day], dark: false, hover: Hit::None, hm };
        if let Ok(dir) = std::env::var("OK_FLYVIEW_SHOTS") {
            for (n, c, now) in [("alert-light", &c, now), ("alert-two-dark", &two, now), ("alert-now", &c, t), ("alert-day", &mine, now), ("alert-day-and-time", &both, now)] {
                flyview::save_png(&c.draw(2.0, now), &std::path::Path::new(&dir).join(format!("{n}.png")));
            }
        }
    }
}
