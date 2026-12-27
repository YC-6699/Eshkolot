// The small calendar that comes up from the taskbar's date (the owner's request, Dec 24 2026: "something that pops
// out of the button", as the clock's own calendar does; no web view, his choice, so it is there at once, also while
// the program is closed). A click on the date's icon or text opens it above the taskbar; a click anywhere else, Esc,
// or a second click on the date closes it.
//
// What is seen, where everything stands and what a click does are the engine's: okcore::hcal::flyview, with its
// picture (paint.rs), the same on every computer. Here is only Windows' side: the window and its place against the
// taskbar, the picture put into it, the mouse and the keys passed on. The wheel and PageUp / PageDown go a month back
// or on; the arrow keys move the chosen day (right to left, as the grid is), Home goes back to today, Enter or a
// double click on a day opens the full calendar there. Everything runs on the helper's main thread, whose message
// loop (Tauri's) serves this window too.
#![cfg(windows)]

use okcore::hcal::flyout;
use okcore::hcal::flyview::{self, Do, Hit, Key, Show, View};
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

/// What the window needs to open: the settings, the calendar shown, today's Hebrew day (after sunset the next one)
/// and the civil today
pub struct Open {
    pub cfg: flyout::Cfg,
    pub show: Show,
    pub today: i64,
    pub civil: i64,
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
pub(crate) const WM_MOUSELEAVE_: u32 = 0x02A3;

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
    view: View,
    tracking: bool,
    dpi: u32,
    /// Windows 11 rounds the window and draws its border; on Windows 10 the border is ours
    rounded: bool,
    anchor: POINT,
    /// it is shown and was given the front: only from then does losing the focus close it
    live: bool,
}

thread_local! {
    static ST: RefCell<Option<St>> = const { RefCell::new(None) };
    /// when the window last closed: a click on the date that closed it (the window lost the focus to the taskbar)
    /// must not open it again at once
    static CLOSED: Cell<Option<Instant>> = const { Cell::new(None) };
}

/// the timer that watches for a click outside the window while it did not get the front
const WATCH: usize = 1;
/// the timer that writes the time left again
const MINUTE: usize = 2;

/// The window's size in the screen's pixels: the picture's own
fn size(dpi: u32) -> (i32, i32) {
    let k = dpi as f32 / 96.0;
    ((flyview::W * k).round() as i32, (flyview::H * k).round() as i32)
}

/// A moment by the computer's clock
pub(crate) fn hm(t: i64) -> String {
    use chrono::TimeZone;
    chrono::Local.timestamp_millis_opt(t).single().map(|d| d.format("%H:%M").to_string()).unwrap_or_default()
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
    let dpi = unsafe { GetDpiForWindow(hwnd) }.max(96);
    let pref: u32 = DWMWCP_ROUND as u32;
    let rounded = unsafe { DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE as u32, &pref as *const u32 as *const _, 4) } == 0;
    let view = View::new(o.cfg, o.show, o.today, o.civil, crate::taskbar_text::dark_taskbar(), hm);
    let st = St { hwnd, view, tracking: false, dpi, rounded, anchor, live: false };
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
        // the time left until the next time of the day is written in it
        SetTimer(hwnd, MINUTE, 5000, None);
        // still not in front: no focus will be lost to close it, so a click outside it is watched for instead
        if GetForegroundWindow() != hwnd {
            SetTimer(hwnd, WATCH, 120, None);
        }
    }
    with_st(|st| st.live = true);
}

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

/// Size and place: against the taskbar's edge, in the corner on the date's side, inside the screen's free area
fn place() {
    ST.with(|s| {
        let b = s.borrow();
        let Some(st) = b.as_ref() else { return };
        let k = |v: i32| v * st.dpi as i32 / 96;
        let (wd, ht) = size(st.dpi);
        unsafe {
            let mon = MonitorFromPoint(st.anchor, MONITOR_DEFAULTTONEAREST);
            let mut mi: MONITORINFO = std::mem::zeroed();
            mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            GetMonitorInfoW(mon, &mut mi);
            let (wa, mo) = (mi.rcWork, mi.rcMonitor);
            let edge = if wa.bottom < mo.bottom {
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
            // in the corner, exactly where Windows opens its own calendar (the owner's wish, Dec 27 2026), whatever the
            // place of the date beside the clock; a date at the taskbar's other end: that end's corner
            let cx = |x: i32| if x < (mo.left + mo.right) / 2 { wa.left + gap } else { (wa.right - wd - gap).max(wa.left) };
            let cy = |y: i32| if y < (mo.top + mo.bottom) / 2 { wa.top + gap } else { (wa.bottom - ht - gap).max(wa.top) };
            let (x, y) = match edge {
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

fn redraw(hwnd: HWND) {
    unsafe {
        InvalidateRect(hwnd, null_mut(), 0);
    }
}

/// Do in the view what a click or a key asks, and what the view answers
fn run(hwnd: HWND, f: impl FnOnce(&mut View) -> Do) {
    let ask = match with_st(|st| f(&mut st.view)) {
        Some(Do::Draw) => return redraw(hwnd),
        Some(Do::Full(rd)) => Ask::Full(rd),
        Some(Do::Settings) => Ask::Settings,
        Some(Do::Nothing) | None => return,
    };
    close();
    if let Some(f) = ON_ASK.get() {
        f(ask);
    }
}

/// What is under a point of the window's client area
fn hit_at(lp: LPARAM) -> Hit {
    let x = (lp & 0xffff) as u16 as i16 as f32;
    let y = ((lp >> 16) & 0xffff) as u16 as i16 as f32;
    with_st(|st| {
        let k = st.dpi as f32 / 96.0;
        st.view.hit(x / k, y / k)
    })
    .unwrap_or_default()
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
        WM_TIMER => {
            redraw(hwnd);
            0
        }
        WM_MOUSEMOVE => {
            let h = hit_at(lp);
            let changed = with_st(|st| {
                if !st.tracking {
                    let mut t = TRACKMOUSEEVENT { cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: hwnd, dwHoverTime: 0 };
                    TrackMouseEvent(&mut t);
                    st.tracking = true;
                }
                std::mem::replace(&mut st.view.hover, h) != h
            });
            if changed == Some(true) {
                redraw(hwnd);
            }
            0
        }
        WM_MOUSELEAVE_ => {
            with_st(|st| {
                st.tracking = false;
                st.view.hover = Hit::None;
            });
            redraw(hwnd);
            0
        }
        WM_SETCURSOR if (lp & 0xffff) as u32 == HTCLIENT => {
            // a hand over what can be pressed
            let on = with_st(|st| st.view.hover != Hit::None).unwrap_or(false);
            SetCursor(LoadCursorW(null_mut(), if on { IDC_HAND } else { IDC_ARROW }));
            1
        }
        WM_LBUTTONUP => {
            let h = hit_at(lp);
            run(hwnd, |v| v.act(h));
            0
        }
        WM_LBUTTONDBLCLK => {
            if let Hit::Day(rd) = hit_at(lp) {
                run(hwnd, |_| Do::Full(rd));
            }
            0
        }
        WM_MOUSEWHEEL => {
            let delta = ((wp >> 16) & 0xffff) as u16 as i16;
            run(hwnd, |v| v.key(if delta > 0 { Key::Prev } else { Key::Next }));
            0
        }
        WM_KEYDOWN => {
            let k = match wp as u16 {
                VK_ESCAPE => {
                    close();
                    return 0;
                }
                VK_PRIOR => Key::Prev,
                VK_NEXT => Key::Next,
                VK_HOME => Key::Home,
                // the grid is right to left: the left arrow is the next day
                VK_LEFT => Key::By(1),
                VK_RIGHT => Key::By(-1),
                VK_UP => Key::By(-7),
                VK_DOWN => Key::By(7),
                VK_RETURN => Key::Enter,
                _ => return 0,
            };
            run(hwnd, |v| v.key(k));
            0
        }
        _ => DefWindowProcW(hwnd, msg, wp, lp),
    }
}

/// The view's picture into the window
fn paint(hwnd: HWND) {
    let now = chrono::Local::now().timestamp_millis();
    let pic = with_st(|st| {
        let mut c = st.view.draw(st.dpi as f32 / 96.0, now);
        if !st.rounded {
            c.frame(if st.view.dark { 0x454b50 } else { 0xb9c2c8 });
        }
        c
    });
    put(hwnd, pic);
}

/// A picture of the engine's into the window that asks to be painted
pub(crate) fn put(hwnd: HWND, pic: Option<okcore::hcal::paint::Canvas>) {
    unsafe {
        let mut ps: PAINTSTRUCT = std::mem::zeroed();
        let hdc = BeginPaint(hwnd, &mut ps);
        if let Some(c) = pic {
            let mut bi: BITMAPINFO = std::mem::zeroed();
            bi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
            bi.bmiHeader.biWidth = c.w as i32;
            bi.bmiHeader.biHeight = -(c.h as i32); // top-down
            bi.bmiHeader.biPlanes = 1;
            bi.bmiHeader.biBitCount = 32;
            bi.bmiHeader.biCompression = BI_RGB;
            SetDIBitsToDevice(hdc, 0, 0, c.w as u32, c.h as u32, 0, 0, 0, c.h as u32, c.px.as_ptr() as *const _, &bi, DIB_RGB_COLORS);
        }
        EndPaint(hwnd, &ps);
    }
}

fn w(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}
