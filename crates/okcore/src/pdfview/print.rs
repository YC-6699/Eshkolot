//! Printing a document straight onto the printer (Dec 2026): PDFium draws each page on the printer's own device
//! (`FPDF_RenderPage`), so letters and lines go out as shapes, at the printer's full sharpness, and a
//! page of text is a small job — where the window's own way sends every page as a picture of 200 or 300 dpi.
//! The window (`37-pdf-print.js`) still decides everything: the printer, the pages on each sheet, copies, both
//! sides, colour and paper; this only puts the sheets on the device. It runs in the last of the drawing threads,
//! so the document on the screen is served meanwhile by the others (when there are others).
//!
//! `pdf_print` answers when the whole job was handed to Windows (or failed: nothing is printed then, the job is
//! called off); `pdf_print_state` says how far it is and `pdf_print_stop` calls it off. One job at a time.
//! Windows only; elsewhere, and when anything fails, the window prints its own way.

use super::*;

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PdfPrintArgs"))]
pub struct PrintArgs {
    path: String,
    /// The printer's name, as `print_printers` lists it.
    printer: String,
    /// The sheets in their order, each the pages on it (from 1) as they stand from left to right: one, or two side by side.
    sheets: Vec<Vec<u32>>,
    #[cfg_attr(test, ts(optional))]
    copies: Option<u32>,
    /// "one" | "long" | "short"; without it, as the printer is set.
    #[cfg_attr(test, ts(optional))]
    duplex: Option<String>,
    /// false = black and white; without it, as the printer is set.
    #[cfg_attr(test, ts(optional))]
    color: Option<bool>,
    /// The paper, `[width mm, height mm]`, one of the printer's own; without it, the printer's usual paper.
    #[cfg_attr(test, ts(optional))]
    paper: Option<Vec<f64>>,
    /// Quarter turns of the document, as it is shown (0–3).
    #[cfg_attr(test, ts(optional))]
    rot: Option<u32>,
    /// The job's name in the printer's queue.
    #[cfg_attr(test, ts(optional))]
    name: Option<String>,
}

/// How far the job is.
#[derive(Serialize, Clone, Copy, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PdfPrintState"))]
pub struct PrintState {
    /// A job runs now.
    pub on: bool,
    /// The sheets already drawn, of `total`.
    pub done: u32,
    pub total: u32,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "PdfPrinted"))]
pub struct Printed {
    pub sheets: u32,
}

static STATE: Mutex<PrintState> = Mutex::new(PrintState { on: false, done: 0, total: 0 });
static STOP: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// `pdf_print`: the sheets onto the printer. Answers when all of them were handed over.
pub(crate) fn pdf_print(data_dir: &Path, a: PrintArgs) -> Result<Printed> {
    let total = a.sheets.len() as u32;
    if total == 0 || a.sheets.iter().any(|s| s.is_empty() || s.len() > 2) {
        bail!("אין מה להדפיס");
    }
    let args = json!({ "path": a.path, "printer": a.printer, "sheets": a.sheets, "copies": a.copies, "duplex": a.duplex, "color": a.color, "paper": a.paper, "rot": a.rot, "name": a.name });
    send(data_dir, args, total).map(|_| Printed { sheets: total })
}

/// The job, given to the drawing thread that prints (`args` as `pdf_print`'s; the tests add `out`, a file for a
/// printer that writes one, so no window asks for its name).
pub(super) fn send(data_dir: &Path, args: Value, total: u32) -> Result<()> {
    {
        let mut s = STATE.lock().unwrap();
        if s.on {
            bail!("הדפסה אחרת עדיין נשלחת");
        }
        *s = PrintState { on: true, done: 0, total };
    }
    STOP.store(false, std::sync::atomic::Ordering::Relaxed);
    let r = handle(data_dir).and_then(|h| {
        let (tx, rx) = crossbeam_channel::bounded(1);
        let stopped = || anyhow!("the PDF engine stopped");
        // the last thread: the first serves the window's other requests about the document shown
        h.ctl[h.ctl.len() - 1].send(("pdf_print".to_string(), args, tx)).map_err(|_| stopped())?;
        rx.recv().map_err(|_| stopped())?
    });
    STATE.lock().unwrap().on = false;
    r.map(|_| ())
}

/// `pdf_print_state`
pub(crate) fn pdf_print_state(_: &Path, _: Nothing) -> Result<PrintState> {
    Ok(*STATE.lock().unwrap())
}

/// `pdf_print_stop`: the job under way is called off (nothing of it is printed).
pub(crate) fn pdf_print_stop(_: &Path, _: Nothing) -> Result<()> {
    STOP.store(true, std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

/// Where a page of `pw` × `ph` stands in the slot `(x, y, w, h)`: as large as the slot takes, in its middle.
/// → `(x, y, w, h)`, whole device units.
#[cfg_attr(not(windows), allow(dead_code))] // (the drawing itself is Windows'; the tests read these everywhere)
fn fit(pw: f64, ph: f64, slot: (f64, f64, f64, f64)) -> (i32, i32, i32, i32) {
    let (x, y, w, h) = slot;
    if pw <= 0.0 || ph <= 0.0 || w <= 0.0 || h <= 0.0 {
        return (x as i32, y as i32, w.max(1.0) as i32, h.max(1.0) as i32);
    }
    let k = (w / pw).min(h / ph);
    let (dw, dh) = ((pw * k).floor().max(1.0), (ph * k).floor().max(1.0));
    ((x + (w - dw) / 2.0).round() as i32, (y + (h - dh) / 2.0).round() as i32, dw as i32, dh as i32)
}

/// A sheet lies on its side for two pages side by side, and for one page that is wider than it is tall.
#[cfg_attr(not(windows), allow(dead_code))] // (the drawing itself is Windows'; the tests read these everywhere)
fn on_its_side(sizes: &[(f64, f64)]) -> bool {
    sizes.len() == 2 || sizes.first().is_some_and(|s| s.0 > s.1)
}

impl Worker {
    /// The page's size as it is shown, turned `rot` quarter turns.
    #[cfg_attr(not(windows), allow(dead_code))]
    fn print_size(&mut self, n: i32, rot: i32) -> Result<(f64, f64)> {
        let (p, _) = self.page(n, false)?;
        let (w, h) = unsafe { ((self.api.FPDF_GetPageWidthF)(p) as f64, (self.api.FPDF_GetPageHeightF)(p) as f64) };
        Ok(if rot % 2 == 1 { (h, w) } else { (w, h) })
    }

    #[cfg(not(windows))]
    pub(super) fn print(&mut self, _: &Value) -> Result<Value> {
        bail!("ההדפסה הישירה פועלת ב־Windows בלבד")
    }

    #[cfg(windows)]
    pub(super) fn print(&mut self, a: &Value) -> Result<Value> {
        use std::sync::atomic::Ordering::Relaxed;
        use win::*;
        type RenderPage = unsafe extern "system" fn(*mut c_void, Page, c_int, c_int, c_int, c_int, c_int, c_int) -> c_int;
        // only the Windows library has it, so it is looked for here and not with the rest
        let render: RenderPage = unsafe { *self.api._lib.get::<RenderPage>(b"FPDF_RenderPage\0")? };
        let sheets: Vec<Vec<i32>> = a["sheets"].as_array().map(|l| l.iter().map(|s| s.as_array().map(|p| p.iter().filter_map(|n| n.as_i64()).map(|n| n as i32 - 1).collect()).unwrap_or_default()).collect()).unwrap_or_default();
        let rot = (a["rot"].as_i64().unwrap_or(0).rem_euclid(4)) as i32;
        let grey = a["color"].as_bool() == Some(false);
        let printer = a["printer"].as_str().unwrap_or("");
        let paper = a["paper"].as_array().and_then(|p| Some((p.first()?.as_f64()?, p.get(1)?.as_f64()?)));
        let mut dm = DevMode::of(printer)?;
        dm.set(a["copies"].as_u64().unwrap_or(1).clamp(1, 999) as i16, a["duplex"].as_str(), a["color"].as_bool(), paper.and_then(|p| paper_id(printer, p).map(|id| (id, p))));
        let mut side = false;
        dm.orient(printer, side);
        let dc = Dc::new(printer, &dm)?;
        let title = a["name"].as_str().filter(|s| !s.is_empty()).unwrap_or("PDF");
        dc.start(title, a["out"].as_str())?;
        let flags = FPDF_ANNOT | FPDF_PRINTING | if grey { FPDF_GRAYSCALE } else { 0 };
        let mut run = || -> Result<()> {
            for (k, sheet) in sheets.iter().enumerate() {
                if STOP.load(Relaxed) {
                    bail!("ההדפסה נעצרה");
                }
                let mut sizes = vec![];
                for &n in sheet {
                    sizes.push(self.print_size(n, rot)?);
                }
                // the sheet's direction is set before its page begins
                if on_its_side(&sizes) != side {
                    side = !side;
                    dm.orient(printer, side);
                    dc.reset(&dm)?;
                }
                dc.page_start()?;
                let (w, h, ox, oy) = dc.sheet();
                let slots = sheet.len() as f64;
                for (i, (&n, &(pw, ph))) in sheet.iter().zip(&sizes).enumerate() {
                    let (x, y, dw, dh) = fit(pw, ph, (i as f64 * w / slots, 0.0, w / slots, h));
                    let (p, _) = self.page(n, false)?;
                    // (the device begins where the printer can print: `ox`, `oy` inside the sheet)
                    if unsafe { render(dc.0, p, x - ox, y - oy, dw, dh, rot, flags) } == 0 {
                        bail!("עמוד {} לא צויר", n + 1);
                    }
                }
                dc.page_end()?;
                STATE.lock().unwrap().done = k as u32 + 1;
            }
            Ok(())
        };
        match run() {
            Ok(()) => {
                dc.end()?;
                Ok(Value::Null)
            }
            Err(e) => {
                dc.abort();
                Err(e)
            }
        }
    }
}

#[cfg_attr(not(windows), allow(dead_code))] // (the drawing itself is Windows'; the tests read these everywhere)
const FPDF_PRINTING: c_int = 0x800;

/// The few calls of Windows' printing this needs, written here as they are in Windows itself.
#[cfg(windows)]
mod win {
    use anyhow::{bail, Result};
    use std::ffi::c_void;

    #[link(name = "winspool")]
    extern "system" {
        fn OpenPrinterW(name: *const u16, out: *mut *mut c_void, defaults: *const c_void) -> i32;
        fn ClosePrinter(printer: *mut c_void) -> i32;
        fn DocumentPropertiesW(wnd: *mut c_void, printer: *mut c_void, name: *const u16, out: *mut c_void, input: *const c_void, mode: u32) -> i32;
        fn DeviceCapabilitiesW(device: *const u16, port: *const u16, what: u16, out: *mut u16, dm: *const c_void) -> i32;
    }
    #[link(name = "gdi32")]
    extern "system" {
        fn CreateDCW(driver: *const u16, device: *const u16, port: *const u16, dm: *const c_void) -> *mut c_void;
        fn ResetDCW(dc: *mut c_void, dm: *const c_void) -> *mut c_void;
        fn DeleteDC(dc: *mut c_void) -> i32;
        fn GetDeviceCaps(dc: *mut c_void, what: i32) -> i32;
        fn StartDocW(dc: *mut c_void, info: *const DocInfo) -> i32;
        fn EndDoc(dc: *mut c_void) -> i32;
        fn AbortDoc(dc: *mut c_void) -> i32;
        fn StartPage(dc: *mut c_void) -> i32;
        fn EndPage(dc: *mut c_void) -> i32;
    }
    #[repr(C)]
    struct DocInfo {
        size: i32,
        name: *const u16,
        output: *const u16,
        datatype: *const u16,
        kind: u32,
    }
    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// The start of Windows' DEVMODEW, the printer's settings (the driver's own part follows it).
    #[repr(C)]
    struct Head {
        device: [u16; 32],
        spec: u16,
        driver: u16,
        size: u16,
        extra: u16,
        fields: u32,
        orientation: i16,
        paper: i16,
        paper_length: i16,
        paper_width: i16,
        scale: i16,
        copies: i16,
        source: i16,
        quality: i16,
        color: i16,
        duplex: i16,
        y_resolution: i16,
        tt: i16,
        collate: i16,
    }
    const DM_ORIENTATION: u32 = 0x1;
    const DM_PAPERSIZE: u32 = 0x2;
    const DM_PAPERLENGTH: u32 = 0x4;
    const DM_PAPERWIDTH: u32 = 0x8;
    const DM_COPIES: u32 = 0x100;
    const DM_COLOR: u32 = 0x800;
    const DM_DUPLEX: u32 = 0x1000;
    const DM_COLLATE: u32 = 0x8000;
    const DM_OUT_BUFFER: u32 = 2;
    const DM_IN_BUFFER: u32 = 8;

    /// The printer's settings as its driver keeps them, with ours put in.
    pub struct DevMode(Vec<u64>);
    impl DevMode {
        pub fn of(printer: &str) -> Result<DevMode> {
            let name = wide(printer);
            unsafe {
                let mut h = std::ptr::null_mut();
                if OpenPrinterW(name.as_ptr(), &mut h, std::ptr::null()) == 0 {
                    bail!("המדפסת אינה זמינה");
                }
                let need = DocumentPropertiesW(std::ptr::null_mut(), h, name.as_ptr(), std::ptr::null_mut(), std::ptr::null(), 0);
                let mut buf = vec![0u64; (need.max(std::mem::size_of::<Head>() as i32) as usize).div_ceil(8) + 1];
                let ok = need > 0 && DocumentPropertiesW(std::ptr::null_mut(), h, name.as_ptr(), buf.as_mut_ptr().cast(), std::ptr::null(), DM_OUT_BUFFER) == 1;
                ClosePrinter(h);
                if !ok {
                    bail!("הגדרות המדפסת לא נקראו");
                }
                Ok(DevMode(buf))
            }
        }
        fn head(&mut self) -> &mut Head {
            unsafe { &mut *self.0.as_mut_ptr().cast::<Head>() }
        }
        pub fn ptr(&self) -> *const c_void {
            self.0.as_ptr().cast()
        }
        /// `paper` = (the printer's own number of it, its size in mm).
        pub fn set(&mut self, copies: i16, duplex: Option<&str>, color: Option<bool>, paper: Option<(i16, (f64, f64))>) {
            let h = self.head();
            h.copies = copies;
            h.collate = 1;
            h.fields |= DM_COPIES | DM_COLLATE;
            if let Some(d) = duplex.and_then(|d| match d {
                "one" => Some(1),
                "long" => Some(2),
                "short" => Some(3),
                _ => None,
            }) {
                h.duplex = d;
                h.fields |= DM_DUPLEX;
            }
            if let Some(c) = color {
                h.color = if c { 2 } else { 1 };
                h.fields |= DM_COLOR;
            }
            if let Some((id, _)) = paper {
                h.paper = id;
                h.fields |= DM_PAPERSIZE;
                h.fields &= !(DM_PAPERLENGTH | DM_PAPERWIDTH);
            }
        }
        /// The sheet upright or on its side; the driver then sets what follows from it.
        pub fn orient(&mut self, printer: &str, side: bool) {
            let h = self.head();
            h.orientation = if side { 2 } else { 1 };
            h.fields |= DM_ORIENTATION;
            let name = wide(printer);
            unsafe {
                let mut p = std::ptr::null_mut();
                if OpenPrinterW(name.as_ptr(), &mut p, std::ptr::null()) != 0 {
                    let io = self.0.as_mut_ptr().cast::<c_void>();
                    DocumentPropertiesW(std::ptr::null_mut(), p, name.as_ptr(), io, io, DM_IN_BUFFER | DM_OUT_BUFFER);
                    ClosePrinter(p);
                }
            }
        }
    }

    /// The printer's own number of the paper of this size (mm), when it has one.
    pub fn paper_id(printer: &str, (w, h): (f64, f64)) -> Option<i16> {
        const DC_PAPERS: u16 = 2;
        const DC_PAPERSIZE: u16 = 3;
        let name = wide(printer);
        unsafe {
            let n = DeviceCapabilitiesW(name.as_ptr(), std::ptr::null(), DC_PAPERS, std::ptr::null_mut(), std::ptr::null());
            if n <= 0 || n > 1000 || DeviceCapabilitiesW(name.as_ptr(), std::ptr::null(), DC_PAPERSIZE, std::ptr::null_mut(), std::ptr::null()) != n {
                return None;
            }
            let n = n as usize;
            let mut ids = vec![0u16; n];
            let mut sizes = vec![0i32; n * 2]; // POINT: tenths of a millimetre
            DeviceCapabilitiesW(name.as_ptr(), std::ptr::null(), DC_PAPERS, ids.as_mut_ptr(), std::ptr::null());
            DeviceCapabilitiesW(name.as_ptr(), std::ptr::null(), DC_PAPERSIZE, sizes.as_mut_ptr().cast(), std::ptr::null());
            (0..n).find(|&k| (sizes[k * 2] as f64 / 10.0 - w).abs() < 0.06 && (sizes[k * 2 + 1] as f64 / 10.0 - h).abs() < 0.06).map(|k| ids[k] as i16)
        }
    }

    /// The printer as a device to draw on. Dropped, it is given back.
    pub struct Dc(pub *mut c_void);
    impl Dc {
        pub fn new(printer: &str, dm: &DevMode) -> Result<Dc> {
            let name = wide(printer);
            let dc = unsafe { CreateDCW(std::ptr::null(), name.as_ptr(), std::ptr::null(), dm.ptr()) };
            if dc.is_null() {
                bail!("המדפסת אינה זמינה");
            }
            Ok(Dc(dc))
        }
        pub fn reset(&self, dm: &DevMode) -> Result<()> {
            if unsafe { ResetDCW(self.0, dm.ptr()) }.is_null() {
                bail!("המדפסת לא קיבלה את כיוון הדף");
            }
            Ok(())
        }
        pub fn start(&self, title: &str, out: Option<&str>) -> Result<()> {
            let name = wide(title);
            let out = out.map(wide);
            let info = DocInfo { size: std::mem::size_of::<DocInfo>() as i32, name: name.as_ptr(), output: out.as_ref().map_or(std::ptr::null(), |o| o.as_ptr()), datatype: std::ptr::null(), kind: 0 };
            if unsafe { StartDocW(self.0, &info) } <= 0 {
                bail!("המדפסת לא קיבלה את ההדפסה");
            }
            Ok(())
        }
        pub fn page_start(&self) -> Result<()> {
            if unsafe { StartPage(self.0) } <= 0 {
                bail!("המדפסת הפסיקה לקבל דפים");
            }
            Ok(())
        }
        pub fn page_end(&self) -> Result<()> {
            if unsafe { EndPage(self.0) } <= 0 {
                bail!("המדפסת הפסיקה לקבל דפים");
            }
            Ok(())
        }
        pub fn end(&self) -> Result<()> {
            if unsafe { EndDoc(self.0) } <= 0 {
                bail!("ההדפסה לא הושלמה");
            }
            Ok(())
        }
        pub fn abort(&self) {
            unsafe { AbortDoc(self.0) };
        }
        /// The whole sheet in the device's units, and where inside it the printer begins to print: `(w, h, x, y)`.
        pub fn sheet(&self) -> (f64, f64, i32, i32) {
            const HORZRES: i32 = 8;
            const VERTRES: i32 = 10;
            const PHYSICALWIDTH: i32 = 110;
            const PHYSICALHEIGHT: i32 = 111;
            const PHYSICALOFFSETX: i32 = 112;
            const PHYSICALOFFSETY: i32 = 113;
            let g = |w| unsafe { GetDeviceCaps(self.0, w) };
            let (mut w, mut h) = (g(PHYSICALWIDTH), g(PHYSICALHEIGHT));
            let (mut x, mut y) = (g(PHYSICALOFFSETX), g(PHYSICALOFFSETY));
            // a device that does not tell of its sheet (a file "printer"): what it prints on is the sheet
            if w <= 0 || h <= 0 {
                (w, h, x, y) = (g(HORZRES), g(VERTRES), 0, 0);
            }
            (w as f64, h as f64, x, y)
        }
    }
    impl Drop for Dc {
        fn drop(&mut self) {
            unsafe { DeleteDC(self.0) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_fills_its_slot_and_stands_in_its_middle() {
        // an A4 page on an A4 sheet at 600 dpi: the whole sheet
        assert_eq!(fit(595.0, 842.0, (0.0, 0.0, 4960.0, 7016.0)), (2, 0, 4957, 7016));
        // a wide page in a tall slot: the full width, in the middle of the height
        let (x, y, w, h) = fit(800.0, 400.0, (0.0, 0.0, 1000.0, 2000.0));
        assert_eq!((x, w, h), (0, 1000, 500));
        assert_eq!(y, 750);
        // the second of two pages side by side begins in the sheet's second half
        let (x, _, w, _) = fit(400.0, 600.0, (3508.0, 0.0, 3508.0, 4960.0));
        assert!(x >= 3508 && x + w <= 7016);
    }

    #[test]
    fn a_sheet_lies_on_its_side_for_two_pages_or_a_wide_one() {
        assert!(!on_its_side(&[(595.0, 842.0)]));
        assert!(on_its_side(&[(842.0, 595.0)]));
        assert!(on_its_side(&[(595.0, 842.0), (595.0, 842.0)]));
    }

    #[test]
    fn nothing_to_print_is_refused_and_no_job_is_left_running() {
        let dir = tempfile::tempdir().unwrap();
        let a = |sheets: Value| crate::contract::args::<PrintArgs>(json!({ "path": "x.pdf", "printer": "p", "sheets": sheets }));
        assert!(pdf_print(dir.path(), a(json!([]))).is_err());
        assert!(pdf_print(dir.path(), a(json!([[1, 2, 3]]))).is_err());
        assert!(!pdf_print_state(dir.path(), Nothing {}).unwrap().on);
    }
}
