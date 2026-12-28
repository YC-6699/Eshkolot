//! Reminders before the times of the day (the calendar's settings, `S.cal.alerts`): which one rings when, and the small
//! card it is shown in, drawn as the small calendar is (paint.rs). The window that shows it is src-tauri/src/alert_win.rs,
//! in the date's helper, so a reminder comes also while the program is closed.
//!
//! Never on Shabbat or a festival: from sunset until their end by the user's own opinion nothing rings and no card
//! comes up. The end itself is told when it comes, never before it.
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
                    found.push(Note { name: name.to_string(), at, ring, sound: a.sound });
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
    now <= n.at.max(n.ring) + LATE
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
    fn at(&self) -> i64 {
        self.notes.iter().map(|n| n.at).min().unwrap_or(0)
    }
    /// The moment "again" would tell it, none when the time is upon us
    pub fn again(&self, now: i64) -> Option<i64> {
        let left = self.at() - now;
        (left > MIN).then(|| if left > AGAIN + MIN { now + AGAIN } else { self.at() })
    }
    /// When the card goes by itself: a minute after the last of its times, and never before it stood a minute
    pub fn until(&self, opened: i64) -> i64 {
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
    fn the_card() {
        fn hm(t: i64) -> String {
            let m = (t / MIN + 120).rem_euclid(1440);
            format!("{:02}:{:02}", m / 60, m % 60)
        }
        let fri = fixed_from_greg(2026, 12, 25);
        let note = |name: &str, t: i64| Note { name: name.into(), at: t, ring: t - 10 * MIN, sound: true };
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
        if let Ok(dir) = std::env::var("OK_FLYVIEW_SHOTS") {
            for (n, c, now) in [("alert-light", &c, now), ("alert-two-dark", &two, now), ("alert-now", &c, t)] {
                flyview::save_png(&c.draw(2.0, now), &std::path::Path::new(&dir).join(format!("{n}.png")));
            }
        }
    }
}
