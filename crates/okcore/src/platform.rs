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

/// The bytes free for the user on the drive of a folder (None = not known).
pub fn free_space(dir: &Path) -> Option<u64> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let w: Vec<u16> = dir.as_os_str().encode_wide().chain([0]).collect();
        let mut free = 0u64;
        unsafe { windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(windows::core::PCWSTR(w.as_ptr()), Some(&mut free), None, None) }.ok()?;
        Some(free)
    }
    #[cfg(not(windows))]
    {
        let _ = dir;
        None
    }
}

/// The screen (and the computer) stay awake, or go by Windows' own settings again. Windows keeps the request by the
/// thread that made it, until that thread says otherwise or ends.
pub fn keep_awake(on: bool) {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};
        SetThreadExecutionState(if on { ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS });
    }
    #[cfg(not(windows))]
    let _ = on;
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

/// A picture of the clipboard as Windows keeps it (a "device independent bitmap": a screenshot, a picture
/// copied in a browser or in Word) made a PNG file. 24 and 32 bits a pixel, uncompressed: every other form
/// is `None`, and the user is told that the clipboard holds no picture.
pub fn dib_png(d: &[u8]) -> Option<Vec<u8>> {
    let u32_at = |i: usize| d.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    let head = u32_at(0)? as usize;
    if head < 40 {
        return None;
    }
    let w = u32_at(4)? as i32;
    let h = u32_at(8)? as i32;
    let bits = u32_at(12)? >> 16;
    let how = u32_at(16)?;
    let (wide, high) = (w as usize, h.unsigned_abs() as usize);
    if w <= 0 || high == 0 || wide > 30_000 || high > 30_000 || wide * high > 80_000_000 {
        return None;
    }
    if !matches!((bits, how), (24, 0) | (32, 0) | (32, 3)) {
        return None;
    }
    // the three colour masks stand after a header of the old size
    let from = head + if how == 3 && head == 40 { 12 } else { 0 };
    let px = (bits / 8) as usize;
    let stride = (wide * px).div_ceil(4) * 4;
    let rows = d.get(from..from + stride * high)?;
    let mut rgba = vec![0u8; wide * high * 4];
    let mut any_alpha = false;
    for y in 0..high {
        // the rows stand from the bottom up, unless the height is negative
        let row = &rows[(if h > 0 { high - 1 - y } else { y }) * stride..][..wide * px];
        let out = &mut rgba[y * wide * 4..][..wide * 4];
        for (i, o) in row.chunks_exact(px).zip(out.as_chunks_mut::<4>().0.iter_mut()) {
            o[0] = i[2];
            o[1] = i[1];
            o[2] = i[0];
            o[3] = if px == 4 { i[3] } else { 255 };
            any_alpha |= o[3] != 0;
        }
    }
    if !any_alpha {
        // a picture of 32 bits whose fourth byte was never written is a whole picture, not an empty one
        rgba.as_chunks_mut::<4>().0.iter_mut().for_each(|o| o[3] = 255);
    }
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, wide as u32, high as u32);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header().ok()?.write_image_data(&rgba).ok()?;
    }
    Some(out)
}

/// The picture on the clipboard as a PNG file, for "הדבקת תמונה" of a notebook: read by the program for the
/// reason `clipboard_text` is. `None` = no picture there.
#[cfg(windows)]
pub fn clipboard_image() -> Option<Vec<u8>> {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::*;
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    const CF_DIB: u32 = 8;
    unsafe {
        // a program that copies a picture as a PNG file (the browsers do) gives it whole, transparency too
        let png = RegisterClipboardFormatW(windows::core::w!("PNG"));
        let has = |f: u32| f != 0 && IsClipboardFormatAvailable(f).is_ok();
        if !has(png) && !has(CF_DIB) {
            return None;
        }
        let mut open = OpenClipboard(None);
        for _ in 0..10 {
            if open.is_ok() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(15));
            open = OpenClipboard(None);
        }
        open.ok()?;
        let bytes = |f: u32| -> Option<Vec<u8>> {
            if !has(f) {
                return None;
            }
            let mem = HGLOBAL(GetClipboardData(f).ok()?.0);
            let n = GlobalSize(mem);
            let p = GlobalLock(mem) as *const u8;
            if p.is_null() || n == 0 {
                return None;
            }
            let v = std::slice::from_raw_parts(p, n).to_vec();
            let _ = GlobalUnlock(mem); // as in `clipboard_text`
            Some(v)
        };
        let found = bytes(png).filter(|b| b.starts_with(b"\x89PNG")).or_else(|| bytes(CF_DIB).and_then(|d| dib_png(&d)));
        let _ = CloseClipboard();
        found
    }
}

#[cfg(not(windows))]
pub fn clipboard_image() -> Option<Vec<u8>> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Windows itself answers what this thread had asked of it before
    #[cfg(windows)]
    #[test]
    fn the_screen_is_kept_on_and_let_go() {
        use windows::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED};
        let ask = || unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
        keep_awake(true);
        assert!(ask().0 & ES_DISPLAY_REQUIRED.0 != 0);
        keep_awake(true);
        keep_awake(false);
        assert!(ask().0 & ES_DISPLAY_REQUIRED.0 == 0);
    }

    fn dib(w: i32, h: i32, bits: u16, rows: &[u8]) -> Vec<u8> {
        let mut d = Vec::new();
        d.extend(40u32.to_le_bytes());
        d.extend(w.to_le_bytes());
        d.extend(h.to_le_bytes());
        d.extend(1u16.to_le_bytes());
        d.extend(bits.to_le_bytes());
        d.extend([0u8; 24]);
        d.extend(rows);
        d
    }

    fn pixels(png_file: &[u8]) -> (u32, u32, Vec<u8>) {
        let mut r = png::Decoder::new(std::io::Cursor::new(png_file)).read_info().unwrap();
        let mut buf = vec![0; r.output_buffer_size().unwrap()];
        let info = r.next_frame(&mut buf).unwrap();
        buf.truncate(info.buffer_size());
        (info.width, info.height, buf)
    }

    #[test]
    fn a_clipboard_picture_becomes_a_png() {
        // 2 x 2, 24 bits, the rows from the bottom up, each padded to four bytes: blue, green / red, white
        let rows = [0, 0, 255, 255, 255, 255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0];
        let (w, h, px) = pixels(&dib_png(&dib(2, 2, 24, &rows)).unwrap());
        assert_eq!((w, h), (2, 2));
        assert_eq!(px, [0, 0, 255, 255, 0, 255, 0, 255, 255, 0, 0, 255, 255, 255, 255, 255]);
        // 32 bits from the top down, the fourth byte never written: a whole picture
        let (_, _, px) = pixels(&dib_png(&dib(1, -2, 32, &[1, 2, 3, 0, 4, 5, 6, 0])).unwrap());
        assert_eq!(px, [3, 2, 1, 255, 6, 5, 4, 255]);
        // and one with transparency keeps it
        let (_, _, px) = pixels(&dib_png(&dib(1, -2, 32, &[1, 2, 3, 128, 4, 5, 6, 255])).unwrap());
        assert_eq!(px, [3, 2, 1, 128, 6, 5, 4, 255]);
        // what is not such a picture, or is cut short, is none
        assert!(dib_png(&dib(2, 2, 8, &rows)).is_none());
        assert!(dib_png(&dib(2, 2, 24, &rows[..10])).is_none());
        assert!(dib_png(b"abc").is_none());
    }
}
