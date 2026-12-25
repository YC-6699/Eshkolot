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
