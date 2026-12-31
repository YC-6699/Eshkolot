// The screen does not turn off while the user reads (a request of the owner's, Dec 31 2026; settings ← כללי): never by
// itself, only when he chose so — while the program is the one in front, or for as long as it is open. Windows is
// told once (`okcore::platform::keep_awake`) and keeps it until it is told otherwise or the program ends: nothing runs
// for it. Windows keeps the request by the thread that made it, so it is always made by the main one.

use std::sync::atomic::{AtomicU8, Ordering};
use tauri::AppHandle;

const OFF: u8 = 0;
const FRONT: u8 = 1;
const OPEN: u8 = 2;
static MODE: AtomicU8 = AtomicU8::new(OFF);

fn mode_of(s: &str) -> u8 {
    match s {
        "front" => FRONT,
        "open" => OPEN,
        _ => OFF,
    }
}

/// Is the screen kept on now?
fn wanted(mode: u8, in_front: bool) -> bool {
    mode == OPEN || (mode == FRONT && in_front)
}

/// The user's choice: "front", "open", or anything else = as Windows does.
#[tauri::command]
pub fn awake(app: AppHandle, mode: String) {
    MODE.store(mode_of(&mode), Ordering::Relaxed);
    apply(&app);
}

/// A window of ours came to the front or left it. Asked again a moment later: while the focus passes from one of our
/// windows to another, no window is in front.
pub fn focus_moved(app: &AppHandle) {
    if MODE.load(Ordering::Relaxed) != FRONT {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(400));
        apply(&app);
    });
}

fn apply(app: &AppHandle) {
    let _ = app.run_on_main_thread(|| okcore::platform::keep_awake(wanted(MODE.load(Ordering::Relaxed), in_front())));
}

#[cfg(windows)]
fn in_front() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), &mut pid) };
    pid == std::process::id()
}
#[cfg(not(windows))]
fn in_front() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_as_the_user_chose() {
        assert!(!wanted(mode_of(""), true));
        assert!(!wanted(mode_of("off"), true));
        assert!(wanted(mode_of("front"), true) && !wanted(mode_of("front"), false));
        assert!(wanted(mode_of("open"), true) && wanted(mode_of("open"), false));
    }
}
