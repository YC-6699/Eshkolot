//! The Windows side of a search sent into another program: where the program is, and putting the line into its
//! own search box. Found on the owner's computer (Dec 24 2026), by what each program shows of itself to any
//! program that asks — never by a place on the screen:
//!
//! * **The Responsa Project** (an MFC program, main window class `ResponsaProject`): its menu's "חיפוש" is a plain
//!   command, which opens the search dialog; the kinds of search are dialogs of their own, known by their titles;
//!   the line goes into the box of "חיפוש מתקדם" (the one that reads the syntax) as a window's text, and the
//!   dialog's own button runs it.
//! * **Otzar HaChochma** (an Electron program): its page tells of itself through Windows' accessibility
//!   (`IAccessible`), where its box is known by its name, "חפש בתוכן הספרים"; the box takes the focus and the text
//!   through that same interface, and Enter runs the search.
//!
//! Nothing of theirs is read but the names of their own windows and controls. No setting of theirs is changed.

use super::{Line, Prog};
use anyhow::{anyhow, bail, Result};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use windows::core::{Interface, BSTR, PWSTR};
use windows::Win32::Foundation::{HANDLE, HGLOBAL, HWND, LPARAM, WPARAM};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_FORMAT, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::System::Variant::{VARIANT, VT_DISPATCH, VT_I4};
use windows::Win32::UI::Accessibility::{AccessibleChildren, AccessibleObjectFromWindow, IAccessible};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_CONTROL, VK_MENU, VK_RETURN, VK_SHIFT};
use windows::Win32::UI::WindowsAndMessaging::*;

/// The name of Otzar HaChochma's box of the search in the books' text, as its page gives it.
const OTZAR_BOX: &str = "חפש בתוכן הספרים";
/// The Responsa Project's dialog that reads the syntax, and the other kinds of search (each a dialog of its own).
const RESPONSA_ADV: &str = "חיפוש מתקדם";
const RESPONSA_DIALOGS: [&str; 4] = ["חיפוש קל", "חיפוש מתקדם", "חיפוש טבלאי", "חיפוש בניסוח חופשי"];
/// In the Responsa Project's dialogs (version 25): the command of the menu's "חיפוש" (asked of the menu itself
/// first), the button that shows the advanced search, the box of the line, and the button that runs it.
const RESPONSA_CMD: usize = 32857;
const RESPONSA_TO_ADV: i32 = 1209;
const RESPONSA_BOX: i32 = 1233;
const RESPONSA_RUN: i32 = 1;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

// ---------------------------------------------------------------- where the programs are

/// Where the program's file is, or None when it is not on this computer.
pub(super) fn find(prog: Prog) -> Option<PathBuf> {
    match prog {
        Prog::Responsa => find_responsa(),
        Prog::Otzar => find_otzar(),
    }
}

/// `ResponsaCD<version>\responsa.exe` under the programs' folders; the highest version when there are several.
fn find_responsa() -> Option<PathBuf> {
    let mut best: Option<(u32, PathBuf)> = None;
    for var in ["ProgramFiles(x86)", "ProgramFiles", "ProgramW6432"] {
        let Some(root) = std::env::var_os(var) else { continue };
        let Ok(dir) = std::fs::read_dir(root) else { continue };
        for e in dir.flatten() {
            if !e.file_name().to_string_lossy().to_lowercase().starts_with("responsacd") {
                continue;
            }
            let exe = e.path().join("responsa.exe");
            if !exe.is_file() {
                continue;
            }
            let ver = super::responsa_version(&exe);
            if best.as_ref().is_none_or(|(v, _)| ver > *v) {
                best = Some((ver, exe));
            }
        }
    }
    best.map(|(_, p)| p)
}

/// The folder Otzar HaChochma's own installer names (`OTZARAPPCD`), its usual place, or a disk it runs from.
fn find_otzar() -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(d) = std::env::var_os("OTZARAPPCD") {
        dirs.push(PathBuf::from(d));
    }
    // a program started before the installer set the variable does not have it: the system's own list does
    if let Ok(k) = winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE).open_subkey(r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment") {
        if let Ok(d) = k.get_value::<String, _>("OTZARAPPCD") {
            dirs.push(PathBuf::from(d));
        }
    }
    dirs.push(PathBuf::from(r"C:\OtzarApp\OtzarLocal\launcher\bin\x64\app"));
    dirs.into_iter().map(|d| d.join("otzar.exe")).find(|p| p.is_file())
}

// ---------------------------------------------------------------- windows

/// The file of the process that owns a window.
fn exe_of(hwnd: HWND) -> Option<PathBuf> {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if pid == 0 {
        return None;
    }
    let h: HANDLE = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut buf = [0u16; 1024];
    let mut n = buf.len() as u32;
    let got = unsafe { QueryFullProcessImageNameW(h, PROCESS_NAME_FORMAT(0), PWSTR(buf.as_mut_ptr()), &mut n) };
    unsafe {
        let _ = windows::Win32::Foundation::CloseHandle(h);
    }
    got.ok()?;
    Some(PathBuf::from(String::from_utf16_lossy(&buf[..n as usize])))
}

fn class_of(hwnd: HWND) -> String {
    let mut buf = [0u16; 128];
    let n = unsafe { GetClassNameW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

fn title_of(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let n = unsafe { GetWindowTextW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

/// Every top-level window.
fn top_windows() -> Vec<HWND> {
    unsafe extern "system" fn each(hwnd: HWND, l: LPARAM) -> windows::core::BOOL {
        // SAFETY: `l` is the list `top_windows` gave, alive for the whole of the call
        let list = unsafe { &mut *(l.0 as *mut Vec<HWND>) };
        list.push(hwnd);
        true.into()
    }
    let mut list: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut list as *mut _ as isize));
    }
    list
}

fn same_file(a: &Path, b: &Path) -> bool {
    a.file_name().map(|n| n.to_string_lossy().to_lowercase()) == b.file_name().map(|n| n.to_string_lossy().to_lowercase())
}

/// The program's main window, when it runs.
fn main_window(prog: Prog, exe: &Path) -> Option<HWND> {
    top_windows().into_iter().find(|&w| {
        if !unsafe { IsWindowVisible(w) }.as_bool() {
            return false;
        }
        let class = class_of(w);
        let fits = match prog {
            Prog::Responsa => class == "ResponsaProject",
            Prog::Otzar => class.starts_with("Chrome_WidgetWin") && !title_of(w).is_empty(),
        };
        fits && exe_of(w).is_some_and(|p| same_file(&p, exe))
    })
}

/// The program's window in front of the user; the program is started when it does not run.
fn bring(prog: Prog, exe: &Path) -> Result<HWND> {
    let hwnd = match main_window(prog, exe) {
        Some(w) => w,
        None => {
            let mut c = std::process::Command::new(exe);
            if let Some(dir) = exe.parent() {
                c.current_dir(dir);
            }
            c.spawn().map_err(|e| anyhow!("התוכנה לא נפתחה ({e})"))?;
            let until = Instant::now() + Duration::from_secs(90);
            loop {
                std::thread::sleep(Duration::from_millis(500));
                if let Some(w) = main_window(prog, exe) {
                    // its window is there before it is ready to be asked anything
                    std::thread::sleep(Duration::from_millis(1500));
                    break w;
                }
                if Instant::now() > until {
                    bail!("התוכנה נפתחת לאט, החלון שלה עוד לא מוכן");
                }
            }
        }
    };
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        let _ = SetForegroundWindow(hwnd);
    }
    Ok(hwnd)
}

/// A message sent to a window of another program, which may not answer: two seconds at most.
fn ask(hwnd: HWND, msg: u32, w: usize, l: isize) -> Option<usize> {
    let mut out = 0usize;
    let r = unsafe { SendMessageTimeoutW(hwnd, msg, WPARAM(w), LPARAM(l), SMTO_ABORTIFHUNG, 2000, Some(&mut out)) };
    (r.0 != 0).then_some(out)
}

// ---------------------------------------------------------------- the clipboard

/// The line on the clipboard, so that whatever happens the user is one Ctrl+V away.
fn to_clipboard(text: &str) -> Result<()> {
    let w = wide(text);
    unsafe {
        let mut open = false;
        for _ in 0..10 {
            if OpenClipboard(None).is_ok() {
                open = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(30));
        }
        if !open {
            bail!("הלוח תפוס");
        }
        let _ = EmptyClipboard();
        let done = (|| -> Result<()> {
            let h: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE, w.len() * 2)?;
            let p = GlobalLock(h) as *mut u16;
            if p.is_null() {
                bail!("אין זיכרון");
            }
            std::ptr::copy_nonoverlapping(w.as_ptr(), p, w.len());
            let _ = GlobalUnlock(h);
            // 13 = CF_UNICODETEXT; the clipboard owns the memory from here
            SetClipboardData(13, Some(HANDLE(h.0)))?;
            Ok(())
        })();
        let _ = CloseClipboard();
        done
    }
}

// ---------------------------------------------------------------- the Responsa Project

/// The command of the top menu's "חיפוש" (a plain item, not a menu of its own), as the menu itself gives it.
fn responsa_command(main: HWND) -> usize {
    unsafe {
        let menu = GetMenu(main);
        if !menu.is_invalid() {
            for i in 0..GetMenuItemCount(Some(menu)).max(0) {
                let mut buf = [0u16; 64];
                let n = GetMenuStringW(menu, i as u32, Some(&mut buf), MF_BYPOSITION);
                let name: String = String::from_utf16_lossy(&buf[..n.max(0) as usize]).replace('&', "");
                if name.trim() == "חיפוש" && GetSubMenu(menu, i).is_invalid() {
                    let id = GetMenuItemID(menu, i);
                    if id != u32::MAX && id != 0 {
                        return id as usize;
                    }
                }
            }
        }
    }
    RESPONSA_CMD
}

/// The search dialog of the program that is on the screen now: its window and its title.
fn responsa_dialog(exe: &Path) -> Option<(HWND, String)> {
    top_windows().into_iter().find_map(|w| {
        if !unsafe { IsWindowVisible(w) }.as_bool() || class_of(w) != "#32770" {
            return None;
        }
        let t = title_of(w);
        (RESPONSA_DIALOGS.contains(&t.trim()) && exe_of(w).is_some_and(|p| same_file(&p, exe))).then_some((w, t.trim().to_string()))
    })
}

fn wait_for<T>(secs: u64, mut f: impl FnMut() -> Option<T>) -> Option<T> {
    let until = Instant::now() + Duration::from_secs(secs);
    loop {
        if let Some(v) = f() {
            return Some(v);
        }
        if Instant::now() > until {
            return None;
        }
        std::thread::sleep(Duration::from_millis(120));
    }
}

/// The seconds the Responsa Project is given to show a search window: it goes on as soon as the window is there.
const RESPONSA_WAIT: u64 = 25;

fn responsa(exe: &Path, line: &Line) -> Result<()> {
    let main = bring(Prog::Responsa, exe)?;
    let mut dlg = responsa_dialog(exe);
    if dlg.is_none() {
        unsafe { PostMessageW(Some(main), WM_COMMAND, WPARAM(responsa_command(main)), LPARAM(0)) }?;
        // (its newer versions take up to a quarter of a minute to show it)
        dlg = wait_for(RESPONSA_WAIT, || responsa_dialog(exe));
    }
    let Some((mut win, title)) = dlg else { bail!("חלון החיפוש של פרויקט השו\"ת לא נפתח") };
    if title != RESPONSA_ADV {
        // the kinds of search are buttons at the dialog's side; each shows a dialog of its own
        let to = unsafe { GetDlgItem(Some(win), RESPONSA_TO_ADV) }.map_err(|_| anyhow!("לא נמצא המעבר לחיפוש המתקדם"))?;
        unsafe { PostMessageW(Some(to), BM_CLICK, WPARAM(0), LPARAM(0)) }?;
        let adv = wait_for(RESPONSA_WAIT, || responsa_dialog(exe).filter(|(_, t)| t == RESPONSA_ADV));
        let Some((w, _)) = adv else { bail!("החיפוש המתקדם של פרויקט השו\"ת לא נפתח") };
        win = w;
    }
    let boxw = unsafe { GetDlgItem(Some(win), RESPONSA_BOX) }.map_err(|_| anyhow!("לא נמצאה תיבת החיפוש של פרויקט השו\"ת"))?;
    let text = wide(&line.text);
    ask(boxw, WM_SETTEXT, 0, text.as_ptr() as isize).ok_or_else(|| anyhow!("פרויקט השו\"ת אינו עונה"))?;
    // what the box holds now, read back: the search runs only when it is our line
    let mut back = vec![0u16; text.len() + 8];
    let n = ask(boxw, WM_GETTEXT, back.len(), back.as_mut_ptr() as isize).unwrap_or(0);
    if String::from_utf16_lossy(&back[..n.min(back.len())]) != line.text {
        bail!("החיפוש לא נכתב בתיבה של פרויקט השו\"ת");
    }
    unsafe {
        let _ = SetForegroundWindow(win);
    }
    let run = unsafe { GetDlgItem(Some(win), RESPONSA_RUN) }.map_err(|_| anyhow!("לא נמצא הכפתור \"בצע חיפוש\""))?;
    unsafe { PostMessageW(Some(run), BM_CLICK, WPARAM(0), LPARAM(0)) }?;
    Ok(())
}

// ---------------------------------------------------------------- Otzar HaChochma

fn v_self() -> VARIANT {
    let mut v = VARIANT::default();
    // SAFETY: a new VARIANT is empty; it is made a number, 0 = the object itself (CHILDID_SELF)
    unsafe {
        (*v.Anonymous.Anonymous).vt = VT_I4;
        (*v.Anonymous.Anonymous).Anonymous.lVal = 0;
    }
    v
}

fn v_int(v: &VARIANT) -> Option<i32> {
    // SAFETY: the number is read only when the VARIANT says it holds one
    unsafe { (v.Anonymous.Anonymous.vt == VT_I4).then(|| v.Anonymous.Anonymous.Anonymous.lVal) }
}

/// Looks through the page's objects for the editable text of that name. Only the role is read of every object,
/// and the name of the few that are editable texts (reading all of an object, for 2,400 of them, took 5 s).
fn otzar_box(node: &IAccessible, depth: u32, left: &mut u32) -> Option<IAccessible> {
    if *left == 0 || depth > 60 {
        return None;
    }
    *left -= 1;
    let me = v_self();
    // 42 = ROLE_SYSTEM_TEXT, an editable text
    if unsafe { node.get_accRole(&me) }.ok().as_ref().and_then(v_int) == Some(42) && unsafe { node.get_accName(&me) }.is_ok_and(|n| n.to_string().trim() == OTZAR_BOX) {
        return Some(node.clone());
    }
    let count = unsafe { node.accChildCount() }.unwrap_or(0).clamp(0, 4000) as usize;
    if count == 0 {
        return None;
    }
    let mut kids: Vec<VARIANT> = (0..count).map(|_| VARIANT::default()).collect();
    let mut got = 0i32;
    unsafe { AccessibleChildren(node, 0, &mut kids, &mut got) }.ok()?;
    for k in kids.iter().take(got.max(0) as usize) {
        // SAFETY: the object is taken only when the VARIANT says it holds one
        let child = unsafe {
            if k.Anonymous.Anonymous.vt != VT_DISPATCH {
                continue;
            }
            match &*k.Anonymous.Anonymous.Anonymous.pdispVal {
                Some(d) => d.cast::<IAccessible>().ok(),
                None => None,
            }
        };
        if let Some(found) = child.and_then(|c| otzar_box(&c, depth + 1, left)) {
            return Some(found);
        }
    }
    None
}

fn otzar_find(main: HWND) -> Option<IAccessible> {
    let mut raw: *mut core::ffi::c_void = std::ptr::null_mut();
    // 0xFFFFFFFC = OBJID_CLIENT: the window's own content
    unsafe { AccessibleObjectFromWindow(main, 0xFFFF_FFFC, &IAccessible::IID, &mut raw) }.ok()?;
    if raw.is_null() {
        return None;
    }
    // SAFETY: the function gave an IAccessible, which is ours to release
    let root = unsafe { IAccessible::from_raw(raw) };
    let mut left = 30_000u32;
    otzar_box(&root, 0, &mut left)
}

/// The search is often sent by a shortcut (Alt + a letter): what the other program gets while Alt, Ctrl or Shift is
/// still held would be another key there, so the fingers are waited for, three seconds at most.
fn keys_up() {
    let held = || [VK_MENU, VK_CONTROL, VK_SHIFT].iter().any(|k| unsafe { GetAsyncKeyState(k.0 as i32) } < 0);
    let until = Instant::now() + Duration::from_secs(3);
    while held() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn press_enter() {
    let key = |up: bool| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VK_RETURN, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { Default::default() }, time: 0, dwExtraInfo: 0 } } };
    unsafe {
        SendInput(&[key(false), key(true)], std::mem::size_of::<INPUT>() as i32);
    }
}

fn otzar(exe: &Path, line: &Line) -> Result<()> {
    let main = bring(Prog::Otzar, exe)?;
    // the page builds what it tells of itself only once it was asked, and a program just started is still loading
    let boxa = wait_for(25, || otzar_find(main)).ok_or_else(|| anyhow!("תיבת החיפוש של אוצר החכמה לא נמצאה"))?;
    let me = v_self();
    let want = BSTR::from(line.text.as_str());
    let mut written = false;
    for _ in 0..4 {
        unsafe {
            let _ = SetForegroundWindow(main);
            // 1 = SELFLAG_TAKEFOCUS
            let _ = boxa.accSelect(1, &me);
            let _ = boxa.put_accValue(&me, &want);
        }
        std::thread::sleep(Duration::from_millis(150));
        if unsafe { boxa.get_accValue(&me) }.is_ok_and(|v| v == line.text.as_str()) {
            written = true;
            break;
        }
    }
    if !written {
        bail!("החיפוש לא נכתב בתיבה של אוצר החכמה");
    }
    keys_up();
    // Enter goes to whatever has the keyboard: only when that is the box (4 = STATE_SYSTEM_FOCUSED) and the
    // program is the one in front
    let focused = unsafe { boxa.get_accState(&me) }.ok().as_ref().and_then(v_int).is_some_and(|s| s & 4 != 0);
    if !focused || unsafe { GetForegroundWindow() } != main {
        bail!("החיפוש נכתב בתיבה של אוצר החכמה, ונשאר ללחוץ שם Enter");
    }
    press_enter();
    Ok(())
}

// ---------------------------------------------------------------- the whole of it

/// The line is put on the clipboard and into the program's search box, and the search is run there.
pub(super) fn send(prog: Prog, exe: &Path, line: &Line) -> Result<()> {
    let _ = to_clipboard(&line.text);
    keys_up();
    let (exe, text) = (exe.to_path_buf(), Line { text: line.text.clone(), notes: Vec::new(), adjacent: line.adjacent, prefixes: line.prefixes });
    // a thread of its own: the accessibility objects are COM's, which wants a thread it was started on
    std::thread::spawn(move || {
        let com = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok();
        let r = match prog {
            Prog::Responsa => responsa(&exe, &text),
            Prog::Otzar => otzar(&exe, &text),
        };
        if com {
            unsafe { CoUninitialize() };
        }
        r
    })
    .join()
    .map_err(|_| anyhow!("השליחה נכשלה"))?
}
