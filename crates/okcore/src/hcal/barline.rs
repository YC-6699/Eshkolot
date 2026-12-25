//! What the date says beside the taskbar's clock (src-tauri/src/taskbar_text.rs draws it) and in the tip of its icon:
//! the Hebrew date with what the user chose to have beside it (the calendar's settings, `S.cal.trayParts`), and when
//! its day turns (`S.cal.trayTurn`).
use super::*;

/// When the Hebrew day of the taskbar's date turns
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Turn {
    #[default]
    Midnight,
    Sunset,
    /// the stars' coming out (8.5° under the horizon)
    Night,
}

impl Turn {
    pub fn of(s: &str) -> Turn {
        match s {
            "sunset" => Turn::Sunset,
            "night" => Turn::Night,
            _ => Turn::Midnight,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Turn::Midnight => "midnight",
            Turn::Sunset => "sunset",
            Turn::Night => "night",
        }
    }
    /// The moment the evening of the civil day rd begins (ms since 1970, UTC); none at midnight, or where the sun does not set
    fn evening(self, rd: i64, p: &zmanim::Place) -> Option<i64> {
        let id = match self {
            Turn::Midnight => return None,
            Turn::Sunset => "shkia",
            Turn::Night => "tzeit85",
        };
        zmanim::times(rd, p).into_iter().find(|x| x.0 == id).and_then(|x| x.3).map(|m| ((rd - 719163) as f64 * 86_400_000.0 + m * 60_000.0) as i64)
    }
    /// The Hebrew day at the moment `now` of the civil day `civil`, and the ms until it turns next (midnight apart)
    pub fn day(self, civil: i64, now: i64, p: Option<zmanim::Place>) -> (i64, Option<i64>) {
        let Some(p) = p else { return (civil, None) };
        match self.evening(civil, &p) {
            Some(t) if now >= t => (civil + 1, self.evening(civil + 1, &p).map(|t| t - now)),
            Some(t) => (civil, Some(t - now)),
            None => (civil, None),
        }
    }
}

/// The two short columns beside the clock: the Hebrew date (over it the weekday and what falls on the day), and the
/// hour with the civil date under it. A line that was not chosen is empty.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Lines {
    pub heb: [String; 2],
    pub clock: [String; 2],
}

/// What may stand beside the Hebrew date, and what does until the user chooses
pub const PARTS: [&str; 4] = ["weekday", "event", "hour", "civil"];
pub const PARTS_DEF: [&str; 2] = ["weekday", "event"];

/// The festival, fast or special day of rd, else the week's portion
fn event(rd: i64, o: &Opts) -> Option<String> {
    let mine = holidays::personal(rd, &o.events).into_iter().filter_map(|e| e.get("t").and_then(|t| t.as_str()).map(String::from));
    let day = holidays::YearCache::default().items(rd, o).into_iter().filter(|(_, k)| *k != "info").map(|(t, _)| short(&t));
    day.chain(mine).next().or_else(|| parasha::of_week(rd, o.israel).map(|p| format!("פרשת {p}")))
}

/// Without the molad, which is a line of its own length
fn short(t: &str) -> String {
    t.split(" – המולד").next().unwrap_or(t).to_string()
}

/// `rd` the Hebrew day shown, `civil` the civil day, `hm` the computer's hour and minute
pub fn lines(rd: i64, civil: i64, hm: (u32, u32), parts: &[String], o: &Opts) -> Lines {
    let on = |p: &str| parts.iter().any(|x| x == p);
    let ev = if on("event") { event(rd, o) } else { None };
    let wd = on("weekday").then(|| match dow(rd) {
        6 => "שבת".to_string(),
        d => format!("יום {}", DAY_NAMES[d as usize]),
    });
    let top: Vec<String> = wd.into_iter().chain(ev).collect();
    let (y, m, d) = greg_from_fixed(civil);
    Lines { heb: [top.join(" · "), hebrew_text(rd)], clock: [if on("hour") { format!("{:02}:{:02}", hm.0, hm.1) } else { String::new() }, if on("civil") { format!("{d:02}/{m:02}/{y}") } else { String::new() }] }
}

/// The icon's tip: the day in full, all that falls on it, the portion
pub fn tip(rd: i64, o: &Opts) -> String {
    let (y, m, d) = hebrew_from_fixed(rd);
    let mut s = format!("יום {}, {} {} {}", DAY_NAMES[dow(rd) as usize], day_label(d), month_name(y, m), year_label(y, true));
    for (t, _) in holidays::YearCache::default().items(rd, o).into_iter().filter(|(_, k)| *k != "info") {
        s.push('\n');
        s.push_str(&short(&t));
    }
    if let Some(p) = parasha::of_week(rd, o.israel) {
        s.push_str(&format!("\nפרשת {p}"));
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    fn o() -> Opts {
        Opts { israel: true, ashkenaz: false, learn: vec![], events: vec![], hide: vec![], walled: false }
    }
    fn v(p: &[&str]) -> Vec<String> {
        p.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn only_what_was_chosen_is_written() {
        let fri = fixed_from_greg(2026, 12, 25);
        let l = lines(fri, fri, (7, 5), &v(&PARTS_DEF), &o());
        assert_eq!((l.heb[0].as_str(), l.clock), ("יום שישי · פרשת ויחי", [String::new(), String::new()]));
        assert!(l.heb[1].contains("ט״ו"));
        let l = lines(fri + 1, fri, (17, 5), &v(&["weekday", "hour", "civil"]), &o());
        assert_eq!((l.heb[0].as_str(), l.clock[0].as_str(), l.clock[1].as_str()), ("שבת", "17:05", "25/12/2026"));
        assert_eq!(lines(fri, fri, (7, 5), &[], &o()).heb[0], "");
        // the Shabbat that blesses the month: without the molad
        let mev = on_or_before(6, fixed_from_hebrew(5787, 11, 1) - 1);
        assert!(!lines(mev, mev, (7, 5), &v(&PARTS_DEF), &o()).heb[0].contains("המולד") && !tip(mev, &o()).contains("המולד"));
    }

    #[test]
    fn the_day_turns_when_the_user_wants() {
        let fri = fixed_from_greg(2026, 12, 25);
        let p = zmanim::Place { lat: 31.778, lon: 35.2354, elev: 754.0 };
        let at = |h: i64, m: i64| (fri - 719163) * 86_400_000 + ((h - 2) * 60 + m) * 60_000;
        // sunset 16:45, the stars about 17:20 (Israel time)
        assert_eq!(Turn::Midnight.day(fri, at(23, 0), Some(p)), (fri, None));
        assert_eq!(Turn::Sunset.day(fri, at(16, 30), Some(p)).0, fri);
        assert_eq!(Turn::Sunset.day(fri, at(17, 0), Some(p)).0, fri + 1);
        assert_eq!(Turn::Night.day(fri, at(17, 0), Some(p)).0, fri);
        assert_eq!(Turn::Night.day(fri, at(17, 40), Some(p)).0, fri + 1);
        let (_, left) = Turn::Night.day(fri, at(12, 0), Some(p));
        assert!((5 * 3_600_000..6 * 3_600_000).contains(&left.unwrap()));
        assert_eq!(Turn::Sunset.day(fri, at(23, 0), None), (fri, None));
    }
}
