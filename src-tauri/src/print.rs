//! Printing straight from the program (the owner's choice, Dec 2026: ONE window of the program's own for the
//! whole of printing — printer, pages, copies, both sides, colour, paper — and no second dialog).
//!
//! The window lays the pages out in the page itself (`#pdfPrintBox`, shown only in print), and `print_now`
//! asks WebView2 to print it with the settings chosen (`ICoreWebView2_16::Print`): it goes to the printer
//! without the browser's print dialog. `print_printers` lists the printers (the default first), and
//! `print_caps` what one of them can do (both sides, colour, its paper sizes, whether it prints on paper at all), asked only for the printer
//! chosen, as a network printer may take a while to answer. `print_pdf` writes the same page into a PDF file
//! instead (`ICoreWebView2_7::PrintToPdf`): the pages of a document written in the program (האשכול שלי).

use serde_json::{json, Value};

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}
#[cfg(windows)]
unsafe fn from_wide(p: *const u16) -> String {
    if p.is_null() {
        return String::new();
    }
    let mut n = 0;
    while *p.add(n) != 0 {
        n += 1;
    }
    String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
}

/// `{printers: [name, …], default: name | null}`
#[cfg(windows)]
pub fn printers() -> Value {
    use windows_sys::Win32::Graphics::Printing::{EnumPrintersW, GetDefaultPrinterW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_4W};
    let mut list = Vec::new();
    unsafe {
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let (mut need, mut n) = (0u32, 0u32);
        EnumPrintersW(flags, std::ptr::null(), 4, std::ptr::null_mut(), 0, &mut need, &mut n);
        if need > 0 {
            // (u64 words: the records are read in place, so the buffer must be aligned for them)
            let mut buf = vec![0u64; (need as usize).div_ceil(8)];
            if EnumPrintersW(flags, std::ptr::null(), 4, buf.as_mut_ptr() as *mut u8, need, &mut need, &mut n) != 0 {
                let infos = std::slice::from_raw_parts(buf.as_ptr() as *const PRINTER_INFO_4W, n as usize);
                for i in infos {
                    let name = from_wide(i.pPrinterName);
                    if !name.is_empty() && !list.contains(&name) {
                        list.push(name);
                    }
                }
            }
        }
        let mut len = 0u32;
        GetDefaultPrinterW(std::ptr::null_mut(), &mut len);
        let mut def = None;
        if len > 0 {
            let mut b = vec![0u16; len as usize];
            if GetDefaultPrinterW(b.as_mut_ptr(), &mut len) != 0 {
                def = Some(from_wide(b.as_ptr()));
            }
        }
        if let Some(d) = &def {
            if let Some(k) = list.iter().position(|x| x == d) {
                let d = list.remove(k);
                list.insert(0, d);
            }
        }
        json!({ "printers": list, "default": def })
    }
}
#[cfg(not(windows))]
pub fn printers() -> Value {
    json!({ "printers": [], "default": null })
}

/// Does it print on paper, not into a file? By its port and driver; one that did not tell does not.
#[cfg(windows)]
fn on_paper(printer: &str) -> bool {
    use windows_sys::Win32::Graphics::Printing::{ClosePrinter, GetPrinterW, OpenPrinterW, PRINTER_INFO_2W};
    let name = wide(printer);
    unsafe {
        let mut h = std::mem::zeroed();
        if OpenPrinterW(name.as_ptr(), &mut h, std::ptr::null()) == 0 {
            return false;
        }
        let mut need = 0u32;
        GetPrinterW(h, 2, std::ptr::null_mut(), 0, &mut need);
        // (u64 words: the record is read in place, so the buffer must be aligned for it)
        let mut buf = vec![0u64; (need as usize).div_ceil(8)];
        let ok = need > 0 && GetPrinterW(h, 2, buf.as_mut_ptr() as *mut u8, need, &mut need) != 0;
        ClosePrinter(h);
        if !ok {
            return false;
        }
        let i = &*(buf.as_ptr() as *const PRINTER_INFO_2W);
        okcore::limits::on_paper(printer, &from_wide(i.pPortName), &from_wide(i.pDriverName))
    }
}

/// what a printer can do: `{duplex, color, onPaper, papers: [[name, width mm, height mm], …]}`
#[cfg(windows)]
pub fn caps(printer: &str) -> Value {
    use windows_sys::Win32::Storage::Xps::{DeviceCapabilitiesW, DC_COLORDEVICE, DC_DUPLEX, DC_PAPERNAMES, DC_PAPERSIZE};
    let name = wide(printer);
    unsafe {
        let cap = |c| DeviceCapabilitiesW(name.as_ptr(), std::ptr::null(), c, std::ptr::null_mut(), std::ptr::null());
        let duplex = cap(DC_DUPLEX) == 1;
        let color = cap(DC_COLORDEVICE) == 1;
        let mut papers = Vec::new();
        let n = cap(DC_PAPERNAMES);
        if n > 0 && n < 1000 && cap(DC_PAPERSIZE) == n {
            let n = n as usize;
            let mut names = vec![0u16; n * 64];
            let mut sizes = vec![0i32; n * 2]; // POINT: tenths of a millimetre
            DeviceCapabilitiesW(name.as_ptr(), std::ptr::null(), DC_PAPERNAMES, names.as_mut_ptr(), std::ptr::null());
            DeviceCapabilitiesW(name.as_ptr(), std::ptr::null(), DC_PAPERSIZE, sizes.as_mut_ptr() as *mut u16, std::ptr::null());
            for k in 0..n {
                let raw = &names[k * 64..k * 64 + 64];
                let end = raw.iter().position(|&c| c == 0).unwrap_or(64);
                let nm = String::from_utf16_lossy(&raw[..end]).trim().to_string();
                let (w, h) = (sizes[k * 2], sizes[k * 2 + 1]);
                if !nm.is_empty() && w > 0 && h > 0 {
                    papers.push(json!([nm, w as f64 / 10.0, h as f64 / 10.0]));
                }
            }
        }
        json!({ "duplex": duplex, "color": color, "onPaper": on_paper(printer), "papers": papers })
    }
}
#[cfg(not(windows))]
pub fn caps(_printer: &str) -> Value {
    json!({ "duplex": false, "color": true, "onPaper": false, "papers": [] })
}

#[cfg(windows)]
const OLD: &str = "רכיב התצוגה של Windows (WebView2) ישן מדי להדפסה ישירה";

/// The settings every printing of ours has: the page as it is (backgrounds, no header or footer of the browser's,
/// no margins: the page has its own), on the paper `o.paper` = `[w mm, h mm]` when one is given.
#[cfg(windows)]
unsafe fn page_settings(env: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment, o: &Value) -> Result<webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2PrintSettings, String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use windows_core::Interface;
    let e = |x: windows_core::Error| x.message().to_string();
    let env6: ICoreWebView2Environment6 = env.cast().map_err(|_| OLD.to_string())?;
    let s = env6.CreatePrintSettings().map_err(e)?;
    s.SetShouldPrintBackgrounds(true).map_err(e)?;
    s.SetShouldPrintHeaderAndFooter(false).map_err(e)?;
    s.SetShouldPrintSelectionOnly(false).map_err(e)?;
    s.SetScaleFactor(1.0).map_err(e)?;
    s.SetMarginTop(0.0).map_err(e)?;
    s.SetMarginBottom(0.0).map_err(e)?;
    s.SetMarginLeft(0.0).map_err(e)?;
    s.SetMarginRight(0.0).map_err(e)?;
    if let Some(p) = o["paper"].as_array() {
        let (w, h) = (p.first().and_then(|v| v.as_f64()).unwrap_or(0.0), p.get(1).and_then(|v| v.as_f64()).unwrap_or(0.0));
        if w > 0.0 && h > 0.0 {
            s.SetPageWidth(w / 25.4).map_err(e)?;
            s.SetPageHeight(h / 25.4).map_err(e)?;
        }
    }
    Ok(s)
}

/// Writes the window's own page, as it is printed, into the PDF file `path` (`ICoreWebView2_7::PrintToPdf`),
/// with the settings `o`: `{paper?: [w mm, h mm]}`. The file is written beside its place and put there when it
/// is whole, so a file that was there is never left half written. The answer comes by `done`.
#[cfg(windows)]
pub fn pdf(
    ctl: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
    env: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment,
    path: &str,
    o: &Value,
    done: std::sync::mpsc::Sender<Result<Value, String>>,
) -> Result<(), String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::PrintToPdfCompletedHandler;
    use windows_core::Interface;
    let e = |x: windows_core::Error| x.message().to_string();
    let out = std::path::PathBuf::from(path);
    let mut part = out.clone().into_os_string();
    part.push(".part");
    let part = std::path::PathBuf::from(part);
    unsafe {
        let wv = ctl.CoreWebView2().map_err(e)?;
        let wv7: ICoreWebView2_7 = wv.cast().map_err(|_| OLD.to_string())?;
        let s = page_settings(&env, o)?;
        let w = wide(&part.to_string_lossy());
        let handler = PrintToPdfCompletedHandler::create(Box::new(move |hr, ok| {
            // however it ends, nothing of ours is left beside the user's file; a file that cannot take its place (one of
            // that name is open in another program) is said in words, not by the system's error
            let r = match hr {
                Err(x) => Err(x.message().to_string()),
                Ok(()) if ok => match std::fs::rename(&part, &out) {
                    Ok(()) => Ok(json!({ "ok": true, "size": std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0) })),
                    Err(_) => Err(format!("אין אפשרות לשמור את הקובץ \"{}\". ייתכן שהוא פתוח בתוכנה אחרת: סגרו אותו ונסו שוב, או בחרו שם אחר.", out.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default())),
                },
                Ok(()) => Err("קובץ ה־PDF לא נכתב".to_string()),
            };
            if r.is_err() {
                let _ = std::fs::remove_file(&part);
            }
            let _ = done.send(r);
            Ok(())
        }));
        wv7.PrintToPdf(windows_core::PCWSTR(w.as_ptr()), &s, &handler).map_err(e)?;
    }
    Ok(())
}

/// Prints the window's own page (only `#pdfPrintBox` is shown in print) with the settings `o`:
/// `{printer?, copies?, duplex?: "one"|"long"|"short", color?: bool, paper?: [w mm, h mm]}`.
/// The answer comes by `done` once WebView2 says how it went.
#[cfg(windows)]
pub fn start(
    ctl: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
    env: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment,
    o: &Value,
    done: std::sync::mpsc::Sender<Result<Value, String>>,
) -> Result<(), String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::PrintCompletedHandler;
    use windows_core::Interface;
    let e = |x: windows_core::Error| x.message().to_string();
    unsafe {
        let wv = ctl.CoreWebView2().map_err(e)?;
        let old = |_| OLD.to_string();
        let wv16: ICoreWebView2_16 = wv.cast().map_err(old)?;
        let s = page_settings(&env, o)?;
        let s2: ICoreWebView2PrintSettings2 = s.cast().map_err(old)?;
        if let Some(p) = o["printer"].as_str().filter(|p| !p.is_empty()) {
            let w = wide(p);
            s2.SetPrinterName(windows_core::PCWSTR(w.as_ptr())).map_err(e)?;
        }
        if o["paper"].is_array() {
            s2.SetMediaSize(COREWEBVIEW2_PRINT_MEDIA_SIZE_CUSTOM).map_err(e)?;
        }
        let copies = o["copies"].as_i64().unwrap_or(1).clamp(1, 999) as i32;
        s2.SetCopies(copies).map_err(e)?;
        s2.SetCollation(COREWEBVIEW2_PRINT_COLLATION_COLLATED).map_err(e)?;
        s2.SetPagesPerSide(1).map_err(e)?;
        match o["color"].as_bool() {
            Some(true) => s2.SetColorMode(COREWEBVIEW2_PRINT_COLOR_MODE_COLOR).map_err(e)?,
            Some(false) => s2.SetColorMode(COREWEBVIEW2_PRINT_COLOR_MODE_GRAYSCALE).map_err(e)?,
            None => {}
        }
        match o["duplex"].as_str() {
            Some("one") => s2.SetDuplex(COREWEBVIEW2_PRINT_DUPLEX_ONE_SIDED).map_err(e)?,
            Some("long") => s2.SetDuplex(COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_LONG_EDGE).map_err(e)?,
            Some("short") => s2.SetDuplex(COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_SHORT_EDGE).map_err(e)?,
            _ => {}
        }
        let handler = PrintCompletedHandler::create(Box::new(move |hr, status| {
            let r = match hr {
                Err(x) => Err(x.message().to_string()),
                Ok(()) if status == COREWEBVIEW2_PRINT_STATUS_SUCCEEDED => Ok(json!({ "ok": true })),
                Ok(()) if status == COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE => Err("המדפסת אינה זמינה".to_string()),
                Ok(()) => Err("ההדפסה לא הצליחה".to_string()),
            };
            let _ = done.send(r);
            Ok(())
        }));
        wv16.Print(&s, &handler).map_err(e)?;
    }
    Ok(())
}
