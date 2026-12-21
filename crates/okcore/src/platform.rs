//! Opening files and folders in Windows (with simple fall-backs elsewhere, for development).

use anyhow::{anyhow, Result};
use std::path::Path;
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

pub fn open_default(path: &str) -> Result<()> {
    if !Path::new(path).exists() {
        return Err(anyhow!("הקובץ לא נמצא: {path}"));
    }
    #[cfg(windows)]
    {
        // explorer hands the file to its default application, with no console window
        Command::new("explorer.exe").arg(path).spawn()?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Command::new("xdg-open").arg(path).spawn()?;
        Ok(())
    }
}

/// The calling thread gives way to the window: background reading and indexing never make a click wait.
pub fn background_thread() {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_BELOW_NORMAL};
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    }
}

/// Opens a web address in the default browser (only http/https addresses).
pub fn open_url(url: &str) -> Result<()> {
    if !(url.starts_with("https://") || url.starts_with("http://")) || url.contains('"') {
        return Err(anyhow!("כתובת לא תקינה"));
    }
    #[cfg(windows)]
    {
        const NO_WINDOW: u32 = 0x0800_0000;
        Command::new("rundll32.exe").args(["url.dll,FileProtocolHandler", url]).creation_flags(NO_WINDOW).spawn()?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Command::new("xdg-open").arg(url).spawn()?;
        Ok(())
    }
}

pub fn reveal(path: &str) -> Result<()> {
    #[cfg(windows)]
    {
        // /select needs the path in its own quotes, so the argument is passed exactly as written
        Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", path)).spawn()?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let dir = Path::new(path).parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
        Command::new("xdg-open").arg(dir).spawn()?;
        Ok(())
    }
}

/// Word's own path, from the "App Paths" registry key that the Office installer writes.
#[cfg(windows)]
fn word_exe() -> Option<String> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;
    for hive in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        if let Ok(k) = RegKey::predef(hive).open_subkey("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Winword.exe") {
            if let Ok(v) = k.get_value::<String, _>("") {
                let v = v.trim_matches('"').to_string();
                if Path::new(&v).exists() {
                    return Some(v);
                }
            }
        }
    }
    None
}

pub fn open_in_word(path: &str) -> Result<()> {
    #[cfg(windows)]
    {
        if let Some(w) = word_exe() {
            Command::new(w).arg(path).spawn()?;
            return Ok(());
        }
        Err(anyhow!("Word לא נמצא במחשב – אפשר לפתוח בתוכנת ברירת המחדל"))
    }
    #[cfg(not(windows))]
    {
        open_default(path)
    }
}

pub fn has_word() -> bool {
    #[cfg(windows)]
    {
        word_exe().is_some()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// The test server's page is a browser's, which reads its own clipboard (a headless browser keeps one of its own,
/// not the system's): set by the devserver, and then `clip_read` leaves the reading to the window.
pub static CLIPBOARD_IN_WINDOW: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The text on the clipboard, for the program's own menu of a box one types in (its "הדבקה"): the
/// window's own reading of the clipboard asks the user's permission in a window of WebView2's, and the
/// owner's rule is that nothing of another's is shown in the program. `None` = no text there.
#[cfg(windows)]
pub fn clipboard_text() -> Option<String> {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::*;
    use windows::Win32::System::Memory::{GlobalLock, GlobalUnlock};
    const CF_UNICODETEXT: u32 = 13;
    unsafe {
        IsClipboardFormatAvailable(CF_UNICODETEXT).ok()?;
        // another program may hold the clipboard for a moment
        let mut open = OpenClipboard(None);
        for _ in 0..10 {
            if open.is_ok() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(15));
            open = OpenClipboard(None);
        }
        open.ok()?;
        let text = GetClipboardData(CF_UNICODETEXT).ok().and_then(|h| {
            let mem = HGLOBAL(h.0);
            let p = GlobalLock(mem) as *const u16;
            if p.is_null() {
                return None;
            }
            let mut n = 0usize;
            while *p.add(n) != 0 {
                n += 1;
            }
            let s = String::from_utf16_lossy(std::slice::from_raw_parts(p, n));
            let _ = GlobalUnlock(mem); // "fails" when the lock count reaches zero: that is the normal end
            Some(s)
        });
        let _ = CloseClipboard();
        text
    }
}

/// Elsewhere (the test server on Linux) the program cannot read the clipboard: the window reads it itself.
#[cfg(not(windows))]
pub fn clipboard_text() -> Option<String> {
    None
}
