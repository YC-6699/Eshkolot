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

/// The two short columns beside the clock: the Hebrew date (under it the weekday and what falls on the day), and the
/// hour with the civil date under it. A line that was not chosen is empty.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Lines {
    pub heb: [String; 2],
    pub clock: [String; 2],
}

/// What may stand beside the Hebrew date, and what does until the user chooses
pub const PARTS: [&str; 4] = ["weekday", "event", "hour", "civil"];
/// How it is written: the hour with its seconds
pub const WITH_SECONDS: &str = "seconds";
/// How it is written: the hour of twelve, with AM / PM after it
pub const TWELVE: &str = "twelve";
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

/// `rd` the Hebrew day shown, `civil` the civil day, `hms` the computer's hour, minute and second
pub fn lines(rd: i64, civil: i64, hms: (u32, u32, u32), parts: &[String], o: &Opts) -> Lines {
    let on = |p: &str| parts.iter().any(|x| x == p);
    let ev = if on("event") { event(rd, o) } else { None };
    let wd = on("weekday").then(|| match dow(rd) {
        6 => "שבת".to_string(),
        d => format!("יום {}", DAY_NAMES[d as usize]),
    });
    let top: Vec<String> = wd.into_iter().chain(ev).collect();
    let (y, m, d) = greg_from_fixed(civil);
    let (hy, hm, hd) = hebrew_from_fixed(rd);
    // the hour of twelve as Windows writes it: no zero before it, AM / PM after it
    let (h, half) = if on(TWELVE) { (format!("{}", (hms.0 + 11) % 12 + 1), if hms.0 < 12 { " AM" } else { " PM" }) } else { (format!("{:02}", hms.0), "") };
    let hour = match (on("hour"), on(WITH_SECONDS)) {
        (false, _) => String::new(),
        (true, false) => format!("{h}:{:02}{half}", hms.1),
        (true, true) => format!("{h}:{:02}:{:02}{half}", hms.1, hms.2),
    };
    Lines { heb: [format!("{} {} {}", o.day(hd), month_name(hy, hm), year_label(hy, false)), top.join(" · ")], clock: [hour, if on("civil") { format!("{d:02}/{m:02}/{y}") } else { String::new() }] }
}

/// The icon's tip: the day in full, all that falls on it, the portion
pub fn tip(rd: i64, o: &Opts) -> String {
    let (y, m, d) = hebrew_from_fixed(rd);
    let mut s = format!("יום {}, {} {} {}", DAY_NAMES[dow(rd) as usize], o.day(d), month_name(y, m), year_label(y, true));
    for (t, _) in holidays::YearCache::default().items(rd, o).into_iter().filter(|(_, k)| *k != "info") {
        s.push('\n');
        s.push_str(&short(&t));
    }
    if let Some(p) = parasha::of_week(rd, o.israel) {
        s.push_str(&format!("\nפרשת {p}"));
    }
    s
}

/// A button of the taskbar as Windows tells of it: its left and right ends, whether its class is one of the
/// notification area's (Windows 11: `SystemTray.…`), and whether it is the Start button
#[derive(Clone, Copy, Debug)]
pub struct BarButton {
    pub left: i32,
    pub right: i32,
    pub tray: bool,
    pub start: bool,
}

/// Where the text may stand: the notification area (its two ends), and what is free of the taskbar's buttons
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BarRoom {
    pub tray: Option<(i32, i32)>,
    /// the taskbar's own ends
    pub bar: (i32, i32),
    /// the stretches with no button in them, from left to right
    pub free: Vec<(i32, i32)>,
}

impl BarRoom {
    /// Where a text of the width `w` stands on a side (its left end), if there is room for it there: as near that
    /// side's end as a free stretch lets it, `gap` away from what is beyond it, never past the taskbar's middle.
    /// So in a corner that holds a button (the widgets' weather, a common one) the text stands beside the button.
    pub fn place(&self, w: i32, gap: i32, right: bool) -> Option<i32> {
        let mid = (self.bar.0 + self.bar.1) / 2;
        if right {
            self.free.iter().rev().map(|f| (f.0.max(mid), f.1 - gap - w)).find(|f| f.1 >= f.0).map(|f| f.1)
        } else {
            self.free.iter().map(|f| (f.0 + gap, f.1.min(mid))).find(|f| f.0 + w <= f.1).map(|f| f.0)
        }
    }
}

/// Finds the notification area among the taskbar's buttons. On Windows 11 the old window of the notification area
/// (`legacy`) may say nothing true of where the icons are — on a right-to-left Windows they are at the left end —
/// so the buttons themselves are asked first: those of the notification area's own class; else the old window, when
/// buttons are inside it; else the group of buttons at an end of the taskbar that the Start button is not in.
/// The area reaches the taskbar's own end on its side. `bar` = the taskbar's ends, `h` its height.
pub fn bar_room(buttons: &[BarButton], bar: (i32, i32), legacy: Option<(i32, i32)>, h: i32) -> BarRoom {
    let mid = (bar.0 + bar.1) / 2;
    let span = |v: &[BarButton]| v.iter().fold(None, |a: Option<(i32, i32)>, b| Some(a.map_or((b.left, b.right), |a| (a.0.min(b.left), a.1.max(b.right)))));
    let own: Vec<BarButton> = buttons.iter().copied().filter(|b| b.tray).collect();
    let mut tray = span(&own);
    if tray.is_none() {
        tray = legacy.filter(|n| n.1 - n.0 > 8 && buttons.iter().any(|b| b.left >= n.0 && b.right <= n.1));
    }
    if tray.is_none() {
        // groups of buttons, a group ending where the next button is more than the taskbar's height away
        let mut sorted: Vec<BarButton> = buttons.to_vec();
        sorted.sort_by_key(|b| b.left);
        let mut groups: Vec<Vec<BarButton>> = vec![];
        for b in sorted {
            match groups.last_mut() {
                Some(g) if b.left - g.iter().map(|x| x.right).max().unwrap_or(b.left) <= h => g.push(b),
                _ => groups.push(vec![b]),
            }
        }
        if groups.len() >= 2 {
            let ends = [groups.first(), groups.last()];
            let mut at_end = ends.into_iter().flatten().filter(|g| !g.iter().any(|b| b.start)).filter_map(|g| span(g)).filter(|s| s.0 - bar.0 <= h || bar.1 - s.1 <= h);
            tray = match (at_end.next(), at_end.next()) {
                (Some(one), None) => Some(one),
                _ => None,
            };
        }
    }
    // up to the taskbar's end on its side (the corner's own button)
    let tray = tray.map(|t| if (t.0 + t.1) / 2 < mid { (bar.0, t.1) } else { (t.0, bar.1) });
    // an old window that no button is in is still not a place to write on
    let area = tray.or(legacy.filter(|n| n.1 - n.0 > 8));
    let mut taken: Vec<(i32, i32)> = buttons.iter().map(|b| (b.left, b.right)).chain(area).collect();
    taken.sort_unstable();
    let (mut free, mut at) = (vec![], bar.0);
    for (l, r) in taken {
        if l > at {
            free.push((at, l.min(bar.1)));
        }
        at = at.max(r);
    }
    if at < bar.1 {
        free.push((at, bar.1));
    }
    BarRoom { tray, bar, free }
}

/// The text as a picture of its own drawing (paint.rs): the program's letters, smoothed, the same on every computer.
/// Windows' older drawing of text, which wrote these lines first, left small Hebrew letters rough (the owner's
/// report, Dec 28 2026). `cov` is how much of each pixel the letters cover, 0–255; the window gives it its colours.
pub struct BarPic {
    pub w: usize,
    pub h: usize,
    pub cov: Vec<u8>,
    /// the columns the Hebrew date stands in
    pub heb: (usize, usize),
}

/// The letters' size in logical pixels for a size in points
fn bar_px(pt: f32) -> f32 {
    pt * 96.0 / 72.0
}
fn bar_line(pt: f32) -> f32 {
    (bar_px(pt) * 1.32).round()
}
/// The room between the two columns, the thin line in its middle
const BAR_BETWEEN: f32 = 14.0;
/// The room at each side of the text
pub const BAR_PAD: f32 = 6.0;

fn bar_face(heb: bool, i: usize) -> paint::Face {
    // the Hebrew date itself is a little bolder
    if heb && i == 0 {
        paint::Face::Strong
    } else {
        paint::Face::Text
    }
}

/// A column's width and height in logical pixels (an empty line takes no room)
fn bar_column(g: &paint::Canvas, l: &[String; 2], pt: f32, heb: bool) -> (f32, f32) {
    let on = l.iter().enumerate().filter(|(_, l)| !l.is_empty());
    // the hour's column keeps its width while its digits change
    let still = |l: &str| if heb { l.to_string() } else { l.chars().map(|c| if c.is_ascii_digit() { '0' } else { c }).collect() };
    let w = on.clone().map(|(i, l)| g.width(bar_face(heb, i), bar_px(pt), l).max(g.width(bar_face(heb, i), bar_px(pt), &still(l))).ceil() + 1.0).fold(0.0, f32::max);
    (w, on.count() as f32 * bar_line(pt))
}

/// The width and height of the whole text, in the screen's pixels at the scale `k`, without the room at its sides
pub fn bar_measure(l: &Lines, pt: f32, k: f32) -> (i32, i32) {
    let g = paint::Canvas { w: 0, h: 0, k, px: vec![] };
    let (a, b) = (bar_column(&g, &l.heb, pt, true), bar_column(&g, &l.clock, pt, false));
    (((a.0 + if b.0 > 0.0 { b.0 + BAR_BETWEEN } else { 0.0 }) * k).ceil() as i32, (a.1.max(b.1) * k).ceil() as i32)
}

/// The text in a box of w × h pixels of the screen: the Hebrew date's lines to the side `align`, and at the side
/// `clock_left` says the hour and the civil date, a thin line between the two
pub fn bar_picture(l: &Lines, pt: f32, k: f32, w: usize, h: usize, align: paint::Align, clock_left: bool) -> BarPic {
    let mut g = paint::Canvas { w, h, k, px: vec![0; w * h] };
    let (lw, lh) = (w as f32 / k, h as f32 / k);
    let clock_w = bar_column(&g, &l.clock, pt, false).0;
    let split = if clock_w == 0.0 { 0.0 } else { clock_w + BAR_BETWEEN };
    let (heb, clock) = if clock_left { ((BAR_PAD + split, lw - BAR_PAD), (BAR_PAD, BAR_PAD + clock_w)) } else { ((BAR_PAD, lw - BAR_PAD - split), (lw - BAR_PAD - clock_w, lw - BAR_PAD)) };
    for (lines, (x0, x1), is_heb, align) in [(&l.heb, heb, true, align), (&l.clock, clock, false, paint::Align::Mid)] {
        let mut top = ((lh - bar_column(&g, lines, pt, is_heb).1) / 2.0 * k).round() / k;
        for (i, line) in lines.iter().enumerate().filter(|(_, l)| !l.is_empty()) {
            g.text(bar_face(is_heb, i), bar_px(pt), line, (x0, top, x1, top + bar_line(pt)), 0xffffff, align);
            top += bar_line(pt);
        }
    }
    let mut cov: Vec<u8> = g.px.iter().map(|p| (p & 0xff) as u8).collect();
    if clock_w > 0.0 {
        let at = (((if clock_left { heb.0 - BAR_BETWEEN / 2.0 } else { heb.1 + BAR_BETWEEN / 2.0 }) * k) as usize).min(w.saturating_sub(1));
        for y in h / 4..h - h / 4 {
            cov[y * w + at] = 0x60;
        }
    }
    BarPic { w, h, cov, heb: ((heb.0 * k) as usize, ((heb.1 * k).ceil() as usize).min(w)) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn o() -> Opts {
        Opts { israel: true, ashkenaz: false, learn: vec![], events: vec![], hide: vec![], walled: false, plain_day: false }
    }
    fn v(p: &[&str]) -> Vec<String> {
        p.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn only_what_was_chosen_is_written() {
        let fri = fixed_from_greg(2026, 12, 25);
        let l = lines(fri, fri, (7, 5, 9), &v(&PARTS_DEF), &o());
        // the date above, the day and the portion under it (the owner's wish)
        assert_eq!((l.heb[0].as_str(), l.heb[1].as_str(), l.clock), ("ט\"ו טבת תשפ\"ז", "יום שישי · פרשת ויחי", [String::new(), String::new()]));
        let l = lines(fri + 1, fri, (17, 5, 9), &v(&["weekday", "hour", "civil"]), &o());
        assert_eq!((l.heb[1].as_str(), l.clock[0].as_str(), l.clock[1].as_str()), ("שבת", "17:05", "25/12/2026"));
        assert_eq!(lines(fri, fri, (7, 5, 9), &[], &o()).heb[1], "");
        // with the seconds; and the day of the month without its marks, the year with them
        let l = lines(fri, fri, (7, 5, 9), &v(&["hour", WITH_SECONDS]), &Opts { plain_day: true, ..o() });
        assert_eq!((l.heb[0].as_str(), l.clock[0].as_str()), ("טו טבת תשפ\"ז", "07:05:09"));
        assert_eq!(lines(fri, fri, (7, 5, 9), &v(&[WITH_SECONDS]), &o()).clock[0], "");
        // the hour of twelve, with the seconds too
        let h = |hms, p: &[&str]| lines(fri, fri, hms, &v(p), &o()).clock[0].clone();
        assert_eq!((h((19, 29, 4), &["hour", TWELVE]), h((0, 5, 9), &["hour", TWELVE, WITH_SECONDS]), h((12, 0, 0), &["hour", TWELVE]), h((7, 5, 9), &[TWELVE])), ("7:29 PM".into(), "12:05:09 AM".into(), "12:00 PM".into(), String::new()));
        // the Shabbat that blesses the month: without the molad
        let mev = on_or_before(6, fixed_from_hebrew(5787, 11, 1) - 1);
        assert!(!lines(mev, mev, (7, 5, 9), &v(&PARTS_DEF), &o()).heb[1].contains("המולד") && !tip(mev, &o()).contains("המולד"));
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

    #[test]
    fn the_notification_area_is_found_where_the_icons_are() {
        let b = |left: i32, right: i32, tray: bool, start: bool| BarButton { left, right, tray, start };
        // a right-to-left Windows 11 (the owner's): the icons at the left end, the programs in the middle, and the
        // old window of the notification area saying nothing of use
        let apps: Vec<BarButton> = (0..15).map(|i| b(555 + i * 54, 555 + i * 54 + 50, false, i == 14)).collect();
        let icons = [(20, 50), (60, 130), (165, 200), (215, 250), (262, 296), (302, 336)];
        let own: Vec<BarButton> = icons.iter().map(|&(l, r)| b(l, r, true, false)).chain(apps.iter().copied()).collect();
        let r = bar_room(&own, (0, 1920), Some((1919, 1920)), 48);
        assert_eq!(r.tray, Some((0, 336)));
        assert_eq!((r.place(210, 4, false), r.place(216, 4, false), r.place(210, 4, true)), (Some(340), None, Some(1706)));
        // the same when the buttons' class says nothing: the group at the end that Start is not in
        let plain: Vec<BarButton> = icons.iter().map(|&(l, r)| b(l, r, false, false)).chain(apps.iter().copied()).collect();
        assert_eq!(bar_room(&plain, (0, 1920), None, 48), r);
        // Windows 10: the old window holds the icons
        let ten = [b(0, 48, false, true), b(48, 300, false, false), b(1700, 1740, false, false), b(1750, 1915, false, false)];
        let r = bar_room(&ten, (0, 1920), Some((1690, 1920)), 40);
        assert_eq!((r.tray, r.place(200, 4, true), r.place(200, 4, false)), (Some((1690, 1920)), Some(1486), Some(304)));
        // nothing known: every button counts, so the text never stands on one
        assert_eq!(bar_room(&[b(0, 48, false, true), b(1800, 1900, false, false)], (0, 1920), None, 40).tray, Some((1800, 1920)));
        let r = bar_room(&[b(900, 1000, false, false)], (0, 1920), None, 40);
        assert_eq!((r.tray, r.free), (None, vec![(0, 900), (1000, 1920)]));
    }

    #[test]
    fn a_button_in_the_corner_leaves_the_room_beside_it() {
        let b = |left: i32, right: i32, tray: bool, start: bool| BarButton { left, right, tray, start };
        // a right-to-left Windows 11 at 125%, a search box and eight programs in the middle, the weather in the right
        // corner (feedback 49): by the icons there is no room, and between Start and the weather there is
        let mut v = vec![b(0, 420, true, false), b(1720, 1910, false, false), b(1255, 1310, false, true), b(1000, 1250, false, false)];
        v.extend((0..8).map(|i| b(610 + i * 48, 655 + i * 48, false, false)));
        let r = bar_room(&v, (0, 1920), None, 60);
        assert_eq!((r.place(260, 5, false), r.place(260, 5, true)), (None, Some(1455)));
        // the programs at the left end, the weather right beside the icons: the text on the weather's other side
        let v = [b(0, 55, false, true), b(57, 500, false, false), b(1300, 1500, false, false), b(1504, 1920, true, false)];
        let r = bar_room(&v, (0, 1920), None, 60);
        assert_eq!(r.place(260, 5, true), Some(1035));
        // full from end to end: nowhere
        let v = [b(0, 1480, false, true), b(1504, 1920, true, false)];
        let r = bar_room(&v, (0, 1920), None, 60);
        assert_eq!((r.place(260, 5, true), r.place(260, 5, false)), (None, None));
    }

    /// With OK_FLYVIEW_SHOTS=<folder> the text is written there as PNG files, as it stands on a light and a dark taskbar
    #[test]
    fn the_text_is_drawn_sharp() {
        let fri = fixed_from_greg(2026, 12, 28);
        // as it is by default, and with the hour of twelve and its seconds
        let both = [lines(fri, fri, (6, 9, 30), &v(&PARTS), &o()), lines(fri, fri, (19, 29, 30), &v(&["weekday", "event", "hour", "civil", TWELVE, WITH_SECONDS]), &o())];
        for (l, k) in both.iter().flat_map(|l| [1.0f32, 1.25, 1.5, 2.0].map(|k| (l, k))) {
            let (tw, th) = bar_measure(l, 9.0, k);
            let (w, h) = (tw as usize + (2.0 * BAR_PAD * k) as usize, (48.0 * k) as usize);
            assert!(th as usize <= h);
            let p = bar_picture(l, 9.0, k, w, h, paint::Align::Right, false);
            assert_eq!(p.cov.len(), w * h);
            // full ink in both columns, and nothing in the room at the sides
            assert!(p.cov.iter().enumerate().any(|(i, c)| *c == 255 && (p.heb.0..p.heb.1).contains(&(i % w))));
            assert!(p.cov.iter().enumerate().any(|(i, c)| *c == 255 && i % w >= p.heb.1));
            assert!((0..h).all(|y| p.cov[y * w] == 0 && p.cov[y * w + w - 1] == 0));
            if let Some(dir) = std::env::var_os("OK_FLYVIEW_SHOTS").map(std::path::PathBuf::from) {
                for dark in [false, true] {
                    let (bg, ink) = if dark { (0x202020u32, 0xffffffu32) } else { (0xdcdcdc, 0x1c1c1c) };
                    let mix = |c: u8, sh: u32| (((ink >> sh) & 0xff) * c as u32 + ((bg >> sh) & 0xff) * (255 - c as u32)) / 255;
                    let g = paint::Canvas { w, h, k, px: p.cov.iter().map(|c| (mix(*c, 16) << 16) | (mix(*c, 8) << 8) | mix(*c, 0)).collect() };
                    flyview::save_png(&g, &dir.join(format!("bar-{}-{k}{}.png", if dark { "dark" } else { "light" }, if l.clock[0].ends_with('M') { "-12" } else { "" })));
                }
            }
        }
    }
}
