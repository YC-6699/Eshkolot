// The small calendar that comes up from the taskbar's date (the owner's request, Dec 24 2026: "something that pops
// out of the button", as the clock's own calendar does; drawn by Windows itself, his choice — no web view, so it is
// there at once, also while the program is closed). A click on the date's icon or text opens it above the taskbar;
// a click anywhere else, Esc, or a second click on the date closes it.
//
// Its form is the one of Windows 11's own calendar (the owner's choice, Dec 25 2026, after the Tarichon's: one
// narrow column): at the head the chosen day — its Hebrew date, the civil one and the portion, and what falls on it
// in a chip — with a button that folds the month away and, when another day is chosen, one back to today; under it
// the times of the day the user chose in the calendar's settings, the next one of today marked; then the month as
// six weeks, its arrows up (the month before) and down (the month after), today a full circle, the chosen day a
// ring, Shabbat and festivals in the brand's colour, a small dot for Rosh Chodesh, a fast, chol hamoed …; at the
// foot the choice of the calendar shown — Hebrew with the civil days under them, Hebrew alone, or the civil months
// with the Hebrew days under them —, the full calendar of the program at the chosen day, and its settings.
// The wheel, PageUp / PageDown go a month back or on; the arrow keys move the chosen day (right to left, as the grid
// is), Home goes back to today, Enter or a double click on a day opens the full calendar there.
//
// Everything it says comes from okcore::hcal::flyout. The shapes are drawn into the picture's pixels with smoothed
// edges, the letters by Windows (ClearType) over them; light or dark as the taskbar is. The choice of the calendar
// and the fold are kept in `<data>/calendar/flyout.json`. Everything runs on the helper's main thread, whose message
// loop (Tauri's) serves this window too.
#![cfg(windows)]

use okcore::hcal::flyout;
use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use std::ptr::null_mut;
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

/// What the window needs to open: the settings, today's Hebrew day (after sunset the next one), the civil today, and
/// the file that keeps its own choices
pub struct Open {
    pub cfg: flyout::Cfg,
    pub today: i64,
    pub civil: i64,
    pub keep: PathBuf,
}

/// What the helper does for the window: open the program's calendar at a day, or its settings
pub enum Ask {
    Full(i64),
    Settings,
}

static ON_ASK: OnceLock<Box<dyn Fn(Ask) + Send + Sync>> = OnceLock::new();

/// The helper says once how the program is asked ("לוח השנה המלא", the settings)
pub fn on_ask(f: impl Fn(Ask) + Send + Sync + 'static) {
    let _ = ON_ASK.set(Box::new(f));
}

/// the mouse left the window (TrackMouseEvent's message; windows-sys keeps it with the controls)
const WM_MOUSELEAVE_: u32 = 0x02A3;

/// The calendar shown: Hebrew months with the civil days under the Hebrew ones, Hebrew alone, or civil months
#[derive(Clone, Copy, PartialEq, Debug)]
enum Mode {
    Both,
    Hebrew,
    Civil,
}

const MODES: [(Mode, &str, &str, i32); 3] = [(Mode::Both, "both", "עברי ולועזי", 92), (Mode::Hebrew, "hebrew", "עברי", 52), (Mode::Civil, "civil", "לועזי", 56)];

#[derive(Clone, Copy, PartialEq, Debug)]
enum Hit {
    None,
    /// back to today (the head's button)
    Today,
    /// the month folded away or shown again
    Fold,
    Prev,
    Next,
    Day(i64),
    Mode(Mode),
    Full,
    Settings,
}

/// Which edge of its screen the taskbar is on: the window stands against it
#[derive(Clone, Copy, PartialEq)]
enum Edge {
    Bottom,
    Top,
    Left,
    Right,
}

struct St {
    hwnd: HWND,
    cfg: flyout::Cfg,
    keep: PathBuf,
    today: i64,
    civil: i64,
    mode: Mode,
    /// the month folded away: the head, the times and the foot alone
    fold: bool,
    month: flyout::Month,
    sel: i64,
    day: flyout::Day,
    /// what the parts need at most over the month shown (logical pixels), so the window keeps its size while days
    /// are chosen: a chip at the head, the rows of times
    chip: bool,
    rows: i32,
    hover: Hit,
    tracking: bool,
    dpi: u32,
    dark: bool,
    /// Windows 11 rounds the window and draws its border; on Windows 10 the border is ours
    rounded: bool,
    anchor: POINT,
    edge: Edge,
    /// it is shown and was given the front: only from then does losing the focus close it
    live: bool,
}

thread_local! {
    static ST: RefCell<Option<St>> = const { RefCell::new(None) };
    /// when the window last closed: a click on the date that closed it (the window lost the focus to the taskbar)
    /// must not open it again at once
    static CLOSED: Cell<Option<Instant>> = const { Cell::new(None) };
}

/* ---------------- sizes, in logical pixels (96 dpi) ---------------- */

const W: i32 = 340;
const P: i32 = 16;
const BTN: i32 = 32;
/// the head: the day's two lines, and its chip when a day of the month has one
const HEAD_LINES: i32 = 12 + 22 + 18;
const CHIP_H: i32 = 24;
/// the times: a heading and a row each
const T_TOP: i32 = 8;
const T_HEAD: i32 = 24;
const ROW: i32 = 30;
/// the month: its names and arrows, the days of the week, six weeks
const M_TOP: i32 = 10;
const M_HEAD: i32 = 44;
const WD_H: i32 = 30;
const CW: i32 = 44;
const CH: i32 = 46;
const FOOT: i32 = 52;

fn head_h(st: &St) -> i32 {
    HEAD_LINES + if st.chip { CHIP_H + 8 } else { 0 } + 12
}
fn times_y(st: &St) -> i32 {
    head_h(st)
}
fn times_h(st: &St) -> i32 {
    T_TOP + T_HEAD + st.rows.max(1) * ROW + 10
}
fn month_y(st: &St) -> i32 {
    times_y(st) + times_h(st)
}
fn grid_y(st: &St) -> i32 {
    month_y(st) + M_TOP + M_HEAD + WD_H
}
fn foot_y(st: &St) -> i32 {
    if st.fold {
        month_y(st)
    } else {
        grid_y(st) + 6 * CH + 10
    }
}
fn height(st: &St) -> i32 {
    foot_y(st) + FOOT
}

type R = (i32, i32, i32, i32);

/// the head's buttons, at its left end: folding, and back to today
fn fold_btn() -> R {
    (P - 4, 12, P - 4 + BTN, 12 + BTN)
}
fn today_btn() -> R {
    (P - 4 + BTN + 4, 12, P + 2 * BTN, 12 + BTN)
}
fn cell_rect(st: &St, i: usize) -> R {
    let col = (i % 7) as i32;
    let row = (i / 7) as i32;
    let x = W - P - (col + 1) * CW;
    let y = grid_y(st) + row * CH;
    (x, y, x + CW, y + CH)
}
fn prev_rect(st: &St) -> R {
    let y = month_y(st) + M_TOP + 6;
    (P + BTN + 2, y, P + 2 * BTN + 2, y + BTN)
}
fn next_rect(st: &St) -> R {
    let y = month_y(st) + M_TOP + 6;
    (P - 4, y, P - 4 + BTN, y + BTN)
}
/// the choice of the calendar, at the foot's right (where a line begins)
fn mode_rects(st: &St) -> Vec<(Mode, R)> {
    let y = foot_y(st) + (FOOT - BTN) / 2;
    let mut x = W - P;
    MODES
        .iter()
        .map(|&(m, _, _, w)| {
            let r = (x - w, y + 3, x, y + BTN - 3);
            x -= w;
            (m, r)
        })
        .collect()
}
fn modes_box(st: &St) -> R {
    let all = mode_rects(st);
    (all.last().map(|x| x.1 .0).unwrap_or(0) - 3, all[0].1 .1 - 3, W - P + 3, all[0].1 .3 + 3)
}
fn settings_btn(st: &St) -> R {
    let y = foot_y(st) + (FOOT - BTN) / 2;
    (P - 4, y, P - 4 + BTN, y + BTN)
}
fn full_btn(st: &St) -> R {
    let y = foot_y(st) + (FOOT - BTN) / 2;
    (P + BTN, y, P + 2 * BTN + 4, y + BTN)
}

/// What is under a point (logical pixels)
fn hit(st: &St, x: i32, y: i32) -> Hit {
    let inr = |r: R| x >= r.0 && x < r.2 && y >= r.1 && y < r.3;
    if inr(fold_btn()) {
        return Hit::Fold;
    }
    if st.sel != st.today && inr(today_btn()) {
        return Hit::Today;
    }
    if !st.fold {
        if inr(prev_rect(st)) {
            return Hit::Prev;
        }
        if inr(next_rect(st)) {
            return Hit::Next;
        }
        for (i, c) in st.month.cells.iter().enumerate() {
            if inr(cell_rect(st, i)) {
                return Hit::Day(c.rd);
            }
        }
    }
    for (m, r) in mode_rects(st) {
        if inr(r) {
            return Hit::Mode(m);
        }
    }
    if inr(settings_btn(st)) {
        return Hit::Settings;
    }
    if inr(full_btn(st)) {
        return Hit::Full;
    }
    Hit::None
}

/* ---------------- colours ---------------- */

struct Pal {
    /// the surface, and the head's and foot's a little deeper (as Windows 11's own)
    bg: u32,
    foot: u32,
    text: u32,
    faint: u32,
    sep: u32,
    hover: u32,
    /// a light wash of the brand: the next time, the chip
    soft: u32,
    brand: u32,
    fill: u32,
    gold: u32,
    border: u32,
}

fn pal(dark: bool) -> Pal {
    if dark {
        Pal { bg: 0x2c2c2c, foot: 0x242424, text: 0xf2f2f2, faint: 0x9a9a9a, sep: 0x3b3b3b, hover: 0x3a3a3a, soft: 0x263d45, brand: 0x6cc0d8, fill: 0x13708c, gold: 0xd6aa72, border: 0x454545 }
    } else {
        Pal { bg: 0xf9f9f9, foot: 0xf0f0f0, text: 0x1b1b1b, faint: 0x6e6e6e, sep: 0xe3e3e3, hover: 0xeaeaea, soft: 0xe3eef1, brand: 0x005873, fill: 0x005873, gold: 0xb2834b, border: 0xcfcfcf }
    }
}

/// 0xRRGGBB → GDI's COLORREF (0x00BBGGRR)
fn cref(rgb: u32) -> u32 {
    ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff)
}

/* ---------------- what it keeps ---------------- */

fn keep_read(path: &PathBuf) -> (Mode, bool) {
    let v: serde_json::Value = std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let mode = v.get("mode").and_then(|x| x.as_str()).and_then(|m| MODES.iter().find(|x| x.1 == m)).map(|x| x.0).unwrap_or(Mode::Both);
    (mode, v.get("fold").and_then(|x| x.as_bool()).unwrap_or(false))
}

fn keep_write(st: &St) {
    let name = MODES.iter().find(|x| x.0 == st.mode).map(|x| x.1).unwrap_or("both");
    let v = serde_json::json!({ "mode": name, "fold": st.fold });
    let _ = std::fs::write(&st.keep, v.to_string());
}

/* ---------------- opening and closing ---------------- */

/// A click on the date: open the window above the taskbar where the mouse is, or close it when it is open
pub fn toggle(o: Open) {
    if ST.with(|s| s.borrow().is_some()) {
        close();
        return;
    }
    // the same click that took the focus from it (and closed it) reaches the date a moment later
    if CLOSED.with(|c| c.get()).is_some_and(|t| t.elapsed() < Duration::from_millis(400)) {
        return;
    }
    let mut anchor = POINT { x: 0, y: 0 };
    unsafe {
        GetCursorPos(&mut anchor);
    }
    let Some(hwnd) = create(anchor) else { return };
    let (mode, fold) = keep_read(&o.keep);
    let month = flyout::month_of(o.today, mode == Mode::Civil, &o.cfg);
    let day = flyout::day(o.today, &o.cfg);
    let dpi = unsafe { GetDpiForWindow(hwnd) }.max(96);
    let pref: u32 = DWMWCP_ROUND as u32;
    let rounded = unsafe { DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE as u32, &pref as *const u32 as *const _, 4) } == 0;
    let dark = crate::taskbar_text::dark_taskbar();
    let mut st =
        St { hwnd, today: o.today, civil: o.civil, mode, fold, month, sel: o.today, day, chip: false, rows: 0, hover: Hit::None, tracking: false, dpi, dark, rounded, anchor, edge: Edge::Bottom, cfg: o.cfg, keep: o.keep, live: false };
    measure(&mut st);
    ST.with(|s| *s.borrow_mut() = Some(st));
    place();
    unsafe {
        ShowWindow(hwnd, SW_SHOW);
        if SetForegroundWindow(hwnd) == 0 {
            // Windows gives the front only to the program the last input went to; a key of Alt pressed and let go by
            // this program counts as such input, so the second ask is granted
            keybd_event(VK_MENU as u8, 0, KEYEVENTF_EXTENDEDKEY, 0);
            keybd_event(VK_MENU as u8, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP, 0);
            SetForegroundWindow(hwnd);
        }
        SetFocus(hwnd);
        // still not in front: no focus will be lost to close it, so a click outside it is watched for instead
        if GetForegroundWindow() != hwnd {
            SetTimer(hwnd, WATCH, 120, None);
        }
    }
    with_st(|st| st.live = true);
}

/// the timer that watches for a click outside the window while it did not get the front
const WATCH: usize = 1;

/// a button of the mouse is down outside the window
fn clicked_outside(hwnd: HWND) -> bool {
    unsafe {
        let down = |k: u16| GetAsyncKeyState(k as i32) as u16 & 0x8000 != 0;
        if !(down(VK_LBUTTON) || down(VK_RBUTTON) || down(VK_MBUTTON)) {
            return false;
        }
        let mut p = POINT { x: 0, y: 0 };
        let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        GetCursorPos(&mut p);
        GetWindowRect(hwnd, &mut r);
        p.x < r.left || p.x >= r.right || p.y < r.top || p.y >= r.bottom
    }
}

fn close() {
    let st = ST.with(|s| s.borrow_mut().take());
    if let Some(st) = st {
        CLOSED.with(|c| c.set(Some(Instant::now())));
        unsafe {
            DestroyWindow(st.hwnd);
        }
    }
}

/// What the parts need at most over the month shown, so the window keeps its size while days are chosen in it
fn measure(st: &mut St) {
    let days: Vec<flyout::Day> = st.month.cells.iter().filter(|c| c.inside && c.rd != st.sel).map(|c| flyout::day(c.rd, &st.cfg)).collect();
    let all = days.iter().chain(std::iter::once(&st.day));
    let (mut chip, mut rows) = (false, 1);
    for d in all {
        chip |= !d.items.is_empty();
        rows = rows.max(d.times.len() as i32);
    }
    st.chip = chip;
    st.rows = if st.cfg.place.is_some() { rows } else { 1 };
}

fn create(at: POINT) -> Option<HWND> {
    unsafe {
        let inst = GetModuleHandleW(null_mut());
        let class = w("EshkolotHebrewCalendarFlyout");
        let wc = WNDCLASSW {
            style: CS_DROPSHADOW | CS_DBLCLKS,
            lpfnWndProc: Some(proc_),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: inst,
            hIcon: null_mut(),
            hCursor: LoadCursorW(null_mut(), IDC_ARROW),
            hbrBackground: null_mut(),
            lpszMenuName: null_mut(),
            lpszClassName: class.as_ptr(),
        };
        RegisterClassW(&wc); // a second registration fails harmlessly
        let title = w("לוח השנה");
        // made where the mouse is, so its scale is that screen's; placed and sized right after
        let h = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_TOPMOST, class.as_ptr(), title.as_ptr(), WS_POPUP, at.x, at.y, 1, 1, null_mut(), null_mut(), inst, null_mut());
        (!h.is_null()).then_some(h)
    }
}

/// Size and place: against the taskbar's edge, beside the mouse, inside the screen's free area
fn place() {
    ST.with(|s| {
        let mut b = s.borrow_mut();
        let Some(st) = b.as_mut() else { return };
        let k = |v: i32| v * st.dpi as i32 / 96;
        let (wd, ht) = (k(W), k(height(st)));
        unsafe {
            let mon = MonitorFromPoint(st.anchor, MONITOR_DEFAULTTONEAREST);
            let mut mi: MONITORINFO = std::mem::zeroed();
            mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            GetMonitorInfoW(mon, &mut mi);
            let (wa, mo) = (mi.rcWork, mi.rcMonitor);
            st.edge = if wa.bottom < mo.bottom {
                Edge::Bottom
            } else if wa.top > mo.top {
                Edge::Top
            } else if wa.left > mo.left {
                Edge::Left
            } else if wa.right < mo.right {
                Edge::Right
            } else {
                // a taskbar that hides itself: the mouse says which edge
                let dy = (st.anchor.y - mo.top).min(mo.bottom - st.anchor.y);
                let dx = (st.anchor.x - mo.left).min(mo.right - st.anchor.x);
                if dy <= dx {
                    if st.anchor.y - mo.top < mo.bottom - st.anchor.y {
                        Edge::Top
                    } else {
                        Edge::Bottom
                    }
                } else if st.anchor.x - mo.left < mo.right - st.anchor.x {
                    Edge::Left
                } else {
                    Edge::Right
                }
            };
            let gap = k(12);
            let cx = |x: i32| (x - wd / 2).clamp(wa.left + gap, (wa.right - wd - gap).max(wa.left + gap));
            let cy = |y: i32| (y - ht / 2).clamp(wa.top + gap, (wa.bottom - ht - gap).max(wa.top + gap));
            let (x, y) = match st.edge {
                Edge::Bottom => (cx(st.anchor.x), (wa.bottom - ht - gap).max(wa.top)),
                Edge::Top => (cx(st.anchor.x), wa.top + gap),
                Edge::Left => (wa.left + gap, cy(st.anchor.y)),
                Edge::Right => ((wa.right - wd - gap).max(wa.left), cy(st.anchor.y)),
            };
            SetWindowPos(st.hwnd, HWND_TOPMOST, x, y, wd, ht, SWP_NOACTIVATE);
        }
    });
}

/* ---------------- what the user does ---------------- */

fn with_st<R>(f: impl FnOnce(&mut St) -> R) -> Option<R> {
    ST.with(|s| s.borrow_mut().as_mut().map(f))
}

fn redraw() {
    if let Some(h) = with_st(|st| st.hwnd) {
        unsafe {
            InvalidateRect(h, null_mut(), 0);
        }
    }
}

/// The window's parts changed: measured again, sized and placed again when its height changed, drawn again
fn refresh() {
    let resized = with_st(|st| {
        let before = height(st);
        measure(st);
        before != height(st)
    });
    if resized == Some(true) {
        place();
    }
    redraw();
}

fn step_month(by: i64) {
    with_st(|st| {
        if !st.fold {
            st.month = flyout::step_month(&st.month, by, &st.cfg);
        }
    });
    refresh();
}

/// Choose a day; its month is shown when it is not the one shown
fn choose(rd: i64) {
    with_st(|st| {
        st.sel = rd;
        st.day = flyout::day(rd, &st.cfg);
        if !st.month.cells.iter().any(|c| c.inside && c.rd == rd) {
            st.month = flyout::month_of(rd, st.mode == Mode::Civil, &st.cfg);
        }
    });
    refresh();
}

fn set_mode(m: Mode) {
    with_st(|st| {
        if st.mode != m {
            st.mode = m;
            st.month = flyout::month_of(st.sel, m == Mode::Civil, &st.cfg);
            keep_write(st);
        }
    });
    refresh();
}

fn ask(a: Ask) {
    close();
    if let Some(f) = ON_ASK.get() {
        f(a);
    }
}

fn act(h: Hit) {
    match h {
        Hit::Today => {
            if let Some(t) = with_st(|st| st.today) {
                choose(t);
            }
        }
        Hit::Fold => {
            with_st(|st| {
                st.fold = !st.fold;
                keep_write(st);
            });
            refresh();
        }
        Hit::Prev => step_month(-1),
        Hit::Next => step_month(1),
        Hit::Day(rd) => choose(rd),
        Hit::Mode(m) => set_mode(m),
        Hit::Full => {
            if let Some(rd) = with_st(|st| st.sel) {
                ask(Ask::Full(rd));
            }
        }
        Hit::Settings => ask(Ask::Settings),
        Hit::None => {}
    }
}

/// A point of the window's client area in logical pixels
fn logical(lp: LPARAM) -> Option<(i32, i32)> {
    let x = (lp & 0xffff) as u16 as i16 as i32;
    let y = ((lp >> 16) & 0xffff) as u16 as i16 as i32;
    with_st(|st| (x * 96 / st.dpi as i32, y * 96 / st.dpi as i32))
}

unsafe extern "system" fn proc_(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_PAINT => {
            paint(hwnd);
            0
        }
        WM_ERASEBKGND => 1,
        WM_ACTIVATE => {
            if (wp & 0xffff) as u32 == WA_INACTIVE && with_st(|st| st.live).unwrap_or(false) {
                close();
            }
            0
        }
        WM_TIMER if wp == WATCH => {
            if GetForegroundWindow() == hwnd {
                // it got the front after all (a click on it): from now losing the focus closes it
                KillTimer(hwnd, WATCH);
            } else if clicked_outside(hwnd) {
                close();
            }
            0
        }
        WM_MOUSEMOVE => {
            if let Some((x, y)) = logical(lp) {
                let changed = with_st(|st| {
                    if !st.tracking {
                        let mut t = TRACKMOUSEEVENT { cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: hwnd, dwHoverTime: 0 };
                        TrackMouseEvent(&mut t);
                        st.tracking = true;
                    }
                    let h = hit(st, x, y);
                    let c = h != st.hover;
                    st.hover = h;
                    c
                });
                if changed == Some(true) {
                    redraw();
                }
            }
            0
        }
        WM_MOUSELEAVE_ => {
            with_st(|st| {
                st.tracking = false;
                st.hover = Hit::None;
            });
            redraw();
            0
        }
        WM_LBUTTONUP => {
            if let Some((x, y)) = logical(lp) {
                if let Some(h) = with_st(|st| hit(st, x, y)) {
                    act(h);
                }
            }
            0
        }
        WM_LBUTTONDBLCLK => {
            if let Some((x, y)) = logical(lp) {
                if let Some(Hit::Day(rd)) = with_st(|st| hit(st, x, y)) {
                    ask(Ask::Full(rd));
                }
            }
            0
        }
        WM_MOUSEWHEEL => {
            let delta = ((wp >> 16) & 0xffff) as u16 as i16;
            step_month(if delta > 0 { -1 } else { 1 });
            0
        }
        WM_KEYDOWN => {
            let sel = with_st(|st| (st.sel, st.today));
            if let Some((sel, today)) = sel {
                match wp as u16 {
                    VK_ESCAPE => close(),
                    VK_PRIOR => step_month(-1),
                    VK_NEXT => step_month(1),
                    VK_HOME => choose(today),
                    // the grid is right to left: the left arrow is the next day
                    VK_LEFT => choose(sel + 1),
                    VK_RIGHT => choose(sel - 1),
                    VK_UP => choose(sel - 7),
                    VK_DOWN => choose(sel + 7),
                    VK_RETURN => ask(Ask::Full(sel)),
                    _ => {}
                }
            }
            0
        }
        _ => DefWindowProcW(hwnd, msg, wp, lp),
    }
}

/* ---------------- drawing ---------------- */

/// The picture's pixels (0x00RRGGBB, top to bottom), and smoothed shapes drawn into them
struct Px<'a> {
    p: &'a mut [u32],
    w: i32,
    h: i32,
}

impl Px<'_> {
    fn blend(&mut self, x: i32, y: i32, rgb: u32, a: f32) {
        if x < 0 || y < 0 || x >= self.w || y >= self.h || a <= 0.0 {
            return;
        }
        let i = (y * self.w + x) as usize;
        let d = self.p[i];
        let mix = |s: u32, d: u32| ((s as f32) * a + (d as f32) * (1.0 - a)).round() as u32;
        let r = mix((rgb >> 16) & 0xff, (d >> 16) & 0xff);
        let g = mix((rgb >> 8) & 0xff, (d >> 8) & 0xff);
        let b = mix(rgb & 0xff, d & 0xff);
        self.p[i] = (r << 16) | (g << 8) | b;
    }
    /// A rectangle with round corners (radius r), filled; `ring` = only its edge, that thick
    #[allow(clippy::too_many_arguments)] // a rectangle's four sides, its corners, its colour and how it is drawn
    fn round(&mut self, x0: f32, y0: f32, x1: f32, y1: f32, r: f32, rgb: u32, ring: Option<f32>) {
        let (cx, cy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
        let (hx, hy) = ((x1 - x0) / 2.0, (y1 - y0) / 2.0);
        let r = r.min(hx).min(hy);
        // the signed distance from the shape's edge (negative inside)
        let sd = |px: f32, py: f32| {
            let qx = (px - cx).abs() - (hx - r);
            let qy = (py - cy).abs() - (hy - r);
            let out = (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt();
            out + qx.max(qy).min(0.0) - r
        };
        for y in (y0.floor() as i32 - 1)..=(y1.ceil() as i32) {
            for x in (x0.floor() as i32 - 1)..=(x1.ceil() as i32) {
                let d = sd(x as f32 + 0.5, y as f32 + 0.5);
                let a = match ring {
                    None => (0.5 - d).clamp(0.0, 1.0),
                    Some(t) => (0.5 - d).clamp(0.0, 1.0) - (0.5 - (d + t)).clamp(0.0, 1.0),
                };
                self.blend(x, y, rgb, a);
            }
        }
    }
    fn rect(&mut self, x0: i32, y0: i32, x1: i32, y1: i32, rgb: u32) {
        for y in y0.max(0)..y1.min(self.h) {
            for x in x0.max(0)..x1.min(self.w) {
                self.p[(y * self.w + x) as usize] = rgb;
            }
        }
    }
}

/// A font of the system's (Segoe UI, which has Hebrew) at a size in points, at the window's scale
fn font(dpi: u32, pt10: i32, weight: i32, face: &str) -> HFONT {
    let h = -((pt10 * dpi as i32 + 360) / 720);
    let face = w(face);
    unsafe { CreateFontW(h, 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET as u32, OUT_TT_PRECIS as u32, CLIP_DEFAULT_PRECIS as u32, CLEARTYPE_QUALITY as u32, (DEFAULT_PITCH | FF_SWISS) as u32, face.as_ptr()) }
}

struct Fonts {
    head: HFONT,
    body: HFONT,
    strong: HFONT,
    cap: HFONT,
    cap_b: HFONT,
    day: HFONT,
    day_b: HFONT,
    tiny: HFONT,
    icons: HFONT,
}

impl Fonts {
    fn new(dpi: u32) -> Fonts {
        let (n, sb) = (FW_NORMAL as i32, FW_SEMIBOLD as i32);
        // Windows 11's own icons when they are there, else Windows 10's (the same code points)
        let icons = if has_face("Segoe Fluent Icons") { "Segoe Fluent Icons" } else { "Segoe MDL2 Assets" };
        Fonts {
            head: font(dpi, 110, sb, "Segoe UI"),
            body: font(dpi, 105, n, "Segoe UI"),
            strong: font(dpi, 105, sb, "Segoe UI"),
            cap: font(dpi, 90, n, "Segoe UI"),
            cap_b: font(dpi, 90, sb, "Segoe UI"),
            day: font(dpi, 110, n, "Segoe UI"),
            day_b: font(dpi, 110, sb, "Segoe UI"),
            tiny: font(dpi, 75, n, "Segoe UI"),
            icons: font(dpi, 100, n, icons),
        }
    }
    fn free(&self) {
        for f in [self.head, self.body, self.strong, self.cap, self.cap_b, self.day, self.day_b, self.tiny, self.icons] {
            unsafe {
                DeleteObject(f as HGDIOBJ);
            }
        }
    }
}

/// A font of that name is installed
fn has_face(name: &str) -> bool {
    unsafe extern "system" fn found(_: *const LOGFONTW, _: *const TEXTMETRICW, _: u32, l: LPARAM) -> i32 {
        *(l as *mut bool) = true;
        0
    }
    let mut lf: LOGFONTW = unsafe { std::mem::zeroed() };
    for (i, c) in name.encode_utf16().take(31).enumerate() {
        lf.lfFaceName[i] = c;
    }
    lf.lfCharSet = DEFAULT_CHARSET;
    let mut yes = false;
    unsafe {
        let dc = GetDC(null_mut());
        EnumFontFamiliesExW(dc, &lf, Some(found), &mut yes as *mut bool as LPARAM, 0);
        ReleaseDC(null_mut(), dc);
    }
    yes
}

const FMT: u32 = DT_SINGLELINE | DT_NOPREFIX | DT_RTLREADING | DT_VCENTER | DT_END_ELLIPSIS;

/// Write a line in a box (logical pixels), right-aligned unless `align` says otherwise
#[allow(clippy::too_many_arguments)]
fn text(dc: HDC, k: &dyn Fn(i32) -> i32, f: HFONT, s: &str, r: R, rgb: u32, align: u32) {
    let t: Vec<u16> = s.encode_utf16().collect();
    let mut rc = RECT { left: k(r.0), top: k(r.1), right: k(r.2), bottom: k(r.3) };
    unsafe {
        SelectObject(dc, f as HGDIOBJ);
        SetTextColor(dc, cref(rgb));
        DrawTextW(dc, t.as_ptr(), t.len() as i32, &mut rc, FMT | align);
    }
}

/// How wide a line is in that font, in logical pixels
fn width(dc: HDC, f: HFONT, s: &str, dpi: u32) -> i32 {
    let t: Vec<u16> = s.encode_utf16().collect();
    let mut sz = SIZE { cx: 0, cy: 0 };
    unsafe {
        SelectObject(dc, f as HGDIOBJ);
        GetTextExtentPoint32W(dc, t.as_ptr(), t.len() as i32, &mut sz);
    }
    sz.cx * 96 / dpi as i32
}

fn hm(t: i64) -> String {
    use chrono::TimeZone;
    chrono::Local.timestamp_millis_opt(t).single().map(|d| d.format("%H:%M").to_string()).unwrap_or_default()
}

fn paint(hwnd: HWND) {
    unsafe {
        let mut ps: PAINTSTRUCT = std::mem::zeroed();
        let hdc = BeginPaint(hwnd, &mut ps);
        let mut cr = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        GetClientRect(hwnd, &mut cr);
        let (wd, ht) = (cr.right - cr.left, cr.bottom - cr.top);
        if wd > 0 && ht > 0 {
            let dc = CreateCompatibleDC(hdc);
            let mut bi: BITMAPINFO = std::mem::zeroed();
            bi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
            bi.bmiHeader.biWidth = wd;
            bi.bmiHeader.biHeight = -ht; // top-down
            bi.bmiHeader.biPlanes = 1;
            bi.bmiHeader.biBitCount = 32;
            bi.bmiHeader.biCompression = BI_RGB;
            let mut bits: *mut core::ffi::c_void = null_mut();
            let bmp = CreateDIBSection(dc, &bi, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
            if !bmp.is_null() && !bits.is_null() {
                let oldb = SelectObject(dc, bmp as HGDIOBJ);
                let px = std::slice::from_raw_parts_mut(bits as *mut u32, (wd * ht) as usize);
                ST.with(|s| {
                    if let Some(st) = s.borrow().as_ref() {
                        draw(st, dc, Px { p: px, w: wd, h: ht });
                    }
                });
                BitBlt(hdc, 0, 0, wd, ht, dc, 0, 0, SRCCOPY);
                SelectObject(dc, oldb);
                DeleteObject(bmp as HGDIOBJ);
            }
            DeleteDC(dc);
        }
        EndPaint(hwnd, &ps);
    }
}

fn draw(st: &St, dc: HDC, mut px: Px) {
    let c = pal(st.dark);
    let dpi = st.dpi as i32;
    let k = move |v: i32| v * dpi / 96;
    let kf = |v: i32| v as f32 * dpi as f32 / 96.0;
    let f = Fonts::new(st.dpi);
    let line = 1.max(k(1));
    // the shapes first, into the pixels
    px.rect(0, 0, px.w, px.h, c.bg);
    px.rect(0, 0, px.w, k(head_h(st)), c.foot);
    px.rect(0, k(head_h(st)), px.w, k(head_h(st)) + line, c.sep);
    if !st.fold {
        px.rect(0, k(month_y(st)), px.w, k(month_y(st)) + line, c.sep);
    }
    px.rect(0, k(foot_y(st)), px.w, px.h, c.foot);
    px.rect(0, k(foot_y(st)), px.w, k(foot_y(st)) + line, c.sep);
    if !st.rounded {
        let (w_, h_) = (px.w, px.h);
        px.rect(0, 0, w_, 1, c.border);
        px.rect(0, h_ - 1, w_, h_, c.border);
        px.rect(0, 0, 1, h_, c.border);
        px.rect(w_ - 1, 0, w_, h_, c.border);
    }
    let shape = |px: &mut Px, r: R, rad: i32, rgb: u32, ring: Option<i32>| px.round(kf(r.0), kf(r.1), kf(r.2), kf(r.3), kf(rad), rgb, ring.map(kf));
    // a button of the head: a small square button as Windows 11 draws one
    let button = |px: &mut Px, r: R, hov: bool| {
        shape(px, r, 4, if hov { c.hover } else { c.bg }, None);
        shape(px, r, 4, c.border, Some(1));
    };
    button(&mut px, fold_btn(), st.hover == Hit::Fold);
    if st.sel != st.today {
        button(&mut px, today_btn(), st.hover == Hit::Today);
    }
    // the chip of the chosen day's festivals and notes
    let chip_txt = st.day.items.join(" · ");
    let chip = (!chip_txt.is_empty()).then(|| {
        let wmax = W - 2 * P - 2 * BTN - 8;
        let wd = (width(dc, f.cap_b, &chip_txt, st.dpi) + 22).min(wmax);
        (W - P - wd, HEAD_LINES + 4, W - P, HEAD_LINES + 4 + CHIP_H)
    });
    if let Some(r) = chip {
        shape(&mut px, r, CHIP_H / 2, c.soft, None);
    }
    // the next time of today: a wash and a bar at its start
    let now = chrono::Utc::now().timestamp_millis();
    let next = (st.sel == st.today || st.sel == st.civil).then(|| st.day.times.iter().position(|t| t.t >= now)).flatten();
    let row_y = |i: i32| times_y(st) + T_TOP + T_HEAD + i * ROW;
    if let Some(i) = next {
        let y = row_y(i as i32);
        shape(&mut px, (P - 6, y + 1, W - P + 6, y + ROW - 1), 4, c.soft, None);
        shape(&mut px, (W - P + 1, y + 8, W - P + 4, y + ROW - 8), 2, c.fill, None);
    }
    // the month
    if !st.fold {
        for (h, r) in [(Hit::Prev, prev_rect(st)), (Hit::Next, next_rect(st))] {
            if st.hover == h {
                shape(&mut px, r, 4, c.hover, None);
            }
        }
        for (i, cell) in st.month.cells.iter().enumerate() {
            let r = cell_rect(st, i);
            let (cx, cy) = (r.0 + CW / 2, r.1 + CH / 2);
            let o = (cx - 19, cy - 19, cx + 19, cy + 19);
            if cell.rd == st.today {
                shape(&mut px, o, 19, c.fill, None);
            } else if st.hover == Hit::Day(cell.rd) {
                shape(&mut px, o, 19, c.hover, None);
            }
            if cell.rd == st.sel && cell.rd != st.today {
                px.round(kf(o.0), kf(o.1), kf(o.2), kf(o.3), kf(19), c.brand, Some(kf(3) / 2.0));
            }
            if cell.mark {
                let dot = if cell.rd == st.today {
                    0xffffff
                } else if cell.inside {
                    c.gold
                } else {
                    c.faint
                };
                let dy = if st.mode == Mode::Hebrew { cy + 12 } else { cy + 15 };
                shape(&mut px, (cx - 2, dy - 2, cx + 2, dy + 2), 2, dot, None);
            }
        }
    }
    // the foot: the choice of the calendar, and the two buttons
    shape(&mut px, modes_box(st), 6, c.sep, None);
    for (m, r) in mode_rects(st) {
        if m == st.mode {
            shape(&mut px, r, 4, c.bg, None);
            shape(&mut px, r, 4, c.border, Some(1));
        }
    }
    for (h, r) in [(Hit::Settings, settings_btn(st)), (Hit::Full, full_btn(st))] {
        if st.hover == h {
            shape(&mut px, r, 4, c.sep, None);
        }
    }

    // the letters, by Windows, over them
    unsafe {
        SetBkMode(dc, TRANSPARENT as i32);
    }
    let k: &dyn Fn(i32) -> i32 = &k;
    let (r, l, mid) = (DT_RIGHT, DT_LEFT, DT_CENTER);

    // the head: the chosen day, and under it its civil date, the portion, and "after sunset" for today
    let x_end = P + 2 * BTN + 8;
    text(dc, k, f.head, &st.day.full, (x_end, 12, W - P, 34), c.text, r);
    let mut sub = st.day.greg.clone();
    if let Some(p) = &st.day.parasha {
        sub.push_str(" · ");
        sub.push_str(p);
    }
    if st.sel == st.today && st.today != st.civil {
        sub.push_str(" · אחרי השקיעה");
    }
    text(dc, k, f.cap, &sub, (x_end, 34, W - P, 52), c.faint, r);
    if let Some(ch) = chip {
        text(dc, k, f.cap_b, &chip_txt, (ch.0 + 11, ch.1, ch.2 - 11, ch.3), c.brand, r);
    }
    // folding: the month is there (the arrow up folds it) or folded (the arrow down shows it)
    text(dc, k, f.icons, if st.fold { "\u{E70D}" } else { "\u{E70E}" }, fold_btn(), c.text, mid);
    if st.sel != st.today {
        text(dc, k, f.icons, "\u{E8D1}", today_btn(), c.text, mid);
    }

    // the times
    let ty = times_y(st) + T_TOP;
    match &st.cfg.place {
        Some(_) => {
            let head = if st.cfg.place_name.is_empty() { "זמני היום".to_string() } else { format!("זמני היום · {}", st.cfg.place_name) };
            text(dc, k, f.cap, &head, (P, ty, W - P, ty + T_HEAD - 4), c.faint, r);
            for (i, t) in st.day.times.iter().enumerate() {
                let y = row_y(i as i32);
                let is_next = next == Some(i);
                let (nf, nc, tc) = if is_next {
                    (f.strong, c.brand, c.brand)
                } else if t.hi {
                    (f.body, c.brand, c.brand)
                } else {
                    (f.body, c.text, c.faint)
                };
                text(dc, k, nf, &t.name, (P + 56, y, W - P - 8, y + ROW), nc, r);
                text(dc, k, f.body, &hm(t.t), (P, y, P + 54, y + ROW), tc, l);
            }
        }
        None => {
            text(dc, k, f.cap, "זמני היום", (P, ty, W - P, ty + T_HEAD - 4), c.faint, r);
            let y = row_y(0);
            text(dc, k, f.body, "יש לבחור מקום בהגדרות לוח השנה", (P, y, W - P, y + ROW), c.faint, r);
        }
    }

    // the month
    if !st.fold {
        let my = month_y(st) + M_TOP;
        let (pr, nr) = (prev_rect(st), next_rect(st));
        text(dc, k, f.icons, "\u{E70E}", pr, c.text, mid);
        text(dc, k, f.icons, "\u{E70D}", nr, c.text, mid);
        text(dc, k, f.strong, &st.month.title, (pr.2 + 8, my, W - P, my + 24), c.text, r);
        // the months of the other calendar, unless the Hebrew one is shown alone
        if st.mode != Mode::Hebrew {
            text(dc, k, f.cap, &st.month.greg, (pr.2 + 8, my + 22, W - P, my + 40), c.faint, r);
        }
        let wy = my + M_HEAD;
        for (i, d) in ["א", "ב", "ג", "ד", "ה", "ו", "ש"].iter().enumerate() {
            let x = W - P - (i as i32 + 1) * CW;
            text(dc, k, f.cap_b, d, (x, wy, x + CW, wy + WD_H), if i == 6 { c.brand } else { c.text }, mid);
        }
        for (i, cell) in st.month.cells.iter().enumerate() {
            let rc = cell_rect(st, i);
            let cy = rc.1 + CH / 2;
            let is_today = cell.rd == st.today;
            let holy = cell.shabbat || cell.yt;
            let col = if is_today {
                0xffffff
            } else if !cell.inside {
                c.faint
            } else if holy {
                c.brand
            } else {
                c.text
            };
            let fnt = if holy || is_today { f.day_b } else { f.day };
            let gd = cell.gd.to_string();
            let (main, under) = match st.mode {
                Mode::Both => (cell.hd.as_str(), Some(gd.as_str())),
                Mode::Hebrew => (cell.hd.as_str(), None),
                Mode::Civil => (gd.as_str(), Some(cell.hd.as_str())),
            };
            match under {
                Some(u) => {
                    text(dc, k, fnt, main, (rc.0, cy - 16, rc.2, cy + 3), col, mid);
                    let ucol = if is_today { 0xdcebf0 } else { c.faint };
                    text(dc, k, f.tiny, u, (rc.0, cy + 2, rc.2, cy + 14), ucol, mid);
                }
                None => text(dc, k, fnt, main, (rc.0, cy - 11, rc.2, cy + 9), col, mid),
            }
        }
    }

    // the foot
    for (m, rr) in mode_rects(st) {
        let name = MODES.iter().find(|x| x.0 == m).map(|x| x.2).unwrap_or("");
        let (fnt, col) = if m == st.mode {
            (f.cap_b, c.text)
        } else if st.hover == Hit::Mode(m) {
            (f.cap, c.text)
        } else {
            (f.cap, c.faint)
        };
        text(dc, k, fnt, name, rr, col, mid);
    }
    text(dc, k, f.icons, "\u{E713}", settings_btn(st), c.text, mid);
    text(dc, k, f.icons, "\u{E787}", full_btn(st), c.text, mid);
    f.free();
}

fn w(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}
