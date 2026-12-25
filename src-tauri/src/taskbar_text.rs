// The Hebrew date as TEXT beside the taskbar's clock (the owner's choice, Dec 2026: the icon, the text, or both — the
// setting `S.cal.trayStyle`). Drawn by Windows itself, with no web view: a small layered window, always on top,
// that never takes the focus and is not in the taskbar or in Alt+Tab, two lines in the system's font and in the
// colour of the taskbar's theme (light or dark), smoothed by its own alpha so it sits on the taskbar's colour or
// picture. A timer every 1.5 s keeps it beside the clock (the taskbar moved, the screen or its scale changed, the
// theme changed) and hides it while the taskbar is hidden or a program fills the whole screen (a video, a
// presentation). It stands inside the taskbar on the side the user chose (the owner's choice, Dec 2026: left or
// right; on the clock's side it is beside the notification area, on the other side in the screen's corner), and only
// in free room: a thread of its own asks Windows (UI Automation) where the taskbar's own buttons begin and end
// (`ROOM`); when the chosen side has no room it takes the other side, and only when neither has it stands above the
// clock, never over a button. Above the clock it sits on the desktop's picture, so its letters get a soft halo in
// the opposite colour, readable on any wallpaper. A left click opens the calendar, a
// right click its menu.
// Everything here runs on the helper's main thread, whose message loop (Tauri's) serves this window too.
#![cfg(windows)]

use okcore::hcal::barline::Lines;
use std::cell::RefCell;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU8, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

/// Which side of the taskbar: the clock's (beside the notification area, the default), or the left or right side as
/// the user sees it — on the clock's side beside it, on the other in the corner
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Pos {
    Clock,
    Left,
    Right,
}

/// What a click asks for: open the calendar, or hide the date
pub enum Act {
    Open,
    Hide,
}

/// What is written, how large and in which colour
#[derive(Clone, PartialEq)]
pub struct Text {
    pub lines: Lines,
    /// small | normal | large
    pub size: String,
    /// auto (the taskbar's own) | gold | teal: the Hebrew date's; the hour and the civil date are always the taskbar's
    pub ink: String,
}

/// The size of the letters in tenths of a point, the taskbar's scale, and where the columns stand
#[derive(Clone, Copy)]
struct Look {
    pt: i32,
    dpi: u32,
}

static ON_ACT: OnceLock<Box<dyn Fn(Act) + Send + Sync>> = OnceLock::new();

/// The helper says once what its clicks do
pub fn on_act(f: impl Fn(Act) + Send + Sync + 'static) {
    let _ = ON_ACT.set(Box::new(f));
}

/// (x, y, w, h, dpi, dark, text, halo, align)
type Drawn = (i32, i32, i32, i32, u32, bool, Text, bool, u32);

struct State {
    hwnd: HWND,
    text: Text,
    pos: Pos,
    /// what the window was last drawn for: (x, y, w, h, dpi, dark, lines, pos); drawn again only when it changes
    drawn: Option<Drawn>,
    hidden: bool,
    /// told when the taskbar's own parts move (an icon added, the clock gone): the text follows at once
    moves: (HWND, HWINEVENTHOOK),
    /// the side the text stands on now, and since when Windows has room for it only on the other
    side: Option<(bool, Option<Instant>)>,
    /// told when another window comes to the front (the taskbar clicked, a program going full screen)
    hook: HWINEVENTHOOK,
}

thread_local! {
    static ST: RefCell<Option<State>> = const { RefCell::new(None) };
}

const TIMER: usize = 1;
/// a moment after another window came to the front, when Windows has finished putting it there
const TIMER_SOON: usize = 2;
const CMD_OPEN: usize = 1;
const CMD_HIDE: usize = 2;

/// Where the taskbar's own buttons are: state 0 = not looked yet, 1 = known (`LEFT_END`: the left end of the
/// leftmost button, `RIGHT_END`: the right end of the rightmost, the notification area's own buttons not counted),
/// 2 = Windows did not say (then the text stands above the clock)
static ROOM: AtomicU8 = AtomicU8::new(0);
static LEFT_END: AtomicI32 = AtomicI32::new(0);
static RIGHT_END: AtomicI32 = AtomicI32::new(0);
/// the thread looks only while the text is shown inside the taskbar
static ROOM_WANT: AtomicBool = AtomicBool::new(false);
/// where the text last stood inside the taskbar
static LAST_X: AtomicI32 = AtomicI32::new(0);
static ROOM_THREAD: OnceLock<()> = OnceLock::new();

fn room_thread() {
    ROOM_THREAD.get_or_init(|| {
        let _ = std::thread::Builder::new().name("taskbar-room".into()).spawn(|| {
            let ua = room::Ua::new();
            loop {
                if ROOM_WANT.load(Ordering::Relaxed) {
                    match ua.as_ref().and_then(|u| u.ends()) {
                        Some((l, r)) => {
                            LEFT_END.store(l, Ordering::Relaxed);
                            RIGHT_END.store(r, Ordering::Relaxed);
                            ROOM.store(1, Ordering::Relaxed);
                        }
                        None => ROOM.store(2, Ordering::Relaxed),
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(1500));
            }
        });
    });
}

/// UI Automation: the taskbar's buttons (Start, search, the programs…) as Windows reports them, Windows 10 and 11 alike
mod room {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
    use windows::Win32::System::Variant::VARIANT;
    use windows::Win32::UI::Accessibility::{CUIAutomation, IUIAutomation, TreeScope_Descendants, UIA_ButtonControlTypeId, UIA_ControlTypePropertyId};

    pub struct Ua(IUIAutomation);

    impl Ua {
        pub fn new() -> Option<Ua> {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok().map(Ua)
            }
        }
        /// The left end of the leftmost of the taskbar's buttons and the right end of the rightmost, the
        /// notification area's own buttons (icons, the clock) not counted; with none, the taskbar's middle
        pub fn ends(&self) -> Option<(i32, i32)> {
            let (bar, t, n) = super::bar_rects()?;
            unsafe {
                let el = self.0.ElementFromHandle(HWND(bar as _)).ok()?;
                let cond = self.0.CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(UIA_ButtonControlTypeId.0)).ok()?;
                let all = el.FindAll(TreeScope_Descendants, &cond).ok()?;
                let mid = (t.left + t.right) / 2;
                let (mut l, mut r) = (mid, mid);
                for i in 0..all.Length().ok()? {
                    let Ok(e) = all.GetElement(i) else { continue };
                    let Ok(b) = e.CurrentBoundingRectangle() else { continue };
                    if b.right - b.left < 2 || b.bottom - b.top < 2 || b.bottom <= t.top || b.top >= t.bottom {
                        continue;
                    }
                    // inside the notification area
                    if b.left >= n.left && b.right <= n.right {
                        continue;
                    }
                    l = l.min(b.left);
                    r = r.max(b.right);
                }
                Some((l, r))
            }
        }
    }
}

/// The taskbar, its rectangle and the notification area's
fn bar_rects() -> Option<(HWND, RECT, RECT)> {
    unsafe {
        let tray_cls = w("Shell_TrayWnd");
        let bar = FindWindowW(tray_cls.as_ptr(), null_mut());
        let t = rect(bar)?;
        let notify_cls = w("TrayNotifyWnd");
        let notify = FindWindowExW(bar, null_mut(), notify_cls.as_ptr(), null_mut());
        let n = rect(notify).unwrap_or(RECT { left: t.right - 1, top: t.top, right: t.right, bottom: t.bottom });
        Some((bar, t, n))
    }
}

fn w(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// The minute turned: other lines, everything else as it is
pub fn lines(l: Lines) {
    let on = ST.with(|s| s.borrow_mut().as_mut().map(|st| st.text.lines = l).is_some());
    if on {
        refresh();
    }
}

/// Show (or change) the text
pub fn show(text: Text, pos: Pos) {
    let exists = ST.with(|s| s.borrow().is_some());
    if !exists {
        let Some(hwnd) = create() else { return };
        let hook = unsafe { SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, null_mut(), Some(front), 0, 0, WINEVENT_OUTOFCONTEXT) };
        ST.with(|s| *s.borrow_mut() = Some(State { hwnd, text, pos, drawn: None, hidden: true, moves: (null_mut(), null_mut()), side: None, hook }));
        unsafe {
            SetTimer(hwnd, TIMER, 1500, None);
        }
    } else {
        ST.with(|s| {
            if let Some(st) = s.borrow_mut().as_mut() {
                st.text = text;
                // another side chosen: there at once
                if st.pos != pos {
                    st.pos = pos;
                    st.side = None;
                }
            }
        });
    }
    refresh();
}

/// Take the text away
pub fn hide() {
    let st = ST.with(|s| s.borrow_mut().take());
    if let Some(st) = st {
        unsafe {
            for h in [st.hook, st.moves.1] {
                if !h.is_null() {
                    UnhookWinEvent(h);
                }
            }
            KillTimer(st.hwnd, TIMER);
            KillTimer(st.hwnd, TIMER_SOON);
            DestroyWindow(st.hwnd);
        }
    }
}

fn create() -> Option<HWND> {
    unsafe {
        let inst = GetModuleHandleW(null_mut());
        let class = w("EshkolotHebrewDateText");
        let wc = WNDCLASSW {
            style: 0,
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
        let title = w("התאריך העברי");
        let h = CreateWindowExW(WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE, class.as_ptr(), title.as_ptr(), WS_POPUP, 0, 0, 1, 1, null_mut(), null_mut(), inst, null_mut());
        if h.is_null() {
            None
        } else {
            Some(h)
        }
    }
}

fn rect(h: HWND) -> Option<RECT> {
    let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    if h.is_null() || unsafe { GetWindowRect(h, &mut r) } == 0 {
        None
    } else {
        Some(r)
    }
}

/// The taskbar's theme: true = dark (white letters)
pub(crate) fn dark_taskbar() -> bool {
    use winreg::enums::HKEY_CURRENT_USER;
    winreg::RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize").and_then(|k| k.get_value::<u32, _>("SystemUsesLightTheme")).map(|v| v == 0).unwrap_or(true)
}

/// A program fills the whole screen of the taskbar (a video, a presentation): the text steps aside, as the taskbar does
fn fullscreen_app(taskbar: HWND) -> bool {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.is_null() || fg == taskbar {
            return false;
        }
        let mut cls = [0u16; 64];
        let n = GetClassNameW(fg, cls.as_mut_ptr(), cls.len() as i32);
        let name = String::from_utf16_lossy(&cls[..n.max(0) as usize]);
        // the desktop itself is not a program
        if name == "Progman" || name == "WorkerW" || name == "Shell_TrayWnd" {
            return false;
        }
        let Some(r) = rect(fg) else { return false };
        let mon = MonitorFromWindow(taskbar, MONITOR_DEFAULTTOPRIMARY);
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(mon, &mut mi) == 0 {
            return false;
        }
        let m = mi.rcMonitor;
        r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom
    }
}

/// Where and how large: measured with the font at the taskbar's scale
fn refresh() {
    let Some((hwnd, text, pos, drawn, hidden)) = ST.with(|s| s.borrow().as_ref().map(|st| (st.hwnd, st.text.clone(), st.pos, st.drawn.clone(), st.hidden))) else { return };
    unsafe {
        let Some((bar, t, n)) = bar_rects() else {
            set_hidden(hwnd, true, hidden);
            return;
        };
        follow(bar);
        // the taskbar is hidden (auto-hide) when almost all of it is off its screen
        let mon = MonitorFromWindow(bar, MONITOR_DEFAULTTOPRIMARY);
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        GetMonitorInfoW(mon, &mut mi);
        let m = mi.rcMonitor;
        let vis_h = t.bottom.min(m.bottom) - t.top.max(m.top);
        let vis_w = t.right.min(m.right) - t.left.max(m.left);
        if vis_h < 8 || vis_w < 8 || fullscreen_app(bar) {
            set_hidden(hwnd, true, hidden);
            return;
        }
        let dpi = GetDpiForWindow(bar).max(96);
        let dark = dark_taskbar();
        let horizontal = (t.right - t.left) > (t.bottom - t.top);
        // measured in the size chosen, made smaller while a low taskbar does not hold it
        let mut look = Look {
            pt: match text.size.as_str() {
                "small" => 80,
                "large" => 105,
                _ => 90,
            },
            dpi,
        };
        while horizontal && look.pt > 70 && measure(&text.lines, look).1 > t.bottom - t.top {
            look.pt -= 5;
        }
        let (tw, th) = measure(&text.lines, look);
        let pad = (6 * dpi / 96) as i32;
        let gap = (4 * dpi / 96) as i32;
        let (mut wdt, mut hgt) = (tw + 2 * pad, th + pad);
        let notify_right = (n.left + n.right) / 2 > (t.left + t.right) / 2;
        let (mut x, mut y);
        // inside the taskbar, on the chosen side and only where it is free of buttons; else the other side; else above
        let mut halo = true;
        let mut at: Option<(i32, bool)> = None;
        if horizontal {
            room_thread();
            ROOM_WANT.store(true, Ordering::Relaxed);
            match ROOM.load(Ordering::Relaxed) {
                0 => {
                    // the first look takes a moment: nothing is drawn over a button meanwhile
                    set_hidden(hwnd, true, hidden);
                    return;
                }
                1 => {
                    let (le, re) = (LEFT_END.load(Ordering::Relaxed), RIGHT_END.load(Ordering::Relaxed));
                    // where the text would stand on a side, if it fits there
                    let side = |right: bool| -> Option<(i32, bool)> {
                        let x = match (right, notify_right) {
                            (true, true) => n.left - wdt - gap,
                            (true, false) => t.right - wdt - gap,
                            (false, false) => n.right + gap,
                            (false, true) => t.left + gap,
                        };
                        let fits = if right { x >= re + gap } else { x + wdt <= le - gap };
                        // (where, on the right side)
                        fits.then_some((x, right))
                    };
                    let first = match pos {
                        Pos::Right => true,
                        Pos::Left => false,
                        Pos::Clock => notify_right,
                    };
                    at = keep_side(side(first).or_else(|| side(!first)), &side);
                }
                _ => {}
            }
        } else {
            ROOM_WANT.store(false, Ordering::Relaxed);
        }
        // the lines centred; in a corner of the screen, aligned to its edge (as the clock's own lines)
        let mut align = DT_CENTER;
        if let Some((ax, right)) = at {
            hgt = t.bottom - t.top;
            LAST_X.store(ax, Ordering::Relaxed);
            x = ax;
            y = t.top;
            halo = false;
            if right != notify_right {
                align = if right { DT_RIGHT } else { DT_LEFT };
            }
        } else if horizontal {
            // above the clock (below it, for a taskbar at the top of the screen)
            x = if notify_right { n.right - wdt } else { n.left };
            y = if t.top > (m.top + m.bottom) / 2 { t.top - hgt - gap } else { t.bottom + gap };
        } else {
            // a taskbar on the side: the text over the notification area, as wide as the taskbar
            wdt = wdt.min(t.right - t.left);
            x = t.left;
            y = n.top - hgt - gap;
        }
        // never past the screen's edge
        x = x.clamp(m.left, (m.right - wdt).max(m.left));
        y = y.clamp(m.top, (m.bottom - hgt).max(m.top));
        let key = (x, y, wdt, hgt, dpi, dark, text.clone(), halo, align);
        if drawn.as_ref() != Some(&key) && paint(hwnd, x, y, wdt, hgt, look, dark, halo, align, !at.map_or(notify_right, |a| a.1), &text) {
            ST.with(|s| {
                if let Some(st) = s.borrow_mut().as_mut() {
                    st.drawn = Some(key);
                }
            });
        }
        set_hidden(hwnd, false, hidden);
        // the taskbar is always on top too: keep in front of it
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
    }
}

/// The text stays on its side while the room for it comes and goes (a program opened and closed, a remote connection
/// that rebuilds the taskbar): it crosses to the other side only when that is so for three seconds
fn keep_side(want: Option<(i32, bool)>, at: &dyn Fn(bool) -> Option<(i32, bool)>) -> Option<(i32, bool)> {
    let now = want.map(|w| w.1);
    let (stay, soon) = ST.with(|s| {
        let mut b = s.borrow_mut();
        let Some(st) = b.as_mut() else { return (None, false) };
        match (st.side, now) {
            (Some((was, _)), Some(new)) if was == new => {
                st.side = Some((was, None));
                (None, false)
            }
            (Some((was, since)), _) => {
                let since = since.unwrap_or_else(Instant::now);
                if since.elapsed() < Duration::from_secs(3) {
                    st.side = Some((was, Some(since)));
                    (Some(was), true)
                } else {
                    st.side = now.map(|n| (n, None));
                    (None, false)
                }
            }
            (None, n) => {
                st.side = n.map(|n| (n, None));
                (None, false)
            }
        }
    });
    match stay {
        // no room there this moment: where it stood (`LAST_X`), and it is looked at again soon
        Some(s) if soon => at(s).or(Some((LAST_X.load(Ordering::Relaxed), s))),
        _ => want,
    }
}

/// Hear of every move of the taskbar's own windows; again when the taskbar itself was made anew (Explorer restarted)
fn follow(bar: HWND) {
    let old = ST.with(|s| s.borrow().as_ref().map(|st| st.moves));
    let Some(old) = old.filter(|o| o.0 != bar) else { return };
    unsafe {
        if !old.1.is_null() {
            UnhookWinEvent(old.1);
        }
        let mut pid = 0;
        let thread = GetWindowThreadProcessId(bar, &mut pid);
        let hook = SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, null_mut(), Some(moved), pid, thread, WINEVENT_OUTOFCONTEXT);
        ST.with(|s| {
            if let Some(st) = s.borrow_mut().as_mut() {
                st.moves = (bar, hook);
            }
        });
    }
}

/// A part of the taskbar moved: the notification area or the taskbar itself is all that matters here
unsafe extern "system" fn moved(_h: HWINEVENTHOOK, _ev: u32, w_: HWND, obj: i32, _child: i32, _thread: u32, _time: u32) {
    if obj != OBJID_WINDOW || w_.is_null() {
        return;
    }
    let bar = FindWindowW(w("Shell_TrayWnd").as_ptr(), null_mut());
    if w_ == bar || w_ == FindWindowExW(bar, null_mut(), w("TrayNotifyWnd").as_ptr(), null_mut()) {
        refresh();
    }
}

/// Has the taskbar a clock that is a window of its own (Windows 10, or its taskbar brought back to 11)
pub fn has_clock_window() -> bool {
    unsafe {
        let bar = FindWindowW(w("Shell_TrayWnd").as_ptr(), null_mut());
        let notify = FindWindowExW(bar, null_mut(), w("TrayNotifyWnd").as_ptr(), null_mut());
        !notify.is_null() && !FindWindowExW(notify, null_mut(), w("TrayClockWClass").as_ptr(), null_mut()).is_null()
    }
}

fn set_hidden(hwnd: HWND, hide: bool, was: bool) {
    if hide == was {
        return;
    }
    unsafe {
        ShowWindow(hwnd, if hide { SW_HIDE } else { SW_SHOWNOACTIVATE });
    }
    ST.with(|s| {
        if let Some(st) = s.borrow_mut().as_mut() {
            st.hidden = hide;
        }
    });
}

fn font(k: Look, bold: bool) -> HFONT {
    // 9 points at the taskbar's scale are the size of the taskbar's own clock
    let h = -((k.pt * k.dpi as i32 + 360) / 720);
    let face = w("Segoe UI");
    unsafe {
        CreateFontW(
            h,
            0,
            0,
            0,
            if bold { FW_SEMIBOLD as i32 } else { FW_NORMAL as i32 },
            0,
            0,
            0,
            DEFAULT_CHARSET as u32,
            OUT_TT_PRECIS as u32,
            CLIP_DEFAULT_PRECIS as u32,
            ANTIALIASED_QUALITY as u32,
            (DEFAULT_PITCH | FF_SWISS) as u32,
            face.as_ptr(),
        )
    }
}

const FMT: u32 = DT_SINGLELINE | DT_NOPREFIX | DT_RTLREADING;

/// The space between the two columns, the thin line in its middle
fn between(k: Look) -> i32 {
    (20 * k.dpi / 96) as i32
}

/// The width and height of a column's lines (an empty one takes no room); the Hebrew date itself is a little bolder
fn column(l: &[String; 2], k: Look, heb: bool) -> (i32, i32) {
    unsafe {
        let dc = CreateCompatibleDC(null_mut());
        let (mut wmax, mut hsum) = (0, 0);
        for (i, l) in l.iter().enumerate().filter(|(_, l)| !l.is_empty()) {
            let f = font(k, heb && i == 1);
            let old = SelectObject(dc, f as HGDIOBJ);
            let t: Vec<u16> = l.encode_utf16().collect();
            let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            DrawTextW(dc, t.as_ptr(), t.len() as i32, &mut r, FMT | DT_CALCRECT);
            wmax = wmax.max(r.right - r.left);
            hsum += r.bottom - r.top;
            SelectObject(dc, old);
            DeleteObject(f as HGDIOBJ);
        }
        DeleteDC(dc);
        (wmax, hsum)
    }
}

/// The width and height of the whole text
fn measure(l: &Lines, k: Look) -> (i32, i32) {
    let (a, b) = (column(&l.heb, k, true), column(&l.clock, k, false));
    (a.0 + if b.0 > 0 { b.0 + between(k) } else { 0 }, a.1.max(b.1))
}

/// Draw the lines into the window: white letters on black give each pixel's cover, which becomes the alpha of the
/// theme's colour (grey smoothing, which keeps its edges right on any background)
#[allow(clippy::too_many_arguments)]
fn paint(hwnd: HWND, x: i32, y: i32, wdt: i32, hgt: i32, k: Look, dark: bool, halo: bool, align: u32, clock_left: bool, text: &Text) -> bool {
    if wdt <= 0 || hgt <= 0 {
        return false;
    }
    unsafe {
        let screen = GetDC(null_mut());
        let dc = CreateCompatibleDC(screen);
        let mut bi: BITMAPINFO = std::mem::zeroed();
        bi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        bi.bmiHeader.biWidth = wdt;
        bi.bmiHeader.biHeight = -hgt; // top-down
        bi.bmiHeader.biPlanes = 1;
        bi.bmiHeader.biBitCount = 32;
        bi.bmiHeader.biCompression = BI_RGB;
        let mut bits: *mut core::ffi::c_void = null_mut();
        let bmp = CreateDIBSection(dc, &bi, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        if bmp.is_null() || bits.is_null() {
            DeleteDC(dc);
            ReleaseDC(null_mut(), screen);
            return false;
        }
        let oldb = SelectObject(dc, bmp as HGDIOBJ);
        SetBkMode(dc, TRANSPARENT as i32);
        SetTextColor(dc, 0x00FF_FFFF);
        // the Hebrew date, and at its outer side (the clock's end of the taskbar) the hour and the civil date
        let pad = (6 * k.dpi / 96) as i32;
        let clock_w = column(&text.lines.clock, k, false).0;
        let split = if clock_w == 0 { 0 } else { clock_w + between(k) };
        let (heb, clock) = if clock_left { ((pad + split, wdt - pad), (pad, pad + clock_w)) } else { ((pad, wdt - pad - split), (wdt - pad - clock_w, wdt - pad)) };
        for (l, (x0, x1), bold, align) in [(&text.lines.heb, heb, true, align), (&text.lines.clock, clock, false, DT_CENTER)] {
            let mut top = (hgt - column(l, k, bold).1) / 2;
            for (i, l) in l.iter().enumerate().filter(|(_, l)| !l.is_empty()) {
                let f = font(k, bold && i == 1);
                let old = SelectObject(dc, f as HGDIOBJ);
                let t: Vec<u16> = l.encode_utf16().collect();
                let mut m = RECT { left: 0, top: 0, right: 0, bottom: 0 };
                DrawTextW(dc, t.as_ptr(), t.len() as i32, &mut m, FMT | DT_CALCRECT);
                let lh = m.bottom - m.top;
                let mut r = RECT { left: x0, top, right: x1, bottom: top + lh };
                DrawTextW(dc, t.as_ptr(), t.len() as i32, &mut r, FMT | align);
                top += lh;
                SelectObject(dc, old);
                DeleteObject(f as HGDIOBJ);
            }
        }
        GdiFlush();
        // white letters on black → the cover of each pixel → the letters' colour with that alpha (premultiplied);
        // the rest alpha 1, so a click anywhere on the text's box reaches the window
        let (cr, cg, cb) = if dark { (255u32, 255u32, 255u32) } else { (28u32, 28u32, 28u32) };
        let (hr, hg, hb) = if dark { (0u32, 0u32, 0u32) } else { (255u32, 255u32, 255u32) };
        // the colour the user chose for the Hebrew date, in a shade that reads well on this taskbar
        let own = match (text.ink.as_str(), dark) {
            ("gold", true) => (240u32, 207u32, 159u32),
            ("gold", false) => (122u32, 80u32, 28u32),
            ("teal", true) => (140u32, 214u32, 234u32),
            ("teal", false) => (0u32, 88u32, 115u32),
            _ => (cr, cg, cb),
        };
        let px = std::slice::from_raw_parts_mut(bits as *mut u32, (wdt * hgt) as usize);
        // the thin line between the columns
        if clock_w > 0 {
            let at = if clock_left { heb.0 - between(k) / 2 } else { heb.1 + between(k) / 2 };
            for y in hgt / 4..hgt - hgt / 4 {
                px[(y * wdt + at.clamp(0, wdt - 1)) as usize] = 0x0060_6060;
            }
        }
        let cov: Vec<u32> = px.iter().map(|p| ((p >> 8) & 0xFF).max((p >> 16) & 0xFF).max(p & 0xFF)).collect();
        // the halo: the letters' cover spread by about two pixels (at the screen's scale) and softened
        let hal = if halo { spread(&cov, wdt as usize, hgt as usize, ((k.dpi as f32 / 96.0) * 2.0).round().max(2.0) as usize) } else { vec![] };
        for (i, p) in px.iter_mut().enumerate() {
            let c = cov[i];
            let at = i as i32 % wdt;
            let (cr, cg, cb) = if at >= heb.0 && at < heb.1 { own } else { (cr, cg, cb) };
            // letters over the halo, premultiplied: the halo nearly opaque close to the letters (88%), fading out, and only where the letters are not
            let h = if halo { (hal[i] * 2).min(255) * 88 / 100 * (255 - c) / 255 } else { 0 };
            let a = (c + h).clamp(1, 255);
            let r = (cr * c + hr * h) / 255;
            let g = (cg * c + hg * h) / 255;
            let b = (cb * c + hb * h) / 255;
            *p = (a << 24) | (r.min(a) << 16) | (g.min(a) << 8) | b.min(a);
        }
        let dst = POINT { x, y };
        let size = SIZE { cx: wdt, cy: hgt };
        let src = POINT { x: 0, y: 0 };
        let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8 };
        let ok = UpdateLayeredWindow(hwnd, screen, &dst, &size, dc, &src, 0, &blend, ULW_ALPHA) != 0;
        SelectObject(dc, oldb);
        DeleteObject(bmp as HGDIOBJ);
        DeleteDC(dc);
        ReleaseDC(null_mut(), screen);
        ok
    }
}

/// Another window came to the front: when it is the taskbar (clicked), it now covers the text, and a program may have
/// gone full screen; so look again in a moment instead of at the next tick
unsafe extern "system" fn front(_h: HWINEVENTHOOK, _ev: u32, _w: HWND, _obj: i32, _child: i32, _thread: u32, _time: u32) {
    if let Some(hwnd) = ST.with(|s| s.borrow().as_ref().map(|st| st.hwnd)) {
        // in front of the taskbar at once, so the text does not blink when it is clicked; and again when Windows is done
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
        SetTimer(hwnd, TIMER_SOON, 120, None);
    }
}

/// The cover spread by r pixels (the largest around), then averaged over the same square: a soft edge
fn spread(cov: &[u32], w: usize, h: usize, r: usize) -> Vec<u32> {
    let pass = |src: &[u32], max: bool, horiz: bool| -> Vec<u32> {
        let mut out = vec![0u32; src.len()];
        for y in 0..h {
            for x in 0..w {
                let (lo, hi, at, step) = if horiz { (x.saturating_sub(r), (x + r).min(w - 1), y * w, 1) } else { (y.saturating_sub(r), (y + r).min(h - 1), x, w) };
                let mut acc = 0u32;
                for k in lo..=hi {
                    let v = src[at + k * step];
                    acc = if max { acc.max(v) } else { acc + v };
                }
                out[y * w + x] = if max { acc } else { acc / (hi - lo + 1) as u32 };
            }
        }
        out
    };
    let a = pass(cov, true, true);
    let b = pass(&a, true, false);
    let c = pass(&b, false, true);
    pass(&c, false, false)
}

fn act(a: Act) {
    if let Some(f) = ON_ACT.get() {
        f(a);
    }
}

unsafe extern "system" fn proc_(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_TIMER if wp == TIMER || wp == TIMER_SOON => {
            if wp == TIMER_SOON {
                KillTimer(hwnd, TIMER_SOON);
            }
            refresh();
            0
        }
        // never take the focus from the program the user works in
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        WM_LBUTTONUP => {
            act(Act::Open);
            0
        }
        WM_RBUTTONUP => {
            let menu = CreatePopupMenu();
            let open = w("פתיחת לוח השנה");
            let hide = w("הסתרת התאריך משורת המשימות");
            AppendMenuW(menu, MF_STRING, CMD_OPEN, open.as_ptr());
            AppendMenuW(menu, MF_STRING, CMD_HIDE, hide.as_ptr());
            let mut pt = POINT { x: 0, y: 0 };
            GetCursorPos(&mut pt);
            // the menu closes when the user clicks elsewhere only if its window is in front
            SetForegroundWindow(hwnd);
            let cmd = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_LAYOUTRTL, pt.x, pt.y, 0, hwnd, null_mut());
            PostMessageW(hwnd, WM_NULL, 0, 0);
            DestroyMenu(menu);
            match cmd as usize {
                CMD_OPEN => act(Act::Open),
                CMD_HIDE => act(Act::Hide),
                _ => {}
            }
            0
        }
        // Windows changed its theme, its scale or the screens: drawn again at once
        WM_SETTINGCHANGE | WM_DISPLAYCHANGE | WM_DPICHANGED => {
            ST.with(|s| {
                if let Some(st) = s.borrow_mut().as_mut() {
                    st.drawn = None;
                }
            });
            refresh();
            0
        }
        _ => DefWindowProcW(hwnd, msg, wp, lp),
    }
}
