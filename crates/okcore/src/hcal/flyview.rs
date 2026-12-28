//! The small calendar that comes up from the taskbar's date, as it is seen: what is shown, where everything stands,
//! what a click does, and its picture (paint.rs). In the program's own look (the owner's request, Dec 25 2026: a design
//! of אשכולות, not Windows' and not another program's): the brand's blue-green at its head with the gold line under it,
//! the Hebrew dates in the books' letters, everything else in the menus'. No window here: src-tauri/src/cal_flyout.rs
//! shows the picture and passes the mouse and the keys, so all of this is tested, and seen, on any computer.
//!
//! On the table, always: the day (its Hebrew date, the weekday and the civil date, the portion or the festival and the
//! candles), ONE line of the next time of the day, and the month. One click away, in the month's own place, so the
//! window never changes its size and nothing moves: all the times of the chosen day (a click on that line) and the
//! year's months (a click on the month's name). Which calendar is shown is a setting of the calendar tool, not a
//! button here.
use super::flyout::{self, Cfg, Day, Month, Time};
use super::paint::{Align, Canvas, Face, Rect};
use super::*;

/// The calendar shown: Hebrew months with the civil days beside the Hebrew ones, Hebrew alone, or civil months
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Show {
    #[default]
    Both,
    Hebrew,
    Civil,
}

impl Show {
    pub fn of(s: &str) -> Show {
        match s {
            "hebrew" => Show::Hebrew,
            "civil" => Show::Civil,
            _ => Show::Both,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Show::Both => "both",
            Show::Hebrew => "hebrew",
            Show::Civil => "civil",
        }
    }
}

/// What stands under the line of the next time
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Panel {
    Month,
    Times,
    Year,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Hit {
    #[default]
    None,
    /// back to today
    Today,
    /// the line of the next time: all the times, and back
    Times,
    /// the month's name: the year's months, and back
    Title,
    Prev,
    Next,
    Day(i64),
    Month(i64),
    Full,
    Settings,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Key {
    Prev,
    Next,
    Home,
    /// days to move the chosen day by
    By(i64),
    Enter,
}

/// What the window has to do after a click or a key
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Do {
    Nothing,
    Draw,
    /// the program's calendar, at that day
    Full(i64),
    Settings,
}

pub struct View {
    pub cfg: Cfg,
    pub show: Show,
    pub dark: bool,
    /// today's Hebrew day (after sunset, when the date changes then, the next one), and the civil today
    pub today: i64,
    pub civil: i64,
    pub hover: Hit,
    pub panel: Panel,
    pub sel: i64,
    month: Month,
    day: Day,
    /// the year whose months are shown
    year: i64,
    /// the first time shown, when they are more than the place holds
    scroll: usize,
    /// a moment as the computer's clock writes it
    hm: fn(i64) -> String,
}

/* ---------------- sizes, in logical pixels (96 dpi) ---------------- */

pub const W: f32 = 344.0;
const P: f32 = 18.0;
const HEAD: f32 = 96.0;
const LINE: f32 = 56.0;
const BAR: f32 = 48.0;
const WEEK: f32 = 22.0;
const CW: f32 = 44.0;
const CH: f32 = 41.0;
const FOOT: f32 = 46.0;
/// where the month (or what takes its place) begins and ends
const TOP: f32 = HEAD + LINE;
const GRID: f32 = TOP + BAR + WEEK;
const BOTTOM: f32 = GRID + 6.0 * CH + 8.0;
pub const H: f32 = BOTTOM + FOOT;
const BTN: f32 = 32.0;
/// the place of the list of times, and a row of it: lower when there are many, so all are seen at once
const LIST: f32 = BOTTOM - TOP - 48.0;
const ROW: f32 = 28.0;
const ROW_LOW: f32 = 21.0;

const TODAY_BTN: Rect = (P - 4.0, 16.0, P + 52.0, 42.0);
const NEXT_BTN: Rect = (P - 6.0, TOP + 9.0, P - 6.0 + BTN, TOP + 9.0 + BTN);
const PREV_BTN: Rect = (P - 6.0 + BTN + 2.0, TOP + 9.0, P - 4.0 + 2.0 * BTN, TOP + 9.0 + BTN);
const SET_BTN: Rect = (P - 6.0, BOTTOM + 7.0, P - 6.0 + BTN, BOTTOM + 7.0 + BTN);
const FULL_BTN: Rect = (W - P - 132.0, BOTTOM + 8.0, W - P + 8.0, BOTTOM + 8.0 + 30.0);
const TITLE: Rect = (P + 2.0 * BTN + 4.0, TOP + 5.0, W - P + 8.0, TOP + BAR - 5.0);

/// the days' columns: Sunday at the right
fn col(i: usize) -> f32 {
    W - P - (i as f32 + 1.0) * CW
}
fn cell(i: usize) -> Rect {
    let (x, y) = (col(i % 7), GRID + (i / 7) as f32 * CH);
    (x, y, x + CW, y + CH)
}
/// a month in the year's twelve or thirteen: three a row
fn month_box(i: usize, n: usize) -> Rect {
    let rows = n.div_ceil(3) as f32;
    let (cw, ch) = ((W - 2.0 * P) / 3.0, (BOTTOM - TOP - BAR - 8.0) / rows);
    let x = W - P - ((i % 3) as f32 + 1.0) * cw;
    let y = TOP + BAR + (i / 3) as f32 * ch;
    (x + 3.0, y + 3.0, x + cw - 3.0, y + ch - 3.0)
}

/* ---------------- colours: the program's (its light theme "clear", and its dark one) ---------------- */

pub(super) struct Pal {
    pub(super) bg: u32,
    pub(super) ink: u32,
    pub(super) muted: u32,
    pub(super) line: u32,
    /// the head and today
    pub(super) fill: u32,
    /// the line of the next time, the foot
    pub(super) soft: u32,
    pub(super) hover: u32,
    pub(super) brand: u32,
    pub(super) gold: u32,
    /// the column of Shabbat
    pub(super) shab: u32,
    pub(super) head2: u32,
    pub(super) head3: u32,
}

const LIGHT: Pal = Pal { bg: 0xffffff, ink: 0x1d2025, muted: 0x656b74, line: 0xe1e6ea, fill: 0x005873, soft: 0xeef4f6, hover: 0xdfeaee, brand: 0x005873, gold: 0xb2834b, shab: 0xf5f8f9, head2: 0xd5e6ec, head3: 0xf0cf9f };
const DARK: Pal = Pal { bg: 0x1e2225, ink: 0xe6e8ea, muted: 0x9aa3aa, line: 0x343a3f, fill: 0x0f5a70, soft: 0x252b2f, hover: 0x32404a, brand: 0x7cc4d8, gold: 0xd6aa72, shab: 0x23292c, head2: 0xcfe2e8, head3: 0xf0cf9f };
pub(super) fn pal(dark: bool) -> &'static Pal {
    if dark {
        &DARK
    } else {
        &LIGHT
    }
}

/// the settings' wheel of the program's own icons (00-icons.ts), as points in a square of 24
const GEAR: &[(f32, f32)] = &[
    (12.22, 2.00),
    (11.78, 2.00),
    (11.01, 2.15),
    (10.37, 2.59),
    (9.93, 3.23),
    (9.78, 4.00),
    (9.78, 4.18),
    (9.51, 5.18),
    (8.78, 5.91),
    (8.35, 6.16),
    (7.35, 6.43),
    (6.35, 6.16),
    (6.20, 6.08),
    (5.46, 5.83),
    (4.68, 5.88),
    (3.98, 6.22),
    (3.47, 6.81),
    (3.25, 7.19),
    (3.00, 7.93),
    (3.05, 8.71),
    (3.39, 9.41),
    (3.98, 9.92),
    (4.13, 10.02),
    (4.86, 10.75),
    (5.13, 11.74),
    (5.13, 12.25),
    (5.01, 12.94),
    (4.66, 13.54),
    (4.13, 13.99),
    (3.98, 14.08),
    (3.39, 14.59),
    (3.05, 15.29),
    (3.00, 16.07),
    (3.25, 16.81),
    (3.47, 17.19),
    (3.98, 17.78),
    (4.68, 18.12),
    (5.46, 18.17),
    (6.20, 17.92),
    (6.35, 17.84),
    (7.35, 17.57),
    (8.35, 17.84),
    (8.78, 18.09),
    (9.51, 18.82),
    (9.78, 19.82),
    (9.78, 20.00),
    (9.93, 20.77),
    (10.37, 21.41),
    (11.01, 21.85),
    (11.78, 22.00),
    (12.22, 22.00),
    (12.99, 21.85),
    (13.63, 21.41),
    (14.07, 20.77),
    (14.22, 20.00),
    (14.22, 19.82),
    (14.49, 18.82),
    (15.22, 18.09),
    (15.65, 17.84),
    (16.65, 17.57),
    (17.65, 17.84),
    (17.80, 17.92),
    (18.54, 18.17),
    (19.32, 18.12),
    (20.02, 17.78),
    (20.53, 17.19),
    (20.75, 16.80),
    (21.00, 16.06),
    (20.95, 15.28),
    (20.61, 14.58),
    (20.02, 14.07),
    (19.87, 13.99),
    (19.34, 13.54),
    (18.99, 12.94),
    (18.87, 12.25),
    (18.87, 11.75),
    (18.99, 11.06),
    (19.34, 10.46),
    (19.87, 10.01),
    (20.02, 9.92),
    (20.61, 9.41),
    (20.95, 8.71),
    (21.00, 7.93),
    (20.75, 7.19),
    (20.53, 6.81),
    (20.02, 6.22),
    (19.32, 5.88),
    (18.54, 5.83),
    (17.80, 6.08),
    (17.65, 6.16),
    (16.65, 6.43),
    (15.65, 6.16),
    (15.22, 5.91),
    (14.49, 5.18),
    (14.22, 4.18),
    (14.22, 4.00),
    (14.07, 3.23),
    (13.63, 2.59),
    (12.99, 2.15),
    (12.22, 2.00),
    (12.22, 2.00),
];

impl View {
    pub fn new(cfg: Cfg, show: Show, today: i64, civil: i64, dark: bool, hm: fn(i64) -> String) -> View {
        let month = flyout::month_of(today, show == Show::Civil, &cfg);
        let day = flyout::day(today, &cfg);
        let year = month.y;
        View { cfg, show, dark, today, civil, hover: Hit::None, panel: Panel::Month, sel: today, month, day, year, scroll: 0, hm }
    }

    /// What is under a point
    pub fn hit(&self, x: f32, y: f32) -> Hit {
        let on = |r: Rect| x >= r.0 && x < r.2 && y >= r.1 && y < r.3;
        if self.sel != self.today && on(TODAY_BTN) {
            return Hit::Today;
        }
        if on((0.0, HEAD, W, TOP)) {
            return Hit::Times;
        }
        if on(SET_BTN) {
            return Hit::Settings;
        }
        if on(FULL_BTN) {
            return Hit::Full;
        }
        if self.panel == Panel::Times {
            return Hit::None;
        }
        if on(TITLE) {
            return Hit::Title;
        }
        if on(PREV_BTN) {
            return Hit::Prev;
        }
        if on(NEXT_BTN) {
            return Hit::Next;
        }
        if self.panel == Panel::Year {
            let all = flyout::year_months(self.year, self.show == Show::Civil);
            return (0..all.len()).find(|i| on(month_box(*i, all.len()))).map_or(Hit::None, |i| Hit::Month(all[i].0));
        }
        self.month.cells.iter().enumerate().find(|(i, _)| on(cell(*i))).map_or(Hit::None, |(_, c)| Hit::Day(c.rd))
    }

    /// Choose a day; its month is shown when it is not the one shown
    pub fn choose(&mut self, rd: i64) {
        self.sel = rd;
        self.day = flyout::day(rd, &self.cfg);
        self.scroll = 0;
        if !self.month.cells.iter().any(|c| c.inside && c.rd == rd) {
            self.month = flyout::month_of(rd, self.show == Show::Civil, &self.cfg);
        }
    }

    pub fn act(&mut self, h: Hit) -> Do {
        let turn = |p: Panel, to: Panel| if p == to { Panel::Month } else { to };
        match h {
            Hit::None => return Do::Nothing,
            Hit::Today => {
                self.choose(self.today);
                if self.panel == Panel::Year {
                    self.panel = Panel::Month;
                }
            }
            Hit::Times if self.cfg.place.is_none() => return Do::Settings,
            Hit::Times => {
                self.panel = turn(self.panel, Panel::Times);
                self.scroll = self.scroll_to(std::time::UNIX_EPOCH.elapsed().map_or(0, |d| d.as_millis() as i64));
            }
            Hit::Title => {
                self.year = self.month.y;
                self.panel = turn(self.panel, Panel::Year);
            }
            Hit::Prev => self.step(-1),
            Hit::Next => self.step(1),
            Hit::Day(rd) => self.choose(rd),
            Hit::Month(m) => {
                self.month = if self.show == Show::Civil { flyout::month_civil(self.year, m, &self.cfg) } else { flyout::month(self.year, m, &self.cfg) };
                self.panel = Panel::Month;
            }
            Hit::Full => return Do::Full(self.sel),
            Hit::Settings => return Do::Settings,
        }
        Do::Draw
    }

    /// The arrows and the wheel: the month before or after, the year in the year's months, a line in the times
    pub fn step(&mut self, by: i64) {
        match self.panel {
            Panel::Month => self.month = flyout::step_month(&self.month, by, &self.cfg),
            Panel::Year => self.year = (self.year + by.signum()).max(1),
            Panel::Times => {
                let most = (self.rows().len()).saturating_sub(Self::rows_fit());
                self.scroll = if by < 0 { self.scroll.saturating_sub(1) } else { (self.scroll + 1).min(most) };
            }
        }
    }

    pub fn key(&mut self, k: Key) -> Do {
        match k {
            Key::Prev => self.step(-1),
            Key::Next => self.step(1),
            Key::Home => return self.act(Hit::Today),
            Key::By(n) => {
                if self.panel == Panel::Year {
                    self.panel = Panel::Month;
                }
                self.choose(self.sel + n);
            }
            Key::Enter => return Do::Full(self.sel),
        }
        Do::Draw
    }

    /// Where a long list begins when it opens: today, with the next time in sight and the two before it
    fn scroll_to(&self, now: i64) -> usize {
        let rows = self.rows();
        let next = rows.iter().position(|(_, t)| t.is_some_and(|t| t.t >= now)).filter(|_| self.sel == self.civil);
        next.unwrap_or(0).saturating_sub(2).min(rows.len().saturating_sub(Self::rows_fit()))
    }

    fn rows_fit() -> usize {
        (LIST / ROW_LOW) as usize
    }

    /// The list of the chosen day: its festivals and notes, then its times
    fn rows(&self) -> Vec<(String, Option<&Time>)> {
        let d = &self.day;
        d.items.iter().chain(&d.notes).map(|t| (t.clone(), None)).chain(d.times.iter().map(|t| (t.name.clone(), Some(t)))).collect()
    }

    /// The line over the month: a small caption, what it says, and at its end the hour
    fn line(&self, now: i64) -> (String, String, String) {
        let hm = self.hm;
        if self.cfg.place.is_none() {
            return ("זמני היום".into(), "לבחירת מקום".into(), String::new());
        }
        if self.sel == self.today || self.sel == self.civil {
            if let Some(t) = flyout::next_time(self.civil, now, &self.cfg) {
                let min = (t.t - now + 59_999) / 60_000;
                let left = match min {
                    0 | 1 => "בעוד דקה".to_string(),
                    m if m < 60 => format!("בעוד {m} דקות"),
                    m => format!("בעוד {}:{:02} שעות", m / 60, m % 60),
                };
                return (format!("הזמן הקרוב · {left}"), t.name, hm(t.t));
            }
        }
        match self.day.sun {
            Some((a, b)) => ("זמני היום הזה".into(), format!("הנץ {} · שקיעה {}", hm(a), hm(b)), String::new()),
            None => ("זמני היום הזה".into(), "כל הזמנים".into(), String::new()),
        }
    }

    /// The head's third line: the festival (or the portion), and on their days the candles and the end of Shabbat
    fn third(&self) -> String {
        let d = &self.day;
        let mut v: Vec<String> = d.items.clone();
        if v.is_empty() || dow(self.sel) == 6 {
            v.extend(d.parasha.clone());
        }
        if let Some(t) = d.times.iter().find(|t| t.hi) {
            let name = t.name.split(" –").next().unwrap_or(&t.name);
            v.push(format!("{name} {}", (self.hm)(t.t)));
        }
        v.join(" · ")
    }

    /// The picture at `k` pixels of the screen for a logical one, at the moment `now` (ms since 1970)
    pub fn draw(&self, k: f32, now: i64) -> Canvas {
        let c = pal(self.dark);
        let mut g = Canvas::new(W, H, k, c.bg);
        self.draw_head(&mut g, c);
        self.draw_line(&mut g, c, now);
        match self.panel {
            Panel::Month => self.draw_month(&mut g, c),
            Panel::Year => self.draw_year(&mut g, c),
            Panel::Times => self.draw_times(&mut g, c, now),
        }
        self.draw_foot(&mut g, c);
        g
    }

    fn draw_head(&self, g: &mut Canvas, c: &Pal) {
        g.fill((0.0, 0.0, W, HEAD), c.fill);
        g.fill((0.0, HEAD - 2.0, W, HEAD), c.gold);
        let away = self.sel != self.today;
        let end = if away { TODAY_BTN.2 + 8.0 } else { P };
        g.text(Face::Strong, 24.0, &self.day.date, (end, 12.0, W - P, 44.0), 0xffffff, Align::Right);
        let mut two = format!("{} · {}", self.day.weekday, self.day.greg);
        if self.sel == self.today && self.today != self.civil {
            two.push_str(" · החל מהערב");
        }
        g.text(Face::Text, 14.0, &two, (P, 44.0, W - P, 65.0), c.head2, Align::Right);
        g.text(Face::Strong, 14.0, &self.third(), (P, 65.0, W - P, 87.0), c.head3, Align::Right);
        if away {
            g.round(TODAY_BTN, 13.0, if self.hover == Hit::Today { 0x2f7a92 } else { 0x1d6b84 }, None);
            g.text(Face::Strong, 13.0, "היום", TODAY_BTN, 0xffffff, Align::Mid);
        }
    }

    fn draw_line(&self, g: &mut Canvas, c: &Pal, now: i64) {
        g.fill((0.0, HEAD, W, TOP), if self.hover == Hit::Times { c.hover } else { c.soft });
        g.rule(0.0, W, TOP - 1.0, c.line);
        let (cap, name, hour) = self.line(now);
        chevron(g, (P + 4.0, HEAD + LINE / 2.0), if self.panel == Panel::Times { -1.0 } else { 1.0 }, c.muted);
        let wide = if hour.is_empty() { 0.0 } else { g.width(Face::Strong, 22.0, &hour) + 12.0 };
        g.text(Face::Strong, 22.0, &hour, (P + 18.0, HEAD, P + 18.0 + wide, TOP - 1.0), c.brand, Align::Left);
        g.text(Face::Text, 12.0, &cap, (P + 18.0 + wide, HEAD + 7.0, W - P, HEAD + 25.0), c.muted, Align::Right);
        g.text(Face::Strong, 15.0, &name, (P + 18.0 + wide, HEAD + 25.0, W - P, HEAD + 49.0), c.ink, Align::Right);
    }

    /// The name of what is shown (a month, a year) with its arrows
    fn draw_bar(&self, g: &mut Canvas, c: &Pal, title: &str, under: &str) {
        if self.hover == Hit::Title {
            g.round(TITLE, 8.0, c.hover, None);
        }
        let end = TITLE.0 + 4.0;
        let wide = g.width(Face::Strong, 18.0, title).min(W - P - end - 14.0);
        if under.is_empty() {
            g.text(Face::Strong, 18.0, title, (end, TOP + 8.0, W - P, TOP + 40.0), c.brand, Align::Right);
            chevron(g, (W - P - wide - 12.0, TOP + 25.0), if self.panel == Panel::Year { -0.75 } else { 0.75 }, c.gold);
        } else {
            g.text(Face::Strong, 18.0, title, (end, TOP + 5.0, W - P, TOP + 27.0), c.brand, Align::Right);
            chevron(g, (W - P - wide - 12.0, TOP + 17.0), if self.panel == Panel::Year { -0.75 } else { 0.75 }, c.gold);
            g.text(Face::Text, 12.0, under, (end, TOP + 26.0, W - P, TOP + 43.0), c.muted, Align::Right);
        }
        for (h, r, way) in [(Hit::Prev, PREV_BTN, 1.0f32), (Hit::Next, NEXT_BTN, -1.0)] {
            if self.hover == h {
                g.round(r, 8.0, c.hover, None);
            }
            // the month before is to the right, the next to the left, as the days go
            let (x, y) = ((r.0 + r.2) / 2.0, (r.1 + r.3) / 2.0);
            g.stroke(&[(x - 2.5 * way, y - 5.0), (x + 2.5 * way, y), (x - 2.5 * way, y + 5.0)], 1.6, c.brand);
        }
    }

    fn draw_month(&self, g: &mut Canvas, c: &Pal) {
        let heb = self.show == Show::Hebrew;
        self.draw_bar(g, c, &self.month.title, if heb { "" } else { &self.month.greg });
        // Shabbat's column, a little apart from the days of work
        g.round((col(6), GRID - WEEK, col(6) + CW, GRID + 6.0 * CH), 8.0, c.shab, None);
        for (i, d) in ["א", "ב", "ג", "ד", "ה", "ו", "ש"].iter().enumerate() {
            g.text(Face::Strong, 12.5, d, (col(i), GRID - WEEK, col(i) + CW, GRID), if i == 6 { c.brand } else { c.muted }, Align::Mid);
        }
        for (i, d) in self.month.cells.iter().enumerate() {
            let r = cell(i);
            let tile = (r.0 + 3.0, r.1 + 2.0, r.2 - 3.0, r.3 - 2.0);
            let is_today = d.rd == self.today;
            if is_today {
                g.round(tile, 8.0, c.fill, None);
            } else if self.hover == Hit::Day(d.rd) {
                g.round(tile, 8.0, c.hover, None);
            } else if d.yt && d.inside {
                g.round(tile, 8.0, mix(c.gold, c.bg, 0.20), None);
            }
            if d.rd == self.sel && !is_today {
                g.round(tile, 8.0, c.gold, Some(1.6));
            }
            let holy = d.shabbat || d.yt;
            let faint = mix(c.muted, c.bg, 0.55);
            let (ink, small) = match (is_today, d.inside) {
                (true, _) => (0xffffff, 0xcfe2e8),
                (false, false) => (faint, faint),
                (false, true) => (if holy { c.brand } else { c.ink }, c.muted),
            };
            let gd = d.gd.to_string();
            let hd = d.hd.trim_end_matches('\'').to_string();
            // the day itself, in the middle; the other calendar's day small under it
            let (main, under) = match self.show {
                Show::Both => (hd, gd),
                Show::Hebrew => (hd, String::new()),
                Show::Civil => (gd, hd),
            };
            let top = if under.is_empty() { (tile.0, tile.1, tile.2, tile.3 - 2.0) } else { (tile.0, tile.1 + 2.0, tile.2, tile.1 + 23.0) };
            g.text(Face::Strong, 17.0, &main, top, ink, Align::Mid);
            if !under.is_empty() {
                g.text(Face::Text, 10.5, &under, (tile.0, tile.1 + 22.0, tile.2, tile.3 - 2.0), small, Align::Mid);
            }
            if d.mark {
                let dot = if is_today { c.head3 } else { mix(c.gold, c.bg, if d.inside { 1.0 } else { 0.5 }) };
                // beside the small day under the middle, where no letter reaches; under the day when it stands alone
                let (x, y) = if self.show == Show::Hebrew { ((tile.0 + tile.2) / 2.0, tile.3 - 5.0) } else { (tile.0 + 6.5, tile.3 - 7.5) };
                g.round((x - 2.0, y - 2.0, x + 2.0, y + 2.0), 2.0, dot, None);
            }
        }
    }

    fn draw_year(&self, g: &mut Canvas, c: &Pal) {
        let civil = self.show == Show::Civil;
        let (title, under) = if civil {
            (self.year.to_string(), format!("{} – {}", year_label(self.year + 3760, false), year_label(self.year + 3761, false)))
        } else {
            (year_label(self.year, true), format!("{} – {}", self.year - 3761, self.year - 3760))
        };
        self.draw_bar(g, c, &title, if self.show == Show::Hebrew { "" } else { &under });
        let all = flyout::year_months(self.year, civil);
        let now = flyout::month_of(self.today, civil, &Cfg::default());
        for (i, (m, name, other)) in all.iter().enumerate() {
            let r = month_box(i, all.len());
            let here = (now.y, now.m) == (self.year, *m);
            let shown = (self.month.y, self.month.m) == (self.year, *m);
            if here {
                g.round(r, 8.0, c.fill, None);
            } else {
                g.round(r, 8.0, if self.hover == Hit::Month(*m) { c.hover } else { c.shab }, None);
            }
            if shown && !here {
                g.round(r, 8.0, c.gold, Some(1.6));
            }
            let mid = (r.1 + r.3) / 2.0;
            let (ink, small) = if here { (0xffffff, 0xcfe2e8) } else { (c.brand, c.muted) };
            if self.show == Show::Hebrew {
                g.text(Face::Strong, 17.0, name, r, ink, Align::Mid);
            } else {
                g.text(Face::Strong, 17.0, name, (r.0, mid - 19.0, r.2, mid + 3.0), ink, Align::Mid);
                g.text(Face::Text, 10.5, other, (r.0 + 2.0, mid + 3.0, r.2 - 2.0, mid + 18.0), small, Align::Mid);
            }
        }
    }

    fn draw_times(&self, g: &mut Canvas, c: &Pal, now: i64) {
        let head = if self.cfg.place_name.is_empty() { "כל זמני היום".to_string() } else { format!("כל זמני היום · {}", self.cfg.place_name) };
        g.text(Face::Strong, 13.0, &head, (P, TOP + 10.0, W - P, TOP + 34.0), c.brand, Align::Right);
        let rows = self.rows();
        let fit = Self::rows_fit();
        let row = (LIST / rows.len().clamp(1, fit) as f32).clamp(ROW_LOW, ROW);
        let next = (self.sel == self.civil).then(|| self.day.times.iter().find(|t| t.t >= now)).flatten().map(|t| t.t);
        for (n, (name, t)) in rows.iter().skip(self.scroll).take(fit).enumerate() {
            let y = TOP + 40.0 + n as f32 * row;
            let r = (P, y, W - P, y + row);
            match t {
                None => g.text(Face::Strong, 14.0, name, r, c.gold, Align::Right),
                Some(t) => {
                    let on = next == Some(t.t);
                    let gone = self.sel == self.civil && t.t < now;
                    if on {
                        g.round((P - 8.0, y + 1.0, W - P + 8.0, y + row - 1.0), 7.0, c.hover, None);
                    }
                    let ink = if on || t.hi {
                        c.brand
                    } else if gone {
                        mix(c.muted, c.bg, 0.8)
                    } else {
                        c.ink
                    };
                    let face = if on || t.hi { Face::Strong } else { Face::Text };
                    g.text(face, 14.0, name, (P + 52.0, y, W - P, y + row), ink, Align::Right);
                    g.text(face, 14.0, &(self.hm)(t.t), (P, y, P + 50.0, y + row), ink, Align::Left);
                }
            }
        }
        // more than the place holds: a thin bar says where the list stands (the wheel moves it)
        if rows.len() > fit {
            let (y0, y1) = (TOP + 42.0, TOP + 40.0 + fit as f32 * row - 2.0);
            let (len, all) = ((y1 - y0) * fit as f32 / rows.len() as f32, rows.len() as f32);
            let y = y0 + (y1 - y0) * self.scroll as f32 / all;
            g.round((4.0, y, 7.0, y + len), 1.5, c.line, None);
        }
    }

    fn draw_foot(&self, g: &mut Canvas, c: &Pal) {
        g.fill((0.0, BOTTOM, W, H), c.soft);
        g.rule(0.0, W, BOTTOM, c.line);
        if self.hover == Hit::Full {
            g.round(FULL_BTN, 8.0, c.hover, None);
        }
        // the calendar's picture of the program, then the words
        let (x, y) = (W - P - 17.0, (FULL_BTN.1 + FULL_BTN.3) / 2.0 - 8.5);
        let at = |a: f32, b: f32| (x + a * 17.0 / 24.0, y + b * 17.0 / 24.0);
        g.round((at(3.0, 0.0).0, at(0.0, 5.0).1, at(21.0, 0.0).0, at(0.0, 21.0).1), 2.0, c.brand, Some(1.4));
        g.stroke(&[at(3.0, 10.0), at(21.0, 10.0)], 1.3, c.brand);
        g.stroke(&[at(8.0, 2.5), at(8.0, 7.0)], 1.3, c.brand);
        g.stroke(&[at(16.0, 2.5), at(16.0, 7.0)], 1.3, c.brand);
        g.text(Face::Strong, 13.5, "לוח השנה המלא", (FULL_BTN.0, FULL_BTN.1, x - 7.0, FULL_BTN.3), c.brand, Align::Right);
        if self.hover == Hit::Settings {
            g.round(SET_BTN, 8.0, c.hover, None);
        }
        let (x, y) = ((SET_BTN.0 + SET_BTN.2) / 2.0, (SET_BTN.1 + SET_BTN.3) / 2.0);
        let s = 18.0 / 24.0;
        let pts: Vec<(f32, f32)> = GEAR.iter().map(|p| (x + (p.0 - 12.0) * s, y + (p.1 - 12.0) * s)).collect();
        g.stroke(&pts, 1.3, c.muted);
        g.round((x - 2.6, y - 2.6, x + 2.6, y + 2.6), 2.6, c.muted, Some(1.3));
    }
}

/// A small arrow down (`s` 1) or up (-1), smaller with a smaller `s`
fn chevron(g: &mut Canvas, at: (f32, f32), s: f32, rgb: u32) {
    let a = s.abs();
    let d = 2.3 * s;
    g.stroke(&[(at.0 - 4.5 * a, at.1 - d), (at.0, at.1 + d), (at.0 + 4.5 * a, at.1 - d)], 1.5, rgb);
}

/// a colour, a part of it over another
fn mix(a: u32, b: u32, part: f32) -> u32 {
    let f = |sh: u32| ((((a >> sh) & 0xff) as f32 * part + ((b >> sh) & 0xff) as f32 * (1.0 - part)).round() as u32) << sh;
    f(16) | f(8) | f(0)
}

/// A picture to look at (OK_FLYVIEW_SHOTS)
#[cfg(test)]
pub(super) fn save_png(g: &Canvas, path: &std::path::Path) {
    let mut e = png::Encoder::new(std::fs::File::create(path).unwrap(), g.w as u32, g.h as u32);
    e.set_color(png::ColorType::Rgb);
    let rgb: Vec<u8> = g.px.iter().flat_map(|p| [(p >> 16) as u8, (p >> 8) as u8, *p as u8]).collect();
    e.write_header().unwrap().write_image_data(&rgb).unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hm(t: i64) -> String {
        let m = (t / 60_000 + 120).rem_euclid(1440);
        format!("{:02}:{:02}", m / 60, m % 60)
    }
    fn view(show: Show, dark: bool, rd: i64) -> View {
        let zm = ["alot72", "misheyakir115", "netz", "shma_mga", "shma_gra", "tfila_gra", "chatzot", "mincha_g", "plag", "shkia", "tzeit85", "rt72"].map(String::from).to_vec();
        View::new(Cfg { place: Some((31.778, 35.2354, 754.0)), place_name: "ירושלים".into(), want: luach::Want { zm, ..Default::default() }, ..Cfg::default() }, show, rd, rd, dark, hm)
    }
    /// 09:20 in Israel on that civil day
    fn at(rd: i64) -> i64 {
        (rd - 719163) * 86_400_000 + 440 * 60_000
    }

    #[test]
    fn a_click_goes_where_the_picture_says() {
        let fri = fixed_from_greg(2026, 12, 25);
        let mut v = view(Show::Both, false, fri);
        // today's square, then the day beside it to the left is tomorrow
        let i = v.month.cells.iter().position(|c| c.rd == fri).unwrap();
        let r = cell(i);
        assert_eq!(v.hit(r.0 + 5.0, r.1 + 5.0), Hit::Day(fri));
        assert_eq!(v.hit(r.0 - 5.0, r.1 + 5.0), Hit::Day(fri + 1));
        assert_eq!(v.act(Hit::Day(fri + 1)), Do::Draw);
        assert!(v.third().contains("פרשת ויחי") && v.third().contains("צאת השבת"));
        assert_eq!(v.hit(TODAY_BTN.0 + 3.0, TODAY_BTN.1 + 3.0), Hit::Today);
        v.act(Hit::Today);
        assert_eq!(v.hit(TODAY_BTN.0 + 3.0, TODAY_BTN.1 + 3.0), Hit::None);
        // the times take the month's place, and there no day is under the mouse
        v.act(Hit::Times);
        assert_eq!((v.panel, v.hit(r.0 + 5.0, r.1 + 5.0)), (Panel::Times, Hit::None));
        v.act(Hit::Times);
        // the year's months: one of them opens it
        v.act(Hit::Title);
        assert_eq!(v.panel, Panel::Year);
        v.step(1);
        let b = month_box(0, flyout::year_months(5788, false).len());
        let h = v.hit(b.0 + 4.0, b.1 + 4.0);
        assert_eq!(h, Hit::Month(TISHREI));
        v.act(h);
        assert_eq!((v.panel, v.month.title.as_str()), (Panel::Month, "תשרי תשפ\"ח"));
        v.key(Key::Home);
        assert_eq!(v.month.title, "טבת תשפ\"ז");
        assert_eq!(v.key(Key::Enter), Do::Full(fri));
        // no place: the line leads to the settings
        let mut v = View::new(Cfg::default(), Show::Both, fri, fri, false, hm);
        assert_eq!(v.act(Hit::Times), Do::Settings);
    }

    #[test]
    fn the_line_tells_the_next_time() {
        let fri = fixed_from_greg(2026, 12, 25);
        let v = view(Show::Both, false, fri);
        let (cap, name, hour) = v.line(at(fri));
        assert!(cap.starts_with("הזמן הקרוב · בעוד"), "{cap}");
        assert_eq!((name.as_str(), hour.len()), ("סוף זמן תפילה – גר\"א", 5));
        let mut v = v;
        v.choose(fri + 3);
        assert!(v.line(at(fri)).1.starts_with("הנץ "));
    }

    /// The picture is drawn in every state, light and dark, at every scale; with OK_FLYVIEW_SHOTS=<folder> each is
    /// also written there as a PNG file, to look at
    #[test]
    fn every_state_is_drawn() {
        let fri = fixed_from_greg(2026, 12, 25);
        let out = std::env::var_os("OK_FLYVIEW_SHOTS").map(std::path::PathBuf::from);
        let mut n = 0;
        for dark in [false, true] {
            for (name, show, k) in [("both", Show::Both, 1.0), ("both", Show::Both, 2.0), ("hebrew", Show::Hebrew, 1.25), ("civil", Show::Civil, 1.5)] {
                for state in ["today", "times", "year", "festival", "hover"] {
                    let mut v = view(show, dark, fri);
                    match state {
                        "times" => v.panel = Panel::Times,
                        "year" => v.panel = Panel::Year,
                        "festival" => v.choose(fixed_from_hebrew(5787, NISAN, 14)),
                        "hover" => v.hover = Hit::Times,
                        _ => {}
                    }
                    let g = v.draw(k, at(fri));
                    assert_eq!(g.px.len(), g.w * g.h);
                    assert_eq!((g.w, g.h), ((W * k).round() as usize, (H * k).round() as usize));
                    n += 1;
                    if let Some(dir) = &out {
                        save_png(&g, &dir.join(format!("{}-{name}-{state}-{k}.png", if dark { "dark" } else { "light" })));
                    }
                }
            }
        }
        assert_eq!(n, 40);
    }
}
