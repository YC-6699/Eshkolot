//! "כתבו לנו": the users' feedback, sent from the program.
//!
//! A report goes to the site's small server (`app.json` → `feedbackUrl`, `site/api/feedback.js`),
//! which makes it an issue in the program's private feedback repository, its screenshots saved
//! beside it (`shots/`). Only that server holds the repository's key: the program carries none
//! (a key inside a distributed program can be taken out of it, and that one could read every
//! user's report). Each picture goes in a request of its own, then the report itself.
//! A report that cannot be sent now (no internet, a filter) waits in `<data>/feedback-outbox`
//! and is sent by itself: the window tries again while a report waits (`64-feedback-wait.ts`),
//! when the connection comes back and at every start. The window also takes a picture of the program's window
//! (`screen_capture`, Windows only).

use anyhow::{anyhow, bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Where reports are sent. `OK_FEEDBACK_TO` in the environment names another address (the tests
/// name one that answers nothing, so no test ever sends a report).
fn url() -> String {
    if cfg!(test) {
        return "http://127.0.0.1:9/feedback".into();
    }
    std::env::var("OK_FEEDBACK_TO").ok().filter(|u| !u.trim().is_empty()).unwrap_or_else(|| env!("OK_FEEDBACK_URL").to_string())
}

fn outbox(data: &Path) -> PathBuf {
    data.join("feedback-outbox")
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

/// A report of "כתבו לנו", as the window gives it (and as it waits in the outbox, with the time `at`).
#[derive(Deserialize, Serialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "FeedbackReport"))]
pub struct Report {
    /// what it is about (the window's choice)
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub kind: Option<String>,
    pub text: String,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub email: Option<String>,
    /// the program's version, and what the window knows of the computer
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub version: Option<String>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub info: Option<String>,
    /// up to 5 pictures, each a `data:` address or plain base64
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub images: Option<Vec<String>>,
}

/// What became of a report: sent (the number it got), or kept to be sent later (and why).
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "FeedbackSent"))]
pub struct Sent {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub number: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub queued: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub error: Option<String>,
    /// kept though there is a connection: something answered, but not the server's "taken" (a filter's page, the
    /// server busy or stopped), so the user is not told that he has no internet
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub answered: Option<bool>,
}

/// Why a report was not sent: for now (`Offline`: nothing answered; `Later`: a filter, the server busy or stopped;
/// the report waits and is tried again), or never (the server read it and refused it, and would answer the same every time: a
/// picture too heavy, the computer's clock days ahead).
enum Fail {
    Offline(anyhow::Error),
    Later(anyhow::Error),
    Never(anyhow::Error),
}
use Fail::{Later, Never, Offline};

/// Sends the report, or keeps it to send later.
pub fn send(data: &Path, a: &Report) -> Result<Sent> {
    send_to(&url(), data, a)
}

fn send_to(url: &str, data: &Path, a: &Report) -> Result<Sent> {
    let text = a.text.trim();
    if text.is_empty() {
        bail!("לא נכתב דבר");
    }
    if text.len() > 60_000 {
        bail!("ההודעה ארוכה מדי");
    }
    if a.images.as_ref().map_or(0, |v| v.len()) > 5 {
        bail!("אפשר לצרף עד 5 תמונות");
    }
    let mut rep = serde_json::to_value(a)?;
    rep["at"] = json!(now_ms() as u64);
    match post(url, &rep) {
        Ok(n) => {
            note_sent(data, &rep);
            Ok(Sent { ok: true, number: Some(n), queued: None, error: None, answered: None })
        }
        // said to the user now, while the window still holds what was written: waiting would never send it
        Err(Never(e)) => Err(e),
        Err(e @ (Offline(_) | Later(_))) => {
            let answered = matches!(e, Later(_));
            let (Offline(e) | Later(e) | Never(e)) = e;
            // kept, and sent when it can be; whole at once, as another window may be sending what waits
            let dir = outbox(data);
            std::fs::create_dir_all(&dir)?;
            let f = dir.join(format!("{}.json", now_ms()));
            let part = f.with_extension("part");
            std::fs::write(&part, serde_json::to_vec(&rep)?)?;
            std::fs::rename(&part, &f)?;
            Ok(Sent { ok: false, number: None, queued: Some(true), error: Some(e.to_string()), answered: Some(answered) })
        }
    }
}

/// How many waiting reports were sent now, and how many still wait.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "FeedbackFlushed"))]
pub struct Flushed {
    pub sent: u32,
    pub left: u32,
    /// what is left was answered by something that is not the server's "taken" (a filter, a busy server): there is a
    /// connection, so trying every few minutes would only send the same again. So too a report whose file cannot be read
    pub answered: bool,
}

/// Sends the reports that waited (asked by the window, in the background). One at a time: two together would send
/// a report twice.
pub fn flush(data: &Path) -> Result<Flushed> {
    static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    flush_to(&url(), data)
}

fn flush_to(url: &str, data: &Path) -> Result<Flushed> {
    let dir = outbox(data);
    let mut sent = 0;
    let mut left = 0;
    let mut answered = false;
    if let Ok(rd) = std::fs::read_dir(&dir) {
        let mut files: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
        files.sort();
        for (i, f) in files.iter().enumerate() {
            // a file that cannot be read now (held by an antivirus) waits; only one that is no report is removed
            let Ok(bytes) = std::fs::read(f) else {
                left += 1;
                answered = true;
                continue;
            };
            let Ok(rep) = serde_json::from_slice::<Value>(&bytes) else {
                let _ = std::fs::remove_file(f);
                continue;
            };
            // one with pictures that was tried many times goes on without them: they are what is heavy to send again and
            // again, and maybe what is stopped on the way. Its time stays, so the server knows it if it did arrive
            let tries = f.with_extension("tries");
            let n = std::fs::read_to_string(&tries).ok().and_then(|t| t.trim().parse::<u32>().ok()).unwrap_or(0);
            let mut res = if n >= PIC_TRIES { post(url, &no_pics(&rep)) } else { post(url, &rep) };
            if let Err(Never(_)) = res {
                // the server will never take this report as it is; its words still can arrive: without the
                // pictures, and with the time of now
                res = post(url, &plain(&rep));
            }
            match res {
                Ok(_) => {
                    // removed first: a report that cannot be noted is still never sent twice
                    let _ = std::fs::remove_file(f);
                    let _ = std::fs::remove_file(&tries);
                    note_sent(data, &rep);
                    sent += 1;
                }
                // nor so: it is put aside (never tried again, never counted), so it does not hold up those after it
                Err(Never(_)) => {
                    let _ = std::fs::rename(f, f.with_extension("refused"));
                    let _ = std::fs::remove_file(&tries);
                }
                // something answered, but not "taken": it waits, and those after it still have their turn (one
                // whose words a filter stops, or whose answer never comes back, once held up all of them)
                Err(Later(_)) => {
                    let _ = std::fs::write(&tries, (n + 1).to_string());
                    answered = true;
                    left += 1;
                }
                Err(Offline(_)) => {
                    answered = false;
                    left += (files.len() - i) as u32;
                    break;
                }
            }
        }
    }
    Ok(Flushed { sent, left, answered })
}

/// After so many tries that something answered without taking it, a waiting report goes without its pictures (the
/// pauses between the tries grow, so this is many hours of them).
const PIC_TRIES: u32 = 8;

/// A waiting report's words alone, with the time of now.
fn plain(rep: &Value) -> Value {
    let mut r = no_pics(rep);
    r["at"] = json!(now_ms() as u64);
    r
}

/// A waiting report without its pictures, and a line saying so with the computer's details.
fn no_pics(rep: &Value) -> Value {
    let mut r = rep.clone();
    let had = r.get("images").and_then(|v| v.as_array()).is_some_and(|v| !v.is_empty());
    r["images"] = Value::Null;
    if had {
        let info = r.get("info").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        r["info"] = json!(format!("{info}{}התמונות שצורפו לא התקבלו בשרת", if info.is_empty() { "" } else { " · " }));
    }
    r
}

/// The reports kept for "מה כבר שלחתי" are the last ones.
const SENT_KEEP: usize = 200;

/// A report the user wrote, as it is listed for him ("מה כבר שלחתי").
#[derive(Serialize, Deserialize, Clone)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "FeedbackMine"))]
pub struct Mine {
    /// when it was written (ms)
    #[cfg_attr(test, ts(type = "number"))]
    pub at: u64,
    pub kind: String,
    pub text: String,
    /// how many pictures went with it (the pictures themselves are not kept)
    pub pics: usize,
    /// "sent", "waits" (it will be sent by itself), or "refused" (the server would not take it)
    pub state: String,
}

fn mine(rep: &Value, state: &str) -> Mine {
    let g = |k: &str| rep.get(k).and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let pics = rep.get("images").and_then(|v| v.as_array()).map_or(0, |v| v.len());
    Mine { at: rep.get("at").and_then(|v| v.as_u64()).unwrap_or(0), kind: g("kind"), text: g("text"), pics, state: state.into() }
}

fn sent_file(data: &Path) -> PathBuf {
    data.join("feedback-sent.json")
}

fn read_sent(data: &Path) -> Vec<Mine> {
    std::fs::read(sent_file(data)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

/// Notes a report that arrived, for the user's own list. A failure here is no failure of the sending.
fn note_sent(data: &Path, rep: &Value) {
    // held only by those that note (the list is read without it: the file is put in place whole)
    static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = read_sent(data);
    all.push(mine(rep, "sent"));
    let from = all.len().saturating_sub(SENT_KEEP);
    let part = sent_file(data).with_extension("part");
    if let Ok(b) = serde_json::to_vec(&all[from..]) {
        let _ = std::fs::write(&part, b).and_then(|_| std::fs::rename(&part, sent_file(data)));
    }
}

/// Every report the user wrote on this computer, the newest first: those that arrived, and those that still wait.
pub fn list(data: &Path) -> Vec<Mine> {
    let mut all = read_sent(data);
    if let Ok(rd) = std::fs::read_dir(outbox(data)) {
        for p in rd.flatten().map(|e| e.path()) {
            let state = match p.extension().and_then(|x| x.to_str()) {
                Some("json") => "waits",
                Some("refused") => "refused",
                _ => continue,
            };
            if let Some(rep) = std::fs::read(&p).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) {
                all.push(mine(&rep, state));
            }
        }
    }
    all.sort_by_key(|m| std::cmp::Reverse(m.at));
    all
}

/// How many reports wait to be sent.
pub fn pending(data: &Path) -> usize {
    std::fs::read_dir(outbox(data)).map(|rd| rd.flatten().filter(|e| e.path().extension().is_some_and(|x| x == "json")).count()).unwrap_or(0)
}

fn api(url: &str, body: &Value) -> Result<Value, Fail> {
    if url.is_empty() {
        return Err(Later(anyhow!("לא הוגדר לאן לשלוח משוב")));
    }
    let bytes = serde_json::to_vec(body).map_err(|e| Never(e.into()))?;
    let res = crate::packget::agent().post(url).header("User-Agent", "eshkolot-feedback").header("Content-Type", "application/json").send(bytes.as_slice()).map_err(|e| Offline(anyhow!("אין חיבור לאינטרנט, או שהשרת לא ענה ({e})")))?;
    let st = res.status().as_u16();
    // the server says "taken" in a header too: an answer whose body was changed or cut on its way (a filter) still
    // tells that the report arrived, and it is not sent again
    let taken = res.headers().get("x-feedback-taken").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u64>().ok());
    let mut res = res;
    let txt = res.body_mut().with_config().limit(1024 * 1024).read_to_string().unwrap_or_default();
    let v: Value = serde_json::from_str(&txt).unwrap_or(Value::Null);
    match st {
        200..=299 => {
            // a filter's own page instead of the server's answer is not "sent"
            if v.get("ok").and_then(|x| x.as_bool()) != Some(true) {
                if let Some(n) = taken {
                    return Ok(json!({ "ok": true, "number": n }));
                }
                return Err(Later(anyhow!("השרת לא ענה כמצופה")));
            }
            Ok(v)
        }
        // the server's own "no" to what was sent (`site/api/feedback.js` answers so, with the reason as `error`);
        // the same code from anything else on the way (a filter's page) is not its answer
        400 | 413 if v.get("error").is_some_and(|e| e.is_string()) || st == 413 => Err(Never(anyhow!("השרת לא קיבל את ההודעה (שגיאה {st})"))),
        429 => Err(Later(anyhow!("נשלחו הודעות רבות מדי בזמן קצר; ההודעה תישלח מאוחר יותר"))),
        s => Err(Later(anyhow!("השרת החזיר שגיאה {s}"))),
    }
}

fn post(url: &str, rep: &Value) -> Result<u64, Fail> {
    let g = |k: &str| rep.get(k).and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let at = rep.get("at").and_then(|v| v.as_u64()).unwrap_or(0);
    let mut shots = Vec::new();
    if let Some(imgs) = rep.get("images").and_then(|v| v.as_array()) {
        for (i, im) in imgs.iter().enumerate() {
            let Some(src) = im.as_str() else { continue };
            let b64 = src.split_once("base64,").map(|x| x.1).unwrap_or(src);
            let ext = if src.starts_with("data:image/jpeg") { "jpg" } else { "png" };
            // sent again by a later try of this report, the server keeps the one it has
            api(url, &json!({ "op": "shot", "at": at, "n": i + 1, "ext": ext, "data": b64 })).map_err(|e| match e {
                Never(_) => Never(anyhow!("תמונה {} לא התקבלה בשרת: היא כבדה מדי, או שאינה תמונה רגילה. אפשר להסיר אותה ולשלוח שוב. (אם כל התמונות נדחות, כדאי לבדוק שהתאריך והשעה במחשב נכונים.)", i + 1)),
                e => e,
            })?;
            shots.push(json!([i + 1, ext]));
        }
    }
    let v = api(url, &json!({ "op": "report", "at": at, "kind": g("kind"), "text": g("text"), "email": g("email"), "version": g("version"), "info": g("info"), "shots": shots })).map_err(|e| match e {
        Never(e) => Never(anyhow!("{e}. כדאי לבדוק שהתאריך והשעה במחשב נכונים, ולשלוח שוב.")),
        e => e,
    })?;
    Ok(v.get("number").and_then(|n| n.as_u64()).unwrap_or(0))
}

/// base64 of bytes (for the picture shown in the window and sent to the server).
pub fn b64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(data.len() * 4 / 3 + 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(T[(n >> 18) as usize & 63] as char);
        s.push(T[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    s
}

fn png(w: u32, h: u32, rgba: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w, h);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Fast);
        enc.write_header()?.write_image_data(rgba)?;
    }
    Ok(out)
}

/// A picture of the window: a PNG as a `data:` address, and its size in pixels.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ScreenShot"))]
pub struct Shot {
    pub png: String,
    pub w: u32,
    pub h: u32,
}

/// A picture of the program's window (the window in front, which is the program's own when the
/// user presses the button).
pub fn capture() -> Result<Shot> {
    let (w, h, rgba) = grab()?;
    let p = png(w, h, &rgba)?;
    Ok(Shot { png: format!("data:image/png;base64,{}", b64(&p)), w, h })
}

#[cfg(windows)]
fn grab() -> Result<(u32, u32, Vec<u8>)> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowRect};
    unsafe {
        let hwnd = GetForegroundWindow();
        let mut r = RECT::default();
        GetWindowRect(hwnd, &mut r)?;
        // only the part on the screens
        let w = (r.right - r.left).max(1);
        let h = (r.bottom - r.top).max(1);
        if w > 16000 || h > 16000 {
            bail!("גודל חלון לא תקין");
        }
        let sdc = GetDC(None);
        let mdc = CreateCompatibleDC(Some(sdc));
        let bmp = CreateCompatibleBitmap(sdc, w, h);
        let old = SelectObject(mdc, bmp.into());
        let ok = BitBlt(mdc, 0, 0, w, h, Some(sdc), r.left, r.top, SRCCOPY | CAPTUREBLT);
        let mut bi = BITMAPINFO::default();
        bi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        bi.bmiHeader.biWidth = w;
        bi.bmiHeader.biHeight = -h; // top-down
        bi.bmiHeader.biPlanes = 1;
        bi.bmiHeader.biBitCount = 32;
        bi.bmiHeader.biCompression = BI_RGB.0;
        let mut buf = vec![0u8; (w * h * 4) as usize];
        let lines = GetDIBits(mdc, bmp, 0, h as u32, Some(buf.as_mut_ptr() as *mut _), &mut bi, DIB_RGB_COLORS);
        SelectObject(mdc, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mdc);
        ReleaseDC(None, sdc);
        ok?;
        if lines == 0 {
            bail!("לא ניתן לצלם את החלון");
        }
        for px in buf.as_chunks_mut::<4>().0 {
            px.swap(0, 2);
            px[3] = 255;
        }
        Ok((w as u32, h as u32, buf))
    }
}

#[cfg(not(windows))]
fn grab() -> Result<(u32, u32, Vec<u8>)> {
    bail!("צילום החלון זמין רק ב-Windows")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn base64_matches() {
        assert_eq!(b64(b""), "");
        assert_eq!(b64(b"f"), "Zg==");
        assert_eq!(b64(b"fo"), "Zm8=");
        assert_eq!(b64(b"foo"), "Zm9v");
        assert_eq!(b64(b"foobar"), "Zm9vYmFy");
    }
    #[test]
    fn png_writes() {
        let p = png(2, 1, &[255, 0, 0, 255, 0, 255, 0, 255]).unwrap();
        assert_eq!(&p[1..4], b"PNG");
    }
    #[test]
    fn unsent_waits() {
        let d = tempfile::tempdir().unwrap();
        let r = send(d.path(), &Report { kind: Some("bug".into()), text: "בדיקה".into(), ..Default::default() }).unwrap();
        assert_eq!((r.ok, r.queued, r.answered), (false, Some(true), Some(false)));
        assert_eq!(pending(d.path()), 1);
        // the report waits as it was given, with its time
        let kept = std::fs::read_dir(outbox(d.path())).unwrap().flatten().next().unwrap().path();
        let kept: Value = serde_json::from_slice(&std::fs::read(kept).unwrap()).unwrap();
        assert_eq!((kept["kind"].as_str(), kept["text"].as_str()), (Some("bug"), Some("בדיקה")));
        assert!(kept["at"].as_u64().unwrap() > 0);
        assert!(send(d.path(), &Report { text: "  ".into(), ..Default::default() }).is_err());
    }

    /// A pretend server of the site: it answers every request by `answer(the request's JSON)` → (status, body),
    /// and keeps what it was asked. Returns its address.
    fn server(answer: impl Fn(&Value) -> (u16, Value) + Send + 'static) -> (String, std::sync::Arc<std::sync::Mutex<Vec<Value>>>) {
        use std::io::{BufRead, BufReader, Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/api/feedback", l.local_addr().unwrap());
        let asked = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let seen = asked.clone();
        std::thread::spawn(move || {
            for c in l.incoming().flatten() {
                let mut r = BufReader::new(c);
                let mut len = 0;
                let mut line = String::new();
                while r.read_line(&mut line).is_ok_and(|n| n > 2) {
                    if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        len = v.trim().parse().unwrap_or(0);
                    }
                    line.clear();
                }
                let mut body = vec![0; len];
                if r.read_exact(&mut body).is_err() {
                    continue;
                }
                let req: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
                let (st, out) = answer(&req);
                seen.lock().unwrap().push(req);
                let out = out.to_string();
                let _ = write!(r.get_mut(), "HTTP/1.1 {st} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{out}", out.len());
            }
        });
        (url, asked)
    }
    const PIC: &str = "data:image/png;base64,iVBORw0KGgo=";

    #[test]
    fn a_report_the_server_refuses_is_said_at_once_and_never_waits() {
        let d = tempfile::tempdir().unwrap();
        // the server refuses every picture, as it does one that is too heavy
        let (url, _) = server(|r| if r["op"] == "shot" { (400, json!({ "error": "shot" })) } else { (200, json!({ "ok": true, "number": 7 })) });
        let with = Report { text: "עם תמונה".into(), images: Some(vec![PIC.into()]), ..Default::default() };
        let e = send_to(&url, d.path(), &with).err().expect("the user is told").to_string();
        assert!(e.contains("תמונה 1"), "{e}");
        assert_eq!(pending(d.path()), 0);
        // without it the report is taken
        let r = send_to(&url, d.path(), &Report { text: "בלי".into(), ..Default::default() }).unwrap();
        assert_eq!((r.ok, r.number), (true, Some(7)));
        // a server that stopped, a filter's page with the same code, too many reports: these wait
        for (st, body) in [(502, json!({ "error": "github 500" })), (400, json!("<html>")), (429, json!({ "error": "too many" })), (200, json!("<html>"))] {
            let d = tempfile::tempdir().unwrap();
            let (url, _) = server(move |_| (st, body.clone()));
            let r = send_to(&url, d.path(), &with).unwrap();
            assert_eq!((r.ok, r.queued, r.answered, pending(d.path())), (false, Some(true), Some(true), 1), "{st}");
        }
    }

    #[test]
    fn a_waiting_report_the_server_refuses_does_not_hold_up_the_others() {
        let d = tempfile::tempdir().unwrap();
        let dead = "http://127.0.0.1:9/feedback";
        // three reports waited while there was no internet: one with a picture, one plain, one the server never takes
        for (text, images) in [("ראשונה", Some(vec![PIC.to_string()])), ("שנייה", None), ("נדחית תמיד", None)] {
            let r = send_to(dead, d.path(), &Report { text: text.into(), info: Some("Windows".into()), images, ..Default::default() }).unwrap();
            assert_eq!(r.queued, Some(true));
            std::thread::sleep(std::time::Duration::from_millis(3)); // a file's name is its time
        }
        assert_eq!(pending(d.path()), 3);
        let (url, asked) = server(|r| if r["op"] == "shot" || r["text"] == "נדחית תמיד" { (400, json!({ "error": "no" })) } else { (200, json!({ "ok": true, "number": 1 })) });
        let f = flush_to(&url, d.path()).unwrap();
        assert_eq!((f.sent, f.left, pending(d.path())), (2, 0, 0));
        let asked = asked.lock().unwrap();
        let reports: Vec<&Value> = asked.iter().filter(|r| r["op"] == "report").collect();
        // the first went without its picture, and says so; the second as it was; the third was tried twice and put aside
        assert_eq!(reports[0]["text"], "ראשונה");
        assert_eq!(reports[0]["shots"], json!([]));
        assert_eq!(reports[0]["info"], "Windows · התמונות שצורפו לא התקבלו בשרת");
        assert_eq!((&reports[1]["text"], &reports[1]["info"]), (&json!("שנייה"), &json!("Windows")));
        assert_eq!(reports.len(), 4);
        let aside = std::fs::read_dir(outbox(d.path())).unwrap().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "refused")).count();
        assert_eq!(aside, 1);
        // while there is no answer at all every report waits, in its order
        let d = tempfile::tempdir().unwrap();
        send_to(dead, d.path(), &Report { text: "א".into(), ..Default::default() }).unwrap();
        let f = flush_to(dead, d.path()).unwrap();
        assert_eq!((f.sent, f.left, f.answered, pending(d.path())), (0, 1, false, 1));
        // a filter's page: there is a connection, and the report still waits
        let (url, _) = server(|_| (200, json!("<html>")));
        let f = flush_to(&url, d.path()).unwrap();
        assert_eq!((f.sent, f.left, f.answered), (0, 1, true));
        // the same page, but the server's header came through: it arrived, and is not sent again
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", l.local_addr().unwrap());
        std::thread::spawn(move || {
            use std::io::{Read, Write};
            for mut c in l.incoming().flatten() {
                let mut buf = [0; 4096];
                let mut got = Vec::new();
                while !got.ends_with(b"}") {
                    match c.read(&mut buf) {
                        Ok(n) if n > 0 => got.extend_from_slice(&buf[..n]),
                        _ => break,
                    }
                }
                let _ = write!(c, "HTTP/1.1 200 X\r\nX-Feedback-Taken: 5\r\nContent-Length: 6\r\nConnection: close\r\n\r\n<html>");
            }
        });
        let f = flush_to(&url, d.path()).unwrap();
        assert_eq!((f.sent, f.left, pending(d.path())), (1, 0, 0));
        // one whose answer is always spoilt does not hold up the next
        let d = tempfile::tempdir().unwrap();
        for text in ["נחסמת", "עוברת"] {
            send_to(dead, d.path(), &Report { text: text.into(), ..Default::default() }).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(3));
        }
        let (url, _) = server(|r| if r["text"] == "נחסמת" { (200, json!("<html>")) } else { (200, json!({ "ok": true, "number": 1 })) });
        let f = flush_to(&url, d.path()).unwrap();
        assert_eq!((f.sent, f.left, f.answered), (1, 1, true));
        // one with a picture that is stopped every time goes at last without it, at its own time
        let d2 = tempfile::tempdir().unwrap();
        send_to(dead, d2.path(), &Report { text: "עם תמונה".into(), images: Some(vec![PIC.into()]), ..Default::default() }).unwrap();
        let at = list(d2.path())[0].at;
        let (url, asked) = server(|r| if r["op"] == "shot" { (200, json!("<html>")) } else { (200, json!({ "ok": true, "number": 1 })) });
        for _ in 0..PIC_TRIES {
            assert_eq!(flush_to(&url, d2.path()).unwrap().left, 1);
        }
        assert_eq!(flush_to(&url, d2.path()).unwrap().sent, 1);
        let last = asked.lock().unwrap().last().cloned().unwrap();
        assert_eq!((&last["op"], &last["at"], &last["shots"]), (&json!("report"), &json!(at), &json!([])));
        assert_eq!(std::fs::read_dir(outbox(d2.path())).unwrap().count(), 0);
        // the user's own list: what arrived and what waits, the newest first
        let l = list(d.path());
        assert_eq!(l.iter().map(|m| (m.text.as_str(), m.state.as_str())).collect::<Vec<_>>(), [("עוברת", "sent"), ("נחסמת", "waits")]);
        // a waiting file that cannot be read (here a folder of that name): no reason to try every few minutes
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(outbox(d.path()).join("1.json")).unwrap();
        let f = flush_to(dead, d.path()).unwrap();
        assert_eq!((f.sent, f.left, f.answered), (0, 1, true));
    }
}
