// The date's text in place of Windows' own clock (the owner's choice, Dec 25 2026; the setting `S.cal.trayClock`, off
// until the user turns it on): the hour and the civil date stand beside the Hebrew date in our own text
// (taskbar_text.rs), and Windows' clock is turned off by Windows' OWN switch — "show time and date in the system tray"
// of its settings, there since Windows 11 22H2 of the end of 2023 (build 22621.2361). Windows then lays its icons out
// without the clock by itself: nothing is drawn over it, no format of the user's is changed, so nothing is left of it
// and nothing jumps. Where that switch does not exist (Windows 10, an older 11) the setting is not offered.
//
// What the switch was before is kept in the registry (STATE), written before it is touched, so the clock comes back
// when the setting is turned off, the date hidden or the program removed (the uninstaller reads the same value,
// apply-name.mjs). A user who turned the clock on again in Windows' settings is not fought: our setting goes off.
#![cfg(windows)]
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_SET_VALUE};
use winreg::RegKey;

const ADVANCED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced";
const SHOW: &str = "ShowSystrayDateTimeValueName";
/// Our own key, by the program's identifier; the uninstaller (apply-name.mjs) knows the same names
const STATE: &str = r"Software\org.aholeikedem.search";
const BEFORE: &str = "WindowsClockBefore";
/// the switch had never been touched
const MISSING: u32 = 2;

/// Does this Windows have the switch
pub fn supported() -> bool {
    let Ok(k) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion") else { return false };
    let build = k.get_value::<String, _>("CurrentBuildNumber").ok().and_then(|b| b.parse::<u32>().ok()).unwrap_or(0);
    let update = k.get_value::<u32, _>("UBR").unwrap_or(0);
    // a taskbar put in place of Windows' own (Windows 10's, brought back) has a clock window, which the switch does not move
    (build > 22621 || build == 22621 && update >= 2361) && !crate::taskbar_text::has_clock_window()
}

fn shown(adv: &RegKey) -> Option<u32> {
    adv.get_value::<u32, _>(SHOW).ok()
}

/// Windows' clock off, or back as it was. False only when the user turned it on again himself in Windows' settings
/// (then what was kept is forgotten). Safe to ask again and again: it writes only when something has to change.
pub fn apply(replace: bool) -> bool {
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(adv) = user.open_subkey_with_flags(ADVANCED, KEY_READ | KEY_SET_VALUE) else { return true };
    let kept = user.open_subkey(STATE).ok().and_then(|k| k.get_value::<u32, _>(BEFORE).ok());
    match (replace, kept) {
        (true, Some(_)) if shown(&adv) != Some(0) => {
            forget(&user);
            false
        }
        (true, None) if shown(&adv) != Some(0) && supported() => {
            if let Ok((state, _)) = user.create_subkey(STATE) {
                if state.set_value(BEFORE, &shown(&adv).unwrap_or(MISSING)).is_ok() {
                    let _ = adv.set_value(SHOW, &0u32);
                }
            }
            true
        }
        (false, Some(before)) => {
            if shown(&adv) == Some(0) {
                let _ = if before == MISSING { adv.delete_value(SHOW) } else { adv.set_value(SHOW, &before) };
            }
            forget(&user);
            true
        }
        _ => true,
    }
}

fn forget(user: &RegKey) {
    if let Ok(k) = user.open_subkey_with_flags(STATE, KEY_READ | KEY_SET_VALUE) {
        let _ = k.delete_value(BEFORE);
    }
}

// ---- The text exactly where Windows' clock stands (the owner's choice, Dec 28 2026, the way the program Tarichon
// does it, used with its author's permission; the setting `S.cal.trayOver`). Windows' clock is NOT hidden: it is made
// as wide as our text — invisible letters (U+2800, a blank that is not trimmed) are added to the user's long time
// format, which the taskbar uses only while its clock shows seconds, so that is turned on too — and our text is drawn
// over it (taskbar_text.rs), on the taskbar's own colour. Both values are kept in the registry BEFORE they are
// touched (STATE), and put back when the setting goes off, the date is hidden or the program is removed
// (apply-name.mjs). A format the user changed meanwhile is never written over.

/// the invisible letter; the clock's button is also known by it (taskbar_text.rs)
pub const FILLER: char = '\u{2800}';
const INTL: &str = r"Control Panel\International";
const FORMAT: &str = "sTimeFormat";
const SECONDS: &str = "ShowSecondsInSystemClock";
const FORMAT_BEFORE: &str = "ClockFormatBefore";
const SECONDS_BEFORE: &str = "ClockSecondsBefore";
const MAX_FILLERS: i32 = 60;

/// (how many fillers, not before this moment, the clock's width when fillers were last added)
/// is the clock to be kept wide now: said by the helper's loop (tray.rs), so a look at the taskbar that comes after
/// the setting went off never makes it wide again
static WANTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The setting is on: the clock may be made wide
pub fn space_want() {
    WANTED.store(true, std::sync::atomic::Ordering::SeqCst);
}

static SPACE: std::sync::Mutex<(i32, Option<std::time::Instant>, i32)> = std::sync::Mutex::new((8, None, 0));

/// The format without our fillers (also ones pasted by hand)
fn strip(format: &str) -> String {
    let clean: String = format.chars().filter(|c| *c != FILLER).collect();
    match clean.strip_suffix("''") {
        Some(c) if clean != format => c.to_string(),
        _ => clean,
    }
}

/// Windows was told that a setting changed (`area`: "intl" the formats, "TraySettings" the clock's seconds)
fn told(area: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SendNotifyMessageW, HWND_BROADCAST, WM_SETTINGCHANGE};
    let w: Vec<u16> = area.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        SendNotifyMessageW(HWND_BROADCAST, WM_SETTINGCHANGE, 0, w.as_ptr() as isize);
    }
}

/// Windows' clock as wide as our text: `want` and `clock` are widths in pixels of the screen (clock 0 = its button
/// was not found yet), `dpi` the taskbar's. Asked again and again (every look at the taskbar): it writes only when
/// the number of fillers has to change, and not before Windows has had two seconds to answer the change before.
pub fn space_reserve(want: i32, clock: i32, dpi: u32) {
    if !WANTED.load(std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let (Ok(intl), Ok(adv), Ok((state, _))) = (user.open_subkey_with_flags(INTL, KEY_READ | KEY_SET_VALUE), user.open_subkey_with_flags(ADVANCED, KEY_READ | KEY_SET_VALUE), user.create_subkey(STATE)) else { return };
    let current = intl.get_value::<String, _>(FORMAT).unwrap_or_else(|_| "HH:mm:ss".to_string());
    let clean = strip(&current);
    // kept before anything is changed, so there is a way back whatever happens
    if state.get_value::<String, _>(FORMAT_BEFORE).is_err() && state.set_value(FORMAT_BEFORE, &clean).is_err() {
        return;
    }
    if state.get_value::<u32, _>(SECONDS_BEFORE).is_err() && state.set_value(SECONDS_BEFORE, &adv.get_value::<u32, _>(SECONDS).unwrap_or(MISSING)).is_err() {
        return;
    }
    if adv.get_value::<u32, _>(SECONDS).ok() != Some(1) && adv.set_value(SECONDS, &1u32).is_ok() {
        told("TraySettings");
    }
    let Ok(mut sp) = SPACE.lock() else { return };
    if sp.1.is_some_and(|t| t > std::time::Instant::now()) {
        return;
    }
    // a filler is about 8 pixels at the usual scale
    let step = 8 * dpi.max(96) as i32 / 96;
    if clock > 0 && clock < want && (clock - sp.2).abs() >= 1 {
        // only when the width changed since fillers were last added: a clock that was not laid out again yet (or
        // measured wrong) never grows without end
        sp.2 = clock;
        sp.0 += ((want - clock) / step).max(1);
    } else if clock > want + 2 * step {
        sp.0 -= 1;
    }
    sp.0 = sp.0.clamp(1, MAX_FILLERS);
    let padded = format!("{clean}'{}'", FILLER.to_string().repeat(sp.0 as usize));
    if padded != current && intl.set_value(FORMAT, &padded).is_ok() {
        told("intl");
        sp.1 = Some(std::time::Instant::now() + std::time::Duration::from_secs(2));
    }
}

/// The clock's format and seconds as they were. Safe to ask again and again: it does nothing when nothing is kept.
pub fn space_restore() {
    WANTED.store(false, std::sync::atomic::Ordering::SeqCst);
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(state) = user.open_subkey_with_flags(STATE, KEY_READ | KEY_SET_VALUE) else { return };
    let format = state.get_value::<String, _>(FORMAT_BEFORE).ok();
    let seconds = state.get_value::<u32, _>(SECONDS_BEFORE).ok();
    if format.is_none() && seconds.is_none() {
        return;
    }
    if let (Some(original), Ok(intl)) = (format, user.open_subkey_with_flags(INTL, KEY_READ | KEY_SET_VALUE)) {
        // a format the user set himself meanwhile is not written over
        if intl.get_value::<String, _>(FORMAT).is_ok_and(|f| f.contains(FILLER)) {
            let _ = intl.set_value(FORMAT, &original);
        }
    }
    if let (Some(before), Ok(adv)) = (seconds, user.open_subkey_with_flags(ADVANCED, KEY_READ | KEY_SET_VALUE)) {
        let _ = if before == MISSING { adv.delete_value(SECONDS) } else { adv.set_value(SECONDS, &before) };
    }
    let _ = state.delete_value(FORMAT_BEFORE);
    let _ = state.delete_value(SECONDS_BEFORE);
    if let Ok(mut sp) = SPACE.lock() {
        *sp = (8, None, 0);
    }
    told("intl");
    told("TraySettings");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn our_fillers_come_off_the_format() {
        assert_eq!(strip("HH:mm:ss"), "HH:mm:ss");
        assert_eq!(strip("H:mm:ss'\u{2800}\u{2800}\u{2800}'"), "H:mm:ss");
        // quotes of the user's own stay
        assert_eq!(strip("H:mm 'h'"), "H:mm 'h'");
    }
}
