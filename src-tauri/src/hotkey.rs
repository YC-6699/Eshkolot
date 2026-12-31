// Key combinations that work from any program (Windows' RegisterHotKey), held by the helper (`--tray`, tray.rs) so they
// work when the program is closed too: the work clock's (work_tray.rs), and those that open the program at a place
// (any_keys.rs). Each has a slot of its own; Windows gives a registered combination to the thread that asked for it,
// so each waits in a thread of its own, asleep until the keys are pressed.

/// Whose combination it is
#[derive(Clone, Copy)]
#[cfg_attr(not(windows), allow(dead_code))]
pub enum Slot {
    Clock = 0,
    Library = 1,
    Search = 2,
}

/// "Ctrl+Alt+Space" → Windows' modifiers and key (the names are those of the program's shortcuts: a key by its
/// place on the keyboard, `KeyL`, `Digit1`, `F9`, `Space`)
#[cfg_attr(not(windows), allow(dead_code))]
pub fn parse(spec: &str) -> Option<(u32, u32)> {
    let (mut mods, mut key) = (0u32, None);
    for part in spec.split('+') {
        match part {
            "Alt" => mods |= 0x1,
            "Ctrl" => mods |= 0x2,
            "Shift" => mods |= 0x4,
            "Win" => mods |= 0x8,
            "Space" => key = Some(0x20),
            p if p.len() == 4 && p.starts_with("Key") => key = p.chars().nth(3).filter(|c| c.is_ascii_uppercase()).map(|c| c as u32),
            p if p.len() == 6 && p.starts_with("Digit") => key = p.chars().nth(5).filter(|c| c.is_ascii_digit()).map(|c| c as u32),
            p if p.starts_with('F') => key = p[1..].parse::<u32>().ok().filter(|n| (1..=24).contains(n)).map(|n| 0x6f + n),
            _ => return None,
        }
    }
    // a key alone would be taken from every program
    (mods & 0xb != 0).then_some(())?;
    key.map(|k| (mods, k))
}

#[cfg(windows)]
type Held = Option<(u32, std::thread::JoinHandle<()>)>;
#[cfg(windows)]
static THREADS: std::sync::Mutex<[Held; 3]> = std::sync::Mutex::new([None, None, None]);

/// The combination of this slot is this one from now (`""` = none): `press` is done at every press, and `told` hears
/// whether Windows gave it (false: another program holds it)
pub fn set(slot: Slot, spec: &str, press: impl Fn() + Send + 'static, told: impl FnOnce(bool) + Send + 'static) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Threading::GetCurrentThreadId;
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey};
        use windows_sys::Win32::UI::WindowsAndMessaging::{AllowSetForegroundWindow, GetMessageW, PostThreadMessageW, MSG, WM_HOTKEY, WM_QUIT};
        free(slot);
        let Some((mods, key)) = parse(spec) else { return };
        let (tx, rx) = std::sync::mpsc::channel();
        let th = std::thread::spawn(move || {
            // SAFETY: plain calls of this thread: it registers the combination for itself (no window), reads its own
            // messages into a MSG it owns, and takes the registration back before it ends
            unsafe {
                let ok = RegisterHotKey(std::ptr::null_mut(), 1, mods | 0x4000, key) != 0; // MOD_NOREPEAT
                let _ = tx.send(if ok { GetCurrentThreadId() } else { 0 });
                told(ok);
                if !ok {
                    return;
                }
                let mut msg: MSG = std::mem::zeroed();
                while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                    if msg.message == WM_HOTKEY {
                        // Windows lets the one who got the keys come to the front: that right goes to the program
                        AllowSetForegroundWindow(u32::MAX); // ASFW_ANY
                        press();
                    }
                }
                UnregisterHotKey(std::ptr::null_mut(), 1);
            }
        });
        let id = rx.recv_timeout(std::time::Duration::from_secs(3)).unwrap_or(0);
        if id != 0 {
            THREADS.lock().unwrap_or_else(|e| e.into_inner())[slot as usize] = Some((id, th));
        }
        /// The slot's combination is given back to Windows, and only then is anything else asked of it (two slots
        /// may change places)
        fn free(slot: Slot) {
            let held = THREADS.lock().unwrap_or_else(|e| e.into_inner())[slot as usize].take();
            if let Some((id, th)) = held {
                // SAFETY: a message to a thread of ours by its number; when it is gone the call only fails
                unsafe { PostThreadMessageW(id, WM_QUIT, 0, 0) };
                let _ = th.join();
            }
        }
    }
    #[cfg(not(windows))]
    let _ = (slot, spec, press, told);
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_combination_is_read_by_the_names_of_the_programs_shortcuts() {
        assert_eq!(super::parse("Ctrl+Alt+Space"), Some((0x3, 0x20)));
        assert_eq!(super::parse("Ctrl+Shift+KeyW"), Some((0x6, 0x57)));
        assert_eq!(super::parse("Alt+F9"), Some((0x1, 0x78)));
        assert_eq!(super::parse("Ctrl+Digit1"), Some((0x2, 0x31)));
        // no key alone, and nothing unknown
        assert_eq!(super::parse("KeyW"), None);
        assert_eq!(super::parse("Shift+KeyW"), None);
        assert_eq!(super::parse("Ctrl+Alt"), None);
        assert_eq!(super::parse("Ctrl+Banana"), None);
        assert_eq!(super::parse(""), None);
    }
}
