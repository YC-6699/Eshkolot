// The words marked in the program in front, for the keys that open the search and the library from any program
// (any_keys.rs; the owner's request, Dec 31 2026: words marked in Word are searched at once, with no macro and nothing
// else to install). Asked only when the user pressed such a key.
//   1. Windows' accessibility (UI Automation): the program says itself what is marked in it, and nothing is touched.
//   2. A program that does not tell: Ctrl+C is sent to it, the text read, and what the clipboard held is put back.
//      Never to a console (there Ctrl+C stops what runs), a far computer's window or an editor of code (with
//      nothing marked it copies the whole line), and not when what the clipboard holds cannot be put back.

/// The most letters taken: a longer mark is cut at a word
const MOST: usize = 400;

/// Programs that never get a Ctrl+C from us, by their file's name (letters small, no ".exe"): consoles, also those inside
/// an editor of code, windows of a far or a virtual computer, and editors that copy the line when nothing is marked
#[cfg_attr(not(windows), allow(dead_code))]
#[rustfmt::skip]
const NO_COPY: &[&str] = &[
    "cmd", "powershell", "pwsh", "conhost", "openconsole", "windowsterminal", "wsl", "bash", "mintty", "putty", "kitty", "hyper", "tabby",
    "alacritty", "wezterm-gui", "conemu", "conemu64", "cmder", "mobaxterm", "xshell", "securecrt", "termius", "warp", "ttermpro",
    "mstsc", "msrdc", "vmconnect", "virtualboxvm", "vmware", "vmplayer", "vmware-view", "wfica32", "cdviewer", "anydesk", "teamviewer", "rustdesk", "vncviewer", "tvnviewer",
    "code", "code - insiders", "vscodium", "cursor", "windsurf", "devenv", "zed", "sublime_text", "notepad++",
    "idea64", "pycharm64", "webstorm64", "phpstorm64", "clion64", "goland64", "rider64", "rustrover64", "rubymine64", "datagrip64", "studio64",
];
/// May Ctrl+C be sent to the program of this file?
#[cfg_attr(not(windows), allow(dead_code))]
fn may_copy(file: &str) -> bool {
    let f = file.to_lowercase();
    !f.is_empty() && !NO_COPY.contains(&f.strip_suffix(".exe").unwrap_or(&f))
}

pub enum Marked {
    /// the program in front is ours: its window knows its own marked words
    Ours,
    Words(String),
    Nothing,
}

/// One line, no longer than `MOST`
#[cfg_attr(not(windows), allow(dead_code))]
fn line(text: &str) -> Marked {
    let mut out = String::new();
    let mut n = 0;
    for w in text.split(|c: char| c.is_whitespace() || c.is_control()).filter(|w| !w.is_empty()) {
        n += w.chars().count() + 1;
        if n > MOST + 1 {
            break;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(w);
    }
    if out.is_empty() {
        Marked::Nothing
    } else {
        Marked::Words(out)
    }
}

/// The link's text: every byte that is no letter or digit of ASCII as %XX, so nothing in it is an argument or a sign
pub fn encode(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

#[cfg(not(windows))]
pub fn marked() -> Marked {
    Marked::Nothing
}

#[cfg(windows)]
pub fn marked() -> Marked {
    win::marked()
}

#[cfg(windows)]
mod win {
    use super::{line, may_copy, Marked, MOST};
    use std::time::{Duration, Instant};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
    use windows::Win32::UI::Accessibility::{CUIAutomation, IUIAutomation, IUIAutomationTextPattern, UIA_TextPatternId};
    use windows_sys::Win32::Foundation::{CloseHandle, GlobalFree, HWND};
    use windows_sys::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, EnumClipboardFormats, GetClipboardData, GetClipboardFormatNameW, GetClipboardSequenceNumber, OpenClipboard, RegisterClipboardFormatW, SetClipboardData};
    use windows_sys::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetForegroundWindow, GetWindowThreadProcessId};

    pub fn marked() -> Marked {
        // SAFETY: no arguments; a window that goes meanwhile only makes the calls below fail
        let front = unsafe { GetForegroundWindow() };
        if front.is_null() {
            return Marked::Nothing;
        }
        let file = file_of(front);
        if ours(&file) {
            return Marked::Ours;
        }
        let class = class_of(front);
        match told() {
            Some(t) if !t.trim().is_empty() => return line(&t),
            // it says that nothing is marked. A browser (and a program built on one) says so also before it is ready to tell
            Some(_) if !class.starts_with("Chrome_WidgetWin") => return Marked::Nothing,
            _ => {}
        }
        if matches!(class.as_str(), "ConsoleWindowClass" | "CASCADIA_HOSTING_WINDOW_CLASS" | "mintty" | "PuTTY" | "Progman" | "WorkerW" | "CabinetWClass" | "Shell_TrayWnd") || !may_copy(&file) {
            return Marked::Nothing;
        }
        copied().map_or(Marked::Nothing, |t| line(&t))
    }

    fn class_of(w: HWND) -> String {
        let mut b = [0u16; 128];
        // SAFETY: the buffer and its length
        let n = unsafe { GetClassNameW(w, b.as_mut_ptr(), b.len() as i32) };
        String::from_utf16_lossy(&b[..n.max(0) as usize])
    }

    /// The name of the file of the program a window belongs to ('' = Windows does not tell, as of one run by an administrator)
    fn file_of(w: HWND) -> String {
        let mut b = [0u16; 1024];
        let mut n = b.len() as u32;
        // SAFETY: a process opened only to ask its file's name, into a buffer of the length told, and closed
        let ok = unsafe {
            let mut pid = 0u32;
            GetWindowThreadProcessId(w, &mut pid);
            let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if p.is_null() {
                return String::new();
            }
            let ok = QueryFullProcessImageNameW(p, 0, b.as_mut_ptr(), &mut n) != 0;
            CloseHandle(p);
            ok
        };
        let path = if ok { String::from_utf16_lossy(&b[..n as usize]) } else { String::new() };
        path.rsplit('\\').next().unwrap_or("").to_string()
    }
    /// Is it the program itself (its other process)?
    fn ours(file: &str) -> bool {
        std::env::current_exe().is_ok_and(|me| me.file_name().is_some_and(|m| m.eq_ignore_ascii_case(file)))
    }

    /// What the program in front says is marked: Some("") = nothing is, None = it does not tell
    fn told() -> Option<String> {
        // SAFETY: COM calls on interfaces this function owns, in a thread it readies for COM (again is harmless)
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let ua: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()?;
            let mut el = ua.GetFocusedElement().ok()?;
            let walk = ua.ControlViewWalker().ok()?;
            let mut said = None;
            // the text may be told by what holds the focused part (a page of a document, a line of an editor)
            for _ in 0..6 {
                if let Ok(p) = el.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId) {
                    if let Ok(sel) = p.GetSelection() {
                        let mut t = String::new();
                        for i in 0..sel.Length().unwrap_or(0) {
                            if let Ok(x) = sel.GetElement(i).and_then(|r| r.GetText(MOST as i32 * 2)) {
                                t.push_str(&x.to_string());
                                t.push(' ');
                            }
                        }
                        if !t.trim().is_empty() {
                            return Some(t);
                        }
                        said = Some(String::new());
                    }
                }
                match walk.GetParentElement(&el) {
                    Ok(up) => el = up,
                    Err(_) => break,
                }
            }
            said
        }
    }

    /// The words by Ctrl+C, and the clipboard as it was
    fn copied() -> Option<String> {
        // the keys of the shortcut itself are still down: with them Ctrl+C would be something else
        let end = Instant::now() + Duration::from_millis(1500);
        // SAFETY: the state of a key by its number
        while [0x10, 0x11, 0x12, 0x5b, 0x5c].iter().any(|k| unsafe { GetAsyncKeyState(*k) } < 0) {
            if Instant::now() > end {
                return None;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        let was = keep()?;
        // SAFETY: no arguments
        let n = unsafe { GetClipboardSequenceNumber() };
        keys(&[(0x11, false), (0x43, false), (0x43, true), (0x11, true)]);
        let end = Instant::now() + Duration::from_millis(700);
        // SAFETY: as above
        while unsafe { GetClipboardSequenceNumber() } == n {
            if Instant::now() > end {
                return None; // nothing was marked, and nothing copied
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        // the program puts its text in several forms, one after the other
        std::thread::sleep(Duration::from_millis(60));
        let text = okcore::platform::clipboard_text();
        put_back(&was);
        text
    }

    fn keys(ks: &[(u16, bool)]) {
        let list: Vec<INPUT> = ks.iter().map(|(vk, up)| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: *vk, wScan: 0, dwFlags: if *up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0 } } }).collect();
        // SAFETY: a list of INPUTs with its length and the size of each
        unsafe { SendInput(list.len() as u32, list.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
    }

    fn open() -> bool {
        for _ in 0..20 {
            // SAFETY: opened for no window; whoever calls closes it
            if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
                return true;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        false
    }

    /// Everything the clipboard holds that is plain memory; None = it cannot be kept (busy, very large, or a drawing
    /// that has no other form)
    fn keep() -> Option<Vec<(u32, Vec<u8>)>> {
        if !open() {
            return None;
        }
        let mut out = vec![];
        let mut all = 0usize;
        let mut fits = true;
        let mut drawing = false;
        // SAFETY: the clipboard is open; each handle of plain memory is locked, copied by its own size and let go
        unsafe {
            let mut f = EnumClipboardFormats(0);
            while f != 0 {
                drawing |= matches!(f, 3 | 14); // CF_METAFILEPICT, CF_ENHMETAFILE
                if plain(f) {
                    let h = GetClipboardData(f);
                    let size = if h.is_null() { 0 } else { GlobalSize(h) };
                    all += size;
                    if all > 64 << 20 {
                        fits = false;
                        break;
                    }
                    let p = if size == 0 { std::ptr::null_mut() } else { GlobalLock(h) };
                    if !p.is_null() {
                        out.push((f, std::slice::from_raw_parts(p as *const u8, size).to_vec()));
                        GlobalUnlock(h);
                    }
                }
                f = EnumClipboardFormats(f);
            }
            CloseClipboard();
        }
        // text, a picture or files: what the user would paste is kept
        let whole = !drawing || out.iter().any(|(f, _)| matches!(f, 1 | 7 | 8 | 13 | 15 | 17));
        (fits && whole).then_some(out)
    }
    /// Is a format plain memory? Not pictures kept as handles (Windows makes them again from the plain ones), not a
    /// program's private ones, and not OLE's own, which point into the program that copied
    fn plain(f: u32) -> bool {
        if matches!(f, 2 | 3 | 9 | 14 | 0x80..=0x8e | 0x200..=0x3ff) {
            return false;
        }
        let mut b = [0u16; 128];
        // SAFETY: the buffer and its length
        let n = unsafe { GetClipboardFormatNameW(f, b.as_mut_ptr(), b.len() as i32) };
        !matches!(String::from_utf16_lossy(&b[..n.max(0) as usize]).as_str(), "DataObject" | "Ole Private Data")
    }
    fn put_back(was: &[(u32, Vec<u8>)]) {
        if !open() {
            return;
        }
        // Windows' clipboard history (Win+V) already has it from the time it was copied: not once more
        let quiet: Vec<u16> = "ExcludeClipboardContentFromMonitorProcessing".encode_utf16().chain([0]).collect();
        // SAFETY: a name that ends with a zero; asked again it is the same number
        let quiet = unsafe { RegisterClipboardFormatW(quiet.as_ptr()) };
        let note = (quiet, vec![0u8; 4]);
        // SAFETY: the clipboard is open and emptied; each block is filled by its own size, and is Windows' once it is set
        unsafe {
            EmptyClipboard();
            for (f, d) in was.iter().chain((!was.is_empty() && quiet != 0).then_some(&note)) {
                let h = GlobalAlloc(GMEM_MOVEABLE, d.len());
                if h.is_null() {
                    continue;
                }
                let p = GlobalLock(h);
                if !p.is_null() {
                    std::ptr::copy_nonoverlapping(d.as_ptr(), p as *mut u8, d.len());
                    GlobalUnlock(h);
                }
                if p.is_null() || SetClipboardData(*f, h).is_null() {
                    GlobalFree(h);
                }
            }
            CloseClipboard();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn marked_words_become_one_line_of_a_link() {
        let of = |t: &str| match line(t) {
            Marked::Words(w) => w,
            _ => String::new(),
        };
        assert_eq!(of(" ברא\r\n\u{7}אלהים\t"), "ברא אלהים");
        assert_eq!(of(" \r\n"), "");
        assert_eq!(of(&"אבג ".repeat(300)).chars().count(), 399);
        assert!(may_copy("WINWORD.EXE") && may_copy("chrome.exe"));
        assert!(!may_copy("Code.exe") && !may_copy("mstsc.exe") && !may_copy("Code - Insiders.exe") && !may_copy(""));
        assert_eq!(encode("א \"&"), "%D7%90%20%22%26");
    }
}
