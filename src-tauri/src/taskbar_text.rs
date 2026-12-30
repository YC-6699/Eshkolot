// The Hebrew date as TEXT beside the taskbar's clock (the owner's choice, Dec 2026: the icon, the text, or both — the
// setting `S.cal.trayStyle`). No web view: a small layered window that the taskbar owns, so it is always in front of
// it and never blinks when the taskbar is clicked, that never takes the focus and is not in the taskbar or in
// Alt+Tab; two lines in the program's own letters, drawn by the engine (`barline::bar_picture`: Windows' older
// drawing of text left small Hebrew letters rough), in the colour of the taskbar's theme (light or dark), smoothed
// by their own alpha so they sit on the taskbar's colour or picture. A timer every 1.5 s keeps it beside the clock (the taskbar moved, the screen or its scale changed, the
// theme changed) and hides it while the taskbar is hidden or a program fills the whole screen (a video, a
// presentation). It stands inside the taskbar on the side the user chose (the owner's choice, Dec 2026: left or
// right; on the clock's side it is beside the notification area, on the other side in the screen's corner, or beside the button that stands there, as the weather does), and only
// in free room: a thread of its own asks Windows (UI Automation) where the taskbar's own buttons begin and end and
// where the notification area is (`ROOM`; `barline::bar_room` — on a right-to-left Windows 11 it is at the left end,
// and the old window of the notification area says nothing true of it); when the chosen side has no room it takes the other side, and only when neither has it stands above the
// clock, never over a button. Above the clock it sits on the desktop's picture, so its letters get a soft halo in
// the opposite colour, readable on any wallpaper. A left click opens the calendar, a
// right click its menu.
// Everything here runs on the helper's main thread, whose message loop (Tauri's) serves this window too.
#![cfg(windows)]

use okcore::hcal::barline::{self, Lines};
use okcore::hcal::paint::Align;
use std::cell::RefCell;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU8, Ordering};
use std::sync::{Mutex, OnceLock};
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

/// What is written and how large
#[derive(Clone, PartialEq)]
pub struct Text {
    pub lines: Lines,
    /// small | normal | large
    pub size: String,
}

/// The size of the letters in tenths of a point and the taskbar's scale
#[derive(Clone, Copy)]
struct Look {
    pt: i32,
    dpi: u32,
}

impl Look {
    fn pt(self) -> f32 {
        self.pt as f32 / 10.0
    }
    fn k(self) -> f32 {
        self.dpi as f32 / 96.0
    }
}

static ON_ACT: OnceLock<Box<dyn Fn(Act) + Send + Sync>> = OnceLock::new();

/// The helper says once what its clicks do
pub fn on_act(f: impl Fn(Act) + Send + Sync + 'static) {
    let _ = ON_ACT.set(Box::new(f));
}

/// (x, y, w, h, dpi, dark, text, halo, align, the text's own width, the colour under it when it covers Windows' clock)
type Drawn = (i32, i32, i32, i32, u32, bool, Text, bool, Align, i32, Option<(u8, u8, u8)>);

struct State {
    hwnd: HWND,
    text: Text,
    pos: Pos,
    /// the text stands exactly where Windows' clock is, over it (`win_clock::space_reserve`)
    over: bool,
    /// the taskbar's colour beside the clock: the one in use, and the last one seen (taken only when seen twice)
    back: Option<(u8, u8, u8)>,
    back_seen: Option<(u8, u8, u8)>,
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

/// Where the taskbar's own buttons are: state 0 = not looked yet, 1 = known (`FREE`: what is free of them),
/// 2 = Windows did not say, several times one after the other (then the text stands above the clock)
static ROOM: AtomicU8 = AtomicU8::new(0);
static FREE: Mutex<Option<barline::BarRoom>> = Mutex::new(None);
/// looks with no answer (the taskbar being made anew, a busy moment) before the text leaves its place for them
const NO_ANSWER: u32 = 4;
/// the notification area as the buttons themselves tell of it (`TRAY_ON`), its left and right ends
static TRAY_ON: AtomicBool = AtomicBool::new(false);
static TRAY_L: AtomicI32 = AtomicI32::new(0);
static TRAY_R: AtomicI32 = AtomicI32::new(0);
/// the button of Windows' clock, looked for only while the text stands over it (`OVER_WANT`): known by the invisible
/// letters our format gives its name
static OVER_WANT: AtomicBool = AtomicBool::new(false);
static CLOCK_ON: AtomicBool = AtomicBool::new(false);
static CLOCK_L: AtomicI32 = AtomicI32::new(0);
static CLOCK_R: AtomicI32 = AtomicI32::new(0);
/// where what Windows said of the taskbar is noted (`<data>/calendar/taskbar-room.txt`), to see why the text stands where it does
static NOTE: OnceLock<std::path::PathBuf> = OnceLock::new();

/// The helper says once where the note of the taskbar's parts is kept
pub fn note_at(dir: &std::path::Path) {
    let _ = NOTE.set(dir.join("taskbar-room.txt"));
}
/// the thread looks only while the text is shown inside the taskbar
static ROOM_WANT: AtomicBool = AtomicBool::new(false);
/// where the text last stood inside the taskbar
static LAST_X: AtomicI32 = AtomicI32::new(0);
static ROOM_THREAD: OnceLock<()> = OnceLock::new();

fn room_thread() {
    ROOM_THREAD.get_or_init(|| {
        let _ = std::thread::Builder::new().name("taskbar-room".into()).spawn(|| {
            let ua = room::Ua::new();
            let mut last = String::new();
            let mut misses = 0;
            loop {
                if ROOM_WANT.load(Ordering::Relaxed) {
                    match ua.as_ref().and_then(|u| u.ends()) {
                        Some((found, note)) => {
                            let room = &found.room;
                            misses = 0;
                            if let Ok(mut f) = FREE.lock() {
                                *f = Some(room.clone());
                            }
                            if let Some(t) = room.tray {
                                TRAY_L.store(t.0, Ordering::Relaxed);
                                TRAY_R.store(t.1, Ordering::Relaxed);
                            }
                            TRAY_ON.store(room.tray.is_some(), Ordering::Relaxed);
                            if let Some(c) = found.clock {
                                CLOCK_L.store(c.0, Ordering::Relaxed);
                                CLOCK_R.store(c.1, Ordering::Relaxed);
                            }
                            CLOCK_ON.store(found.clock.is_some(), Ordering::Relaxed);
                            ROOM.store(1, Ordering::Relaxed);
                            // written only when something changed
                            if last != note {
                                if let Some(p) = NOTE.get() {
                                    let _ = std::fs::write(p, &note);
                                }
                                last = note;
                            }
                        }
                        None => {
                            misses += 1;
                            if misses == NO_ANSWER {
                                ROOM.store(2, Ordering::Relaxed);
                                last = "Windows did not say where the taskbar's buttons are\n".into();
                                if let Some(p) = NOTE.get() {
                                    let _ = std::fs::write(p, &last);
                                }
                            }
                        }
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(1500));
            }
        });
    });
}

/// UI Automation: the taskbar's buttons (Start, search, the programs…) as Windows reports them, Windows 10 and 11 alike
mod room {
    use okcore::hcal::barline::{bar_room, BarButton, BarRoom};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
    use windows::Win32::System::Variant::VARIANT;
    use windows::Win32::UI::Accessibility::{CUIAutomation, IUIAutomation, TreeScope_Descendants, UIA_ButtonControlTypeId, UIA_ControlTypePropertyId};

    pub struct Ua(IUIAutomation);

    /// What was found: the room, and the button of Windows' clock (its left and right ends) when it is looked for
    pub struct Found {
        pub room: BarRoom,
        pub clock: Option<(i32, i32)>,
    }

    impl Ua {
        pub fn new() -> Option<Ua> {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok().map(Ua)
            }
        }
        /// Where the notification area is and what is free of the taskbar's buttons (`barline::bar_room`), and a
        /// note of all that Windows said: every button's ends, class and id (never its name)
        pub fn ends(&self) -> Option<(Found, String)> {
            let (bar, t, n) = super::bar_rects()?;
            unsafe {
                let el = self.0.ElementFromHandle(HWND(bar as _)).ok()?;
                let cond = self.0.CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(UIA_ButtonControlTypeId.0)).ok()?;
                let all = el.FindAll(TreeScope_Descendants, &cond).ok()?;
                let mut buttons = vec![];
                let want_clock = super::OVER_WANT.load(std::sync::atomic::Ordering::Relaxed);
                // the clock's button: one whose name has our invisible letters, of the clock's class when Windows still calls it so
                let mut clock: Option<((i32, i32), bool)> = None;
                let mut note = format!("taskbar {} {} {} {}\nold notification window {} {} {} {}\n", t.left, t.top, t.right, t.bottom, n.left, n.top, n.right, n.bottom);
                for i in 0..all.Length().ok()? {
                    let Ok(e) = all.GetElement(i) else { continue };
                    let Ok(b) = e.CurrentBoundingRectangle() else { continue };
                    if b.right - b.left < 2 || b.bottom - b.top < 2 || b.bottom <= t.top || b.top >= t.bottom {
                        continue;
                    }
                    let class = e.CurrentClassName().map(|s| s.to_string()).unwrap_or_default();
                    let id = e.CurrentAutomationId().map(|s| s.to_string()).unwrap_or_default();
                    note.push_str(&format!("button {} {} | {class} | {id}\n", b.left, b.right));
                    if want_clock && clock.is_none_or(|c| !c.1) && e.CurrentName().is_ok_and(|n| n.to_string().contains(crate::win_clock::FILLER)) {
                        clock = Some(((b.left, b.right), class.starts_with("SystemTray.OmniButton")));
                        note.push_str("  (Windows' clock)\n");
                    }
                    buttons.push(BarButton { left: b.left, right: b.right, tray: class.contains("SystemTray") || id.contains("SystemTray"), start: id == "StartButton" });
                }
                let room = bar_room(&buttons, (t.left, t.right), Some((n.left, n.right)), t.bottom - t.top);
                note.push_str(&format!("{room:?}\n"));
                Some((Found { room, clock: clock.map(|c| c.0) }, note))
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
pub fn show(text: Text, pos: Pos, over: bool) {
    let exists = ST.with(|s| s.borrow().is_some());
    if !exists {
        let Some(hwnd) = create() else { return };
        let hook = unsafe { SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, null_mut(), Some(front), 0, 0, WINEVENT_OUTOFCONTEXT) };
        ST.with(|s| *s.borrow_mut() = Some(State { hwnd, text, pos, over, back: None, back_seen: None, drawn: None, hidden: true, moves: (null_mut(), null_mut()), side: None, hook }));
        unsafe {
            SetTimer(hwnd, TIMER, 1500, None);
        }
    } else {
        ST.with(|s| {
            if let Some(st) = s.borrow_mut().as_mut() {
                st.text = text;
                st.over = over;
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
    OVER_WANT.store(false, Ordering::Relaxed);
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
    let Some((hwnd, text, pos, drawn, hidden, over)) = ST.with(|s| s.borrow().as_ref().map(|st| (st.hwnd, st.text.clone(), st.pos, st.drawn.clone(), st.hidden, st.over))) else { return };
    unsafe {
        let Some((bar, t, mut n)) = bar_rects() else {
            set_hidden(hwnd, true, hidden);
            return;
        };
        // the taskbar was made anew (Explorer restarted) and took the window it owned with it
        if IsWindow(hwnd) == 0 {
            let Some(new) = create() else { return };
            SetTimer(new, TIMER, 1500, None);
            ST.with(|s| {
                if let Some(st) = s.borrow_mut().as_mut() {
                    st.hwnd = new;
                    st.drawn = None;
                    st.hidden = true;
                }
            });
            return refresh();
        }
        // owned by the taskbar: Windows keeps a window in front of its owner, so a click on the taskbar never covers it
        if GetWindowLongPtrW(hwnd, GWLP_HWNDPARENT) != bar as isize {
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, bar as isize);
        }
        // the notification area where the buttons themselves say it is
        if TRAY_ON.load(Ordering::Relaxed) && ROOM.load(Ordering::Relaxed) == 1 {
            n.left = TRAY_L.load(Ordering::Relaxed);
            n.right = TRAY_R.load(Ordering::Relaxed);
        }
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
        let pad = (barline::BAR_PAD * look.k()) as i32;
        let gap = (4 * dpi / 96) as i32;
        let (mut wdt, mut hgt) = (tw + 2 * pad, th + pad);
        let notify_right = (n.left + n.right) / 2 > (t.left + t.right) / 2;
        let (mut x, mut y);
        // inside the taskbar, on the chosen side and only where it is free of buttons; else the other side; else above
        let mut halo = true;
        let mut at: Option<(i32, bool)> = None;
        // over Windows' clock: (its left end, its width), once it is as wide as the text
        let mut cover: Option<(i32, i32)> = None;
        OVER_WANT.store(over && horizontal, Ordering::Relaxed);
        if horizontal {
            room_thread();
            ROOM_WANT.store(true, Ordering::Relaxed);
            if over {
                let clock = (CLOCK_ON.load(Ordering::Relaxed) && ROOM.load(Ordering::Relaxed) == 1).then(|| (CLOCK_L.load(Ordering::Relaxed), CLOCK_R.load(Ordering::Relaxed)));
                let cw = clock.map_or(0, |c| c.1 - c.0);
                crate::win_clock::space_reserve(wdt, cw, dpi);
                cover = clock.filter(|_| cw >= wdt).map(|c| (c.0, cw));
            }
            match ROOM.load(Ordering::Relaxed) {
                0 => {
                    // the first look takes a moment: nothing is drawn over a button meanwhile
                    set_hidden(hwnd, true, hidden);
                    return;
                }
                1 => {
                    let room = FREE.lock().ok().and_then(|f| f.clone());
                    // where the text would stand on a side, if it fits there: (where, on the right side)
                    let side = |right: bool| -> Option<(i32, bool)> { room.as_ref()?.place(wdt, gap, right).map(|x| (x, right)) };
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
        // the lines centred one over the other, on either side (the owner's wish, Dec 28 2026)
        let align = Align::Mid;
        let inner = wdt;
        let mut back = None;
        if let Some((cl, cw)) = cover {
            // the whole of the clock's button is covered, the text in its middle, on the taskbar's own colour
            back = Some(back_colour(bar, &t, cl, cl + cw, dark));
            wdt = cw;
            hgt = t.bottom - t.top;
            x = cl;
            y = t.top;
            halo = false;
        } else if let Some((ax, _)) = at {
            hgt = t.bottom - t.top;
            LAST_X.store(ax, Ordering::Relaxed);
            x = ax;
            y = t.top;
            halo = false;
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
        let key = (x, y, wdt, hgt, dpi, dark, text.clone(), halo, align, inner, back);
        if drawn.as_ref() != Some(&key) && paint(hwnd, (x, y, wdt, hgt), inner, back, look, dark, halo, align, !at.map_or(notify_right, |a| a.1), &text) {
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

/// The taskbar's colour as it is seen beside Windows' clock (transparency and the desktop's picture change it, so it
/// cannot be known ahead): a few pixels just outside the clock's two ends, near the taskbar's top and bottom, only
/// where the taskbar itself is what is seen there; the middle value of each channel, so a lit icon does not count.
/// A new colour is taken only when it was seen twice (the mouse passing over the icon beside the clock lights it).
fn back_colour(bar: HWND, t: &RECT, cl: i32, cr: i32, dark: bool) -> (u8, u8, u8) {
    let seen = unsafe { sample(bar, t, cl, cr) };
    ST.with(|s| {
        let mut b = s.borrow_mut();
        let usual = if dark { (0x1c, 0x1c, 0x1c) } else { (0xee, 0xee, 0xee) };
        let Some(st) = b.as_mut() else { return usual };
        if let Some(c) = seen {
            if st.back.is_none() || st.back_seen == Some(c) {
                st.back = Some(c);
            }
            st.back_seen = Some(c);
        }
        st.back.unwrap_or(usual)
    })
}

unsafe fn sample(bar: HWND, t: &RECT, cl: i32, cr: i32) -> Option<(u8, u8, u8)> {
    let h = t.bottom - t.top;
    if h < 12 {
        return None;
    }
    let screen = GetDC(null_mut());
    let dc = CreateCompatibleDC(screen);
    let bmp = CreateCompatibleBitmap(screen, 1, h);
    let old = SelectObject(dc, bmp as HGDIOBJ);
    let mut got: Vec<u32> = vec![];
    for x in [cl - 3, cr + 3] {
        if x < t.left || x >= t.right || BitBlt(dc, 0, 0, 1, h, screen, x, t.top, SRCCOPY) == 0 {
            continue;
        }
        for y in [t.top + 3, t.top + 5, t.bottom - 5, t.bottom - 3] {
            // a pixel of the taskbar itself, not of a window over it
            if GetAncestor(WindowFromPoint(POINT { x, y }), GA_ROOT) != bar {
                continue;
            }
            let p = GetPixel(dc, 0, y - t.top);
            if p != CLR_INVALID {
                got.push(p);
            }
        }
    }
    SelectObject(dc, old);
    DeleteObject(bmp as HGDIOBJ);
    DeleteDC(dc);
    ReleaseDC(null_mut(), screen);
    if got.len() < 3 {
        return None;
    }
    let mid = |shift: u32| {
        let mut v: Vec<u8> = got.iter().map(|p| (p >> shift) as u8).collect();
        v.sort_unstable();
        v[v.len() / 2]
    };
    // a COLORREF: red lowest
    Some((mid(0), mid(8), mid(16)))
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

/// The width and height of the whole text
fn measure(l: &Lines, k: Look) -> (i32, i32) {
    barline::bar_measure(l, k.pt(), k.k())
}

/// Draw the lines into the window: the engine gives each pixel's cover by the letters, which becomes the alpha of
/// the theme's colour (grey smoothing, which keeps its edges right on any background)
#[allow(clippy::too_many_arguments)]
fn paint(hwnd: HWND, (x, y, wdt, hgt): (i32, i32, i32, i32), inner: i32, back: Option<(u8, u8, u8)>, k: Look, dark: bool, halo: bool, align: Align, clock_left: bool, text: &Text) -> bool {
    if wdt <= 0 || hgt <= 0 {
        return false;
    }
    // the text in a box of its own width, in the middle of the window (wider only when it covers Windows' clock)
    let inner = inner.clamp(1, wdt);
    let off = ((wdt - inner) / 2) as usize;
    let pic = barline::bar_picture(&text.lines, k.pt(), k.k(), inner as usize, hgt as usize, align, clock_left);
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
        // the letters' colour with their cover as its alpha (premultiplied); the rest alpha 1, so a click anywhere
        // on the text's box reaches the window
        let (cr, cg, cb) = if dark { (255u32, 255u32, 255u32) } else { (28u32, 28u32, 28u32) };
        let (hr, hg, hb) = if dark { (0u32, 0u32, 0u32) } else { (255u32, 255u32, 255u32) };
        let px = std::slice::from_raw_parts_mut(bits as *mut u32, (wdt * hgt) as usize);
        let mut cov = vec![0u32; (wdt * hgt) as usize];
        for (row, line) in pic.cov.chunks(inner as usize).enumerate() {
            let at = row * wdt as usize + off;
            for (d, c) in cov[at..at + inner as usize].iter_mut().zip(line) {
                *d = *c as u32;
            }
        }
        // the halo: the letters' cover spread by about two pixels (at the screen's scale) and softened
        let hal = if halo { spread(&cov, wdt as usize, hgt as usize, (k.k() * 2.0).round().max(2.0) as usize) } else { vec![] };
        for (i, p) in px.iter_mut().enumerate() {
            let c = cov[i];
            if let Some((br, bg, bb)) = back {
                // over Windows' clock: opaque, the letters on the taskbar's colour
                let mix = |f: u32, b: u8| (f * c + b as u32 * (255 - c)) / 255;
                *p = (255 << 24) | (mix(cr, br) << 16) | (mix(cg, bg) << 8) | mix(cb, bb);
                continue;
            }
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
