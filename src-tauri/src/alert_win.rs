// The reminder's card, before a time of the day (the calendar's settings, "תזכורות"): a small window of our own in the
// corner by Windows' clock. What it says, its picture and its buttons are the engine's (okcore::hcal::alerts); here is
// the window alone. It never takes the focus — the user goes on typing —, and goes by itself a minute after the time.
// Everything runs on the date helper's main thread, as the small calendar does (cal_flyout.rs).
#![cfg(windows)]

use okcore::hcal::alerts::{Card, Hit, Note, W};
use std::cell::RefCell;
use std::ptr::null_mut;
use std::sync::OnceLock;
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_ALIAS, SND_ASYNC, SND_NODEFAULT};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

struct St {
    hwnd: HWND,
    card: Card,
    dpi: u32,
    /// Windows 11 rounds the window and draws its border; on Windows 10 the border is ours
    rounded: bool,
    tracking: bool,
    /// when it goes by itself
    until: i64,
}

thread_local! {
    static ST: RefCell<Option<St>> = const { RefCell::new(None) };
}

/// the user asked to be told again: at that moment, the same notes
type Again = Box<dyn Fn(Vec<Note>, i64) + Send + Sync>;
static ON_AGAIN: OnceLock<Again> = OnceLock::new();
pub fn on_again(f: impl Fn(Vec<Note>, i64) + Send + Sync + 'static) {
    let _ = ON_AGAIN.set(Box::new(f));
}

/// the user read a card with days of his own on it: their keys, never told again
type Done = Box<dyn Fn(Vec<String>) + Send + Sync>;
static ON_DONE: OnceLock<Done> = OnceLock::new();
pub fn on_done(f: impl Fn(Vec<String>) + Send + Sync + 'static) {
    let _ = ON_DONE.set(Box::new(f));
}

/// days of the user's own that left the card unread (pushed out by newer ones, or the card was put away for Shabbat):
/// their keys, to be told again
type Gone = Box<dyn Fn(Vec<String>) + Send + Sync>;
static ON_GONE: OnceLock<Gone> = OnceLock::new();
pub fn on_gone(f: impl Fn(Vec<String>) + Send + Sync + 'static) {
    let _ = ON_GONE.set(Box::new(f));
}
fn gone(keys: Vec<String>) {
    if let (false, Some(f)) = (keys.is_empty(), ON_GONE.get()) {
        f(keys);
    }
}

/// Shabbat or a festival came in: a card still there goes, and its days are told again afterwards
pub fn rest() {
    if let Some(card) = close() {
        gone(card.keys());
    }
}

/// the most reminders one card shows; the ones that wait there longest go first
const MOST: usize = 4;

fn now() -> i64 {
    chrono::Local::now().timestamp_millis()
}

/// A reminder came: its card, or a row more in the card that is there
pub fn show(notes: Vec<Note>) {
    let sound = notes.iter().any(|n| n.sound);
    let there = with_st(|st| {
        let out = st.card.add(&notes, MOST);
        st.until = st.card.until(now());
        (st.hwnd, out)
    });
    let hwnd = match there {
        Some((h, out)) => {
            gone(out);
            h
        }
        None => {
            let Some(hwnd) = create() else { return };
            let dpi = unsafe { GetDpiForWindow(hwnd) }.max(96);
            let pref: u32 = DWMWCP_ROUND as u32;
            let rounded = unsafe { DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE as u32, &pref as *const u32 as *const _, 4) } == 0;
            let card = Card { notes, dark: crate::taskbar_text::dark_taskbar(), hover: Hit::None, hm: crate::cal_flyout::hm };
            let until = card.until(now());
            ST.with(|s| *s.borrow_mut() = Some(St { hwnd, card, dpi, rounded, tracking: false, until }));
            hwnd
        }
    };
    place();
    unsafe {
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        InvalidateRect(hwnd, null_mut(), 0);
        timer(hwnd);
        if sound {
            let name = w("SystemNotification");
            PlaySoundW(name.as_ptr(), null_mut(), SND_ALIAS | SND_ASYNC | SND_NODEFAULT);
        }
    }
}

/// The minutes left are written again, and the card goes when its time is over: only while a time of the day is on
/// it. A card of the user's own days alone stays as it is until it is read, for days maybe, and nothing runs for it.
fn timer(hwnd: HWND) {
    unsafe {
        if with_st(|st| st.card.moves()) == Some(true) {
            SetTimer(hwnd, 1, 2000, None);
        } else {
            KillTimer(hwnd, 1);
        }
    }
}

fn close() -> Option<Card> {
    let st = ST.with(|s| s.borrow_mut().take())?;
    unsafe {
        DestroyWindow(st.hwnd);
    }
    Some(st.card)
}

fn create() -> Option<HWND> {
    unsafe {
        let inst = GetModuleHandleW(null_mut());
        let class = w("EshkolotHebrewCalendarAlert");
        let mut wc: WNDCLASSW = std::mem::zeroed();
        wc.style = CS_DROPSHADOW;
        wc.lpfnWndProc = Some(proc_);
        wc.hInstance = inst;
        wc.hCursor = LoadCursorW(null_mut(), IDC_ARROW);
        wc.lpszClassName = class.as_ptr();
        RegisterClassW(&wc); // a second registration fails harmlessly
        let title = w("תזכורת");
        let h = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE, class.as_ptr(), title.as_ptr(), WS_POPUP, 0, 0, 1, 1, null_mut(), null_mut(), inst, null_mut());
        (!h.is_null()).then_some(h)
    }
}

/// In the corner of the screen of the taskbar, on the side its clock is on
fn place() {
    with_st(|st| unsafe {
        let k = st.dpi as f32 / 96.0;
        let (wd, ht) = ((W * k).round() as i32, (st.card.height() * k).round() as i32);
        let bar = FindWindowW(w("Shell_TrayWnd").as_ptr(), null_mut());
        let mon = MonitorFromWindow(bar, MONITOR_DEFAULTTOPRIMARY);
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        GetMonitorInfoW(mon, &mut mi);
        let (wa, mo) = (mi.rcWork, mi.rcMonitor);
        let mut clock = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        let area = if bar.is_null() { null_mut() } else { FindWindowExW(bar, null_mut(), w("TrayNotifyWnd").as_ptr(), null_mut()) };
        let known = !area.is_null() && GetWindowRect(area, &mut clock) != 0 && clock.right > clock.left;
        let left = known && (clock.left + clock.right) / 2 < (mo.left + mo.right) / 2;
        let gap = (12.0 * k) as i32;
        let x = if left { wa.left + gap } else { wa.right - wd - gap };
        let y = if wa.top > mo.top && wa.bottom == mo.bottom { wa.top + gap } else { wa.bottom - ht - gap };
        SetWindowPos(st.hwnd, HWND_TOPMOST, x, y, wd, ht, SWP_NOACTIVATE);
    });
}

fn with_st<R>(f: impl FnOnce(&mut St) -> R) -> Option<R> {
    ST.with(|s| s.borrow_mut().as_mut().map(f))
}

fn hit_at(lp: LPARAM) -> Hit {
    let x = (lp & 0xffff) as u16 as i16 as f32;
    let y = ((lp >> 16) & 0xffff) as u16 as i16 as f32;
    with_st(|st| {
        let k = st.dpi as f32 / 96.0;
        st.card.hit(x / k, y / k, now())
    })
    .unwrap_or_default()
}

fn hover(hwnd: HWND, h: Hit) {
    if with_st(|st| std::mem::replace(&mut st.card.hover, h) != h) == Some(true) {
        unsafe {
            InvalidateRect(hwnd, null_mut(), 0);
        }
    }
}

unsafe extern "system" fn proc_(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_PAINT => {
            let pic = with_st(|st| {
                let mut c = st.card.draw(st.dpi as f32 / 96.0, now());
                if !st.rounded {
                    c.frame(if st.card.dark { 0x454b50 } else { 0xb9c2c8 });
                }
                c
            });
            crate::cal_flyout::put(hwnd, pic);
            0
        }
        WM_ERASEBKGND => 1,
        // a click on it leaves the focus where it was
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        WM_TIMER => {
            if with_st(|st| now() >= st.until) == Some(true) {
                close();
            } else if with_st(|st| st.card.tidy(now())) == Some(true) {
                // a time of the day beside one of the user's own days is over: the card is smaller
                place();
                InvalidateRect(hwnd, null_mut(), 0);
                timer(hwnd);
            } else {
                InvalidateRect(hwnd, null_mut(), 0);
            }
            0
        }
        WM_MOUSEMOVE => {
            with_st(|st| {
                if !st.tracking {
                    let mut t = TRACKMOUSEEVENT { cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: hwnd, dwHoverTime: 0 };
                    TrackMouseEvent(&mut t);
                    st.tracking = true;
                }
            });
            hover(hwnd, hit_at(lp));
            0
        }
        crate::cal_flyout::WM_MOUSELEAVE_ => {
            with_st(|st| st.tracking = false);
            hover(hwnd, Hit::None);
            0
        }
        WM_SETCURSOR if (lp & 0xffff) as u32 == HTCLIENT => {
            let on = with_st(|st| st.card.hover != Hit::None).unwrap_or(false);
            SetCursor(LoadCursorW(null_mut(), if on { IDC_HAND } else { IDC_ARROW }));
            1
        }
        WM_LBUTTONUP => {
            match hit_at(lp) {
                Hit::None => {}
                Hit::Done => {
                    if let Some((card, f)) = close().zip(ON_DONE.get()) {
                        let keys = card.keys();
                        if !keys.is_empty() {
                            f(keys);
                        }
                    }
                }
                Hit::Again => {
                    if let Some((card, f)) = close().zip(ON_AGAIN.get()) {
                        if let Some(t) = card.again(now()) {
                            f(card.notes, t);
                        }
                    }
                }
            }
            0
        }
        _ => DefWindowProcW(hwnd, msg, wp, lp),
    }
}

fn w(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}
