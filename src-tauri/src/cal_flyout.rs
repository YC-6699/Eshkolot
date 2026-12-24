// The small calendar that comes up from the taskbar's date (the owner's request, Dec 24 2026: "something that pops
// out of the button", as the clock's own calendar does; drawn by Windows itself, his choice — no web view, so it is
// there at once, also while the program is closed). A click on the date's icon or text opens it above the taskbar;
// a click anywhere else, Esc, or a second click on the date closes it.
//
// What it shows (okcore::hcal::flyout gives all of it): a card of today (the Hebrew date, the civil one, the
// festival or the week's portion, "after sunset" when the day already turned), the Hebrew month as six weeks — each
// day its Hebrew letters and its civil day, Shabbat and festivals in the brand's colour, a small gold dot for Rosh
// Chodesh, a fast, chol hamoed, Chanuka … —, and beside it the chosen day: what falls on it, the portion, the times
// the user chose in the calendar's settings (the candles on an eve, the end of Shabbat or a festival). Under them
// "היום" and "לוח השנה המלא", which opens the calendar tool in the program at the chosen day (a double click on a day
// or Enter does the same). The arrows, PageUp / PageDown and the wheel go a month back or on; the arrow keys move
// the chosen day (right to left, as the grid is), Home goes back to today.
//
// The shapes (the card, today's square, the dots) are drawn into the picture's pixels with smoothed edges, the
// letters by Windows (ClearType) over them; light or dark as the taskbar is. Everything runs on the helper's main
// thread, whose message loop (Tauri's) serves this window too.
#![cfg(windows)]

use okcore::hcal::{self, flyout};
use std::cell::{Cell, RefCell};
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

/// What the window needs to open: the settings, today's Hebrew day (after sunset the next one) and the civil today
pub struct Open {
    pub cfg: flyout::Cfg,
    pub today: i64,
    pub civil: i64,
}

static ON_FULL: OnceLock<Box<dyn Fn(i64) + Send + Sync>> = OnceLock::new();

/// The helper says once how the calendar tool is opened at a day ("לוח השנה המלא")
pub fn on_full(f: impl Fn(i64) + Send + Sync + 'static) {
    let _ = ON_FULL.set(Box::new(f));
}

/// the mouse left the window (TrackMouseEvent's message; windows-sys keeps it with the controls)
const WM_MOUSELEAVE_: u32 = 0x02A3;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Hit {
    None,
    Today,
    Prev,
    Next,
    Day(i64),
    Full,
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
    today: i64,
    civil: i64,
    month: flyout::Month,
    sel: i64,
    day: flyout::Day,
    /// the height the chosen day's part needs at most in this month (logical pixels), so the window keeps its size
    /// while days are chosen
    det_h: i32,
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

const M: i32 = 16;
const W_DET: i32 = 272;
const GAP: i32 = 24;
const CW: i32 = 44;
const CH: i32 = 40;
const W_CAL: i32 = 7 * CW;
const W: i32 = M + W_DET + GAP + W_CAL + M;
const CARD_H: i32 = 64;
const Y_NAV: i32 = M + CARD_H + 14;
const NAV_H: i32 = 44;
const Y_WD: i32 = Y_NAV + NAV_H;
const Y_GRID: i32 = Y_WD + 22;
const GRID_BOTTOM: i32 = Y_GRID + 6 * CH;
const BTN_H: i32 = 32;
/// the lines of the chosen day's part
const L_FULL: i32 = 24;
const L_SUB: i32 = 20;
const L_ITEM: i32 = 20;
const L_TIME: i32 = 21;

fn det_height(d: &flyout::Day, place: bool) -> i32 {
    let items = d.items.len() as i32;
    let mut h = L_FULL + L_SUB + 8 + items * L_ITEM + if items > 0 { 10 } else { 0 };
    h += L_SUB;
    if place {
        h += d.times.len() as i32 * L_TIME;
    }
    h
}

fn body_bottom(st: &St) -> i32 {
    GRID_BOTTOM.max(Y_NAV + st.det_h)
}
fn sep_y(st: &St) -> i32 {
    body_bottom(st) + 12
}
fn btn_y(st: &St) -> i32 {
    sep_y(st) + 8
}
fn height(st: &St) -> i32 {
    btn_y(st) + BTN_H + M - 4
}

/// The calendar's column: from its left edge (the grid is right to left: Sunday at the right)
fn xc0() -> i32 {
    W - M - W_CAL
}
fn cell_rect(i: usize) -> (i32, i32, i32, i32) {
    let col = (i % 7) as i32;
    let row = (i / 7) as i32;
    let x = W - M - (col + 1) * CW;
    let y = Y_GRID + row * CH;
    (x, y, x + CW, y + CH)
}
fn prev_rect() -> (i32, i32, i32, i32) {
    (W - M - 34, Y_NAV + 4, W - M - 2, Y_NAV + 36)
}
fn next_rect() -> (i32, i32, i32, i32) {
    (xc0() + 2, Y_NAV + 4, xc0() + 34, Y_NAV + 36)
}
fn today_btn(st: &St) -> (i32, i32, i32, i32) {
    (W - M - 84, btn_y(st), W - M, btn_y(st) + BTN_H)
}
fn full_btn(st: &St) -> (i32, i32, i32, i32) {
    (M, btn_y(st), M + 150, btn_y(st) + BTN_H)
}

/// What is under a point (logical pixels)
fn hit(st: &St, x: i32, y: i32) -> Hit {
    let inr = |r: (i32, i32, i32, i32)| x >= r.0 && x < r.2 && y >= r.1 && y < r.3;
    if inr((M, M, W - M, M + CARD_H)) {
        return Hit::Today;
    }
    if inr(prev_rect()) {
        return Hit::Prev;
    }
    if inr(next_rect()) {
        return Hit::Next;
    }
    if inr(today_btn(st)) {
        return Hit::Today;
    }
    if inr(full_btn(st)) {
        return Hit::Full;
    }
    for (i, c) in st.month.cells.iter().enumerate() {
        if inr(cell_rect(i)) {
            return Hit::Day(c.rd);
        }
    }
    Hit::None
}

/* ---------------- colours ---------------- */

struct Pal {
    bg: u32,
    text: u32,
    faint: u32,
    sep: u32,
    hover: u32,
    brand: u32,
    fill: u32,
    gold: u32,
    border: u32,
}

fn pal(dark: bool) -> Pal {
    if dark {
        Pal { bg: 0x2b2b2b, text: 0xf2f2f2, faint: 0x8e8e8e, sep: 0x3d3d3d, hover: 0x3a4043, brand: 0x6cc0d8, fill: 0x13708c, gold: 0xd6aa72, border: 0x454545 }
    } else {
        Pal { bg: 0xfafafa, text: 0x1b1b1b, faint: 0x8a8a8a, sep: 0xe2e2e2, hover: 0xe8eff2, brand: 0x005873, fill: 0x005873, gold: 0xb2834b, border: 0xcfcfcf }
    }
}

/// 0xRRGGBB → GDI's COLORREF (0x00BBGGRR)
fn cref(rgb: u32) -> u32 {
    ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff)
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
    let (y, m, _) = hcal::hebrew_from_fixed(o.today);
    let month = flyout::month(y, m, &o.cfg);
    let day = flyout::day(o.today, &o.cfg);
    let dpi = unsafe { GetDpiForWindow(hwnd) }.max(96);
    let pref: u32 = DWMWCP_ROUND as u32;
    let rounded = unsafe { DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE as u32, &pref as *const u32 as *const _, 4) } == 0;
    let mut st =
        St { hwnd, today: o.today, civil: o.civil, month, sel: o.today, day, det_h: 0, hover: Hit::None, tracking: false, dpi, dark: crate::taskbar_text::dark_taskbar(), rounded, anchor, edge: Edge::Bottom, cfg: o.cfg, live: false };
    st.det_h = month_det_h(&st);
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

fn month_det_h(st: &St) -> i32 {
    let place = st.cfg.place.is_some();
    st.month.cells.iter().filter(|c| c.inside).map(|c| det_height(&flyout::day(c.rd, &st.cfg), place)).max().unwrap_or(0).max(det_height(&st.day, place))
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

/// Show the month of y/m (the chosen day stays when it is in it)
fn show_month(y: i64, m: i64) {
    let resized = with_st(|st| {
        st.month = flyout::month(y, m, &st.cfg);
        let before = st.det_h;
        st.det_h = month_det_h(st);
        before != st.det_h
    });
    if resized == Some(true) {
        place();
    }
    redraw();
}

fn step_month(by: i64) {
    if let Some((y, m)) = with_st(|st| flyout::step(st.month.y, st.month.m, by)) {
        show_month(y, m);
    }
}

/// Choose a day; its month is shown when it is not the one shown
fn choose(rd: i64) {
    let other = with_st(|st| {
        st.sel = rd;
        st.day = flyout::day(rd, &st.cfg);
        let (y, m, _) = hcal::hebrew_from_fixed(rd);
        ((y, m) != (st.month.y, st.month.m)).then_some((y, m))
    });
    match other {
        Some(Some((y, m))) => show_month(y, m),
        _ => redraw(),
    }
}

fn open_full(rd: i64) {
    close();
    if let Some(f) = ON_FULL.get() {
        f(rd);
    }
}

fn act(h: Hit) {
    match h {
        Hit::Today => {
            if let Some(t) = with_st(|st| st.today) {
                choose(t);
            }
        }
        Hit::Prev => step_month(-1),
        Hit::Next => step_month(1),
        Hit::Day(rd) => choose(rd),
        Hit::Full => {
            if let Some(rd) = with_st(|st| st.sel) {
                open_full(rd);
            }
        }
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
        WM_SETCURSOR => {
            let hand = with_st(|st| st.hover != Hit::None).unwrap_or(false);
            SetCursor(LoadCursorW(null_mut(), if hand { IDC_HAND } else { IDC_ARROW }));
            1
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
                    open_full(rd);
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
                    VK_RETURN => open_full(sel),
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
    big: HFONT,
    title: HFONT,
    bold: HFONT,
    norm: HFONT,
    small: HFONT,
    tiny: HFONT,
    day: HFONT,
    day_b: HFONT,
    icons: HFONT,
}

impl Fonts {
    fn new(dpi: u32) -> Fonts {
        let (n, sb) = (FW_NORMAL as i32, FW_SEMIBOLD as i32);
        Fonts {
            big: font(dpi, 145, sb, "Segoe UI"),
            title: font(dpi, 110, sb, "Segoe UI"),
            bold: font(dpi, 100, sb, "Segoe UI"),
            norm: font(dpi, 95, n, "Segoe UI"),
            small: font(dpi, 85, n, "Segoe UI"),
            tiny: font(dpi, 70, n, "Segoe UI"),
            day: font(dpi, 110, n, "Segoe UI"),
            day_b: font(dpi, 110, sb, "Segoe UI"),
            icons: font(dpi, 90, n, "Segoe MDL2 Assets"),
        }
    }
    fn free(&self) {
        for f in [self.big, self.title, self.bold, self.norm, self.small, self.tiny, self.day, self.day_b, self.icons] {
            unsafe {
                DeleteObject(f as HGDIOBJ);
            }
        }
    }
}

const FMT: u32 = DT_SINGLELINE | DT_NOPREFIX | DT_RTLREADING | DT_VCENTER | DT_END_ELLIPSIS;

/// Write a line in a box (logical pixels), right-aligned unless `align` says otherwise
#[allow(clippy::too_many_arguments)]
fn text(dc: HDC, k: &dyn Fn(i32) -> i32, f: HFONT, s: &str, r: (i32, i32, i32, i32), rgb: u32, align: u32) {
    let t: Vec<u16> = s.encode_utf16().collect();
    let mut rc = RECT { left: k(r.0), top: k(r.1), right: k(r.2), bottom: k(r.3) };
    unsafe {
        SelectObject(dc, f as HGDIOBJ);
        SetTextColor(dc, cref(rgb));
        DrawTextW(dc, t.as_ptr(), t.len() as i32, &mut rc, FMT | align);
    }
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
    let kf = |v: f32| v * dpi as f32 / 96.0;
    // the shapes first, into the pixels
    px.rect(0, 0, px.w, px.h, c.bg);
    if !st.rounded {
        let (w_, h_) = (px.w, px.h);
        px.rect(0, 0, w_, 1, c.border);
        px.rect(0, h_ - 1, w_, h_, c.border);
        px.rect(0, 0, 1, h_, c.border);
        px.rect(w_ - 1, 0, w_, h_, c.border);
    }
    px.round(kf(M as f32), kf(M as f32), kf((W - M) as f32), kf((M + CARD_H) as f32), kf(8.0), c.fill, None);
    if st.hover == Hit::Today && st.sel != st.today {
        px.round(kf(M as f32), kf(M as f32), kf((W - M) as f32), kf((M + CARD_H) as f32), kf(8.0), 0xffffff, Some(kf(1.0)));
    }
    let hov = |px: &mut Px, r: (i32, i32, i32, i32), rad: f32| px.round(kf(r.0 as f32), kf(r.1 as f32), kf(r.2 as f32), kf(r.3 as f32), kf(rad), c.hover, None);
    match st.hover {
        Hit::Prev => hov(&mut px, prev_rect(), 6.0),
        Hit::Next => hov(&mut px, next_rect(), 6.0),
        Hit::Full => hov(&mut px, full_btn(st), 6.0),
        _ => {}
    }
    if st.hover == Hit::Today {
        hov(&mut px, today_btn(st), 6.0);
    }
    for (i, cell) in st.month.cells.iter().enumerate() {
        let r = cell_rect(i);
        let (x0, y0, x1, y1) = (kf(r.0 as f32 + 3.0), kf(r.1 as f32 + 2.0), kf(r.2 as f32 - 3.0), kf(r.3 as f32 - 2.0));
        if cell.rd == st.today {
            px.round(x0, y0, x1, y1, kf(8.0), c.fill, None);
        } else if st.hover == Hit::Day(cell.rd) {
            px.round(x0, y0, x1, y1, kf(8.0), c.hover, None);
        }
        if cell.rd == st.sel && cell.rd != st.today {
            px.round(x0, y0, x1, y1, kf(8.0), c.brand, Some(kf(1.5)));
        }
        if cell.mark {
            let dot = if cell.rd == st.today { 0xffffff } else { c.gold };
            let (dx, dy) = (kf((r.0 + CW / 2) as f32), kf((r.1 + 34) as f32));
            px.round(dx - kf(2.0), dy - kf(2.0), dx + kf(2.0), dy + kf(2.0), kf(2.0), dot, None);
        }
    }
    let line_x = M + W_DET + GAP / 2;
    px.rect(k(line_x), k(Y_NAV + 4), k(line_x) + 1.max(k(1)), k(body_bottom(st)), c.sep);
    px.rect(k(M), k(sep_y(st)), k(W - M), k(sep_y(st)) + 1.max(k(1)), c.sep);

    // the letters, by Windows, over them
    let f = Fonts::new(st.dpi);
    unsafe {
        SetBkMode(dc, TRANSPARENT as i32);
    }
    let k: &dyn Fn(i32) -> i32 = &k;
    let (r, l, mid) = (DT_RIGHT, DT_LEFT, DT_CENTER);

    // today's card
    let today = flyout::day(st.today, &st.cfg);
    let card = (M + 16, M + 8, W - M - 16, M + CARD_H - 8);
    text(dc, k, f.big, &today.full, (card.0 + 200, card.1, card.2, card.1 + 28), 0xffffff, r);
    let mut sub = today.greg.clone();
    if st.today != st.civil {
        sub.push_str(" · אחרי השקיעה");
    }
    text(dc, k, f.norm, &sub, (card.0 + 200, card.1 + 28, card.2, card.3), 0xdfeef3, r);
    let what = today.items.first().cloned();
    let (l1, l2) = match (what, today.parasha.clone()) {
        (Some(h), p) => (Some(h), p),
        (None, p) => (p, None),
    };
    if let Some(t) = l1 {
        text(dc, k, f.bold, &t, (card.0, card.1, card.0 + 190, card.1 + 28), 0xffffff, l);
    }
    if let Some(t) = l2 {
        text(dc, k, f.norm, &t, (card.0, card.1 + 28, card.0 + 190, card.3), 0xdfeef3, l);
    }

    // the month's head: the arrows (right = the month before, as the grid runs right to left) and its names
    let pr = prev_rect();
    let nr = next_rect();
    text(dc, k, f.icons, "\u{E76C}", pr, c.text, mid);
    text(dc, k, f.icons, "\u{E76B}", nr, c.text, mid);
    text(dc, k, f.title, &st.month.title, (nr.2, Y_NAV + 2, pr.0, Y_NAV + 24), c.text, mid);
    text(dc, k, f.small, &st.month.greg, (nr.2, Y_NAV + 23, pr.0, Y_NAV + 40), c.faint, mid);
    for (i, d) in ["א", "ב", "ג", "ד", "ה", "ו", "ש"].iter().enumerate() {
        let x = W - M - (i as i32 + 1) * CW;
        text(dc, k, f.small, d, (x, Y_WD, x + CW, Y_WD + 20), if i == 6 { c.brand } else { c.faint }, mid);
    }
    for (i, cell) in st.month.cells.iter().enumerate() {
        let rc = cell_rect(i);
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
        text(dc, k, fnt, &cell.hd, (rc.0, rc.1 + 3, rc.2, rc.1 + 22), col, mid);
        let gcol = if is_today { 0xdfeef3 } else { c.faint };
        text(dc, k, f.tiny, &cell.gd.to_string(), (rc.0, rc.1 + 20, rc.2, rc.1 + 31), gcol, mid);
    }

    // the chosen day
    let (x0, x1) = (M, M + W_DET);
    let mut y = Y_NAV;
    let d = &st.day;
    text(dc, k, f.title, &d.full, (x0, y, x1, y + L_FULL), c.text, r);
    y += L_FULL;
    let mut sub = d.greg.clone();
    if let Some(p) = &d.parasha {
        sub.push_str(" · ");
        sub.push_str(p);
    }
    text(dc, k, f.small, &sub, (x0, y, x1, y + L_SUB), c.faint, r);
    y += L_SUB + 8;
    for it in &d.items {
        text(dc, k, f.norm, it, (x0, y, x1, y + L_ITEM), c.brand, r);
        y += L_ITEM;
    }
    if !d.items.is_empty() {
        y += 10;
    }
    match &st.cfg.place {
        Some(_) => {
            let head = if st.cfg.place_name.is_empty() { "זמני היום".to_string() } else { format!("זמני היום – {}", st.cfg.place_name) };
            text(dc, k, f.small, &head, (x0, y, x1, y + L_SUB), c.faint, r);
            y += L_SUB;
            for t in &d.times {
                let (fnt, col) = if t.hi { (f.bold, c.brand) } else { (f.norm, c.text) };
                text(dc, k, fnt, &t.name, (x0 + 52, y, x1, y + L_TIME), col, r);
                text(dc, k, fnt, &hm(t.t), (x0, y, x0 + 50, y + L_TIME), col, l);
                y += L_TIME;
            }
        }
        None => text(dc, k, f.small, "לזמני היום יש לבחור מקום בהגדרות לוח השנה", (x0, y, x1, y + L_SUB), c.faint, r),
    }

    // the buttons
    text(dc, k, f.norm, "היום", today_btn(st), c.text, mid);
    text(dc, k, f.bold, "לוח השנה המלא", full_btn(st), c.brand, mid);
    f.free();
}

fn w(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}
