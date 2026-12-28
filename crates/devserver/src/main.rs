//! Development server: the same engine and commands as the desktop app, over HTTP,
//! so the user interface can be tested in an ordinary browser.
//!   devserver <data-dir> <ui-dir> [port]
//!
//! Every connection has its own thread, as every request of the program has its own (Tauri's IPC and
//! its asset protocol), so a slow call never holds up another request or the page's own files.
//! (tiny_http, used before, sometimes left a new connection waiting in its queue until another
//! connection closed: the page's fonts then never came, and a test timed out on its first page.)

use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    // the test server never sends "כתבו לנו" reports to the real address (a test of the sending names its own, see feedback.rs)
    if std::env::var_os("OK_FEEDBACK_TO").is_none() {
        std::env::set_var("OK_FEEDBACK_TO", "http://127.0.0.1:9/feedback");
    }
    // nor does its chat reach the real service (ai/chat/gemini.rs), with whatever key
    if std::env::var_os("OK_GEMINI_URL").is_none() {
        std::env::set_var("OK_GEMINI_URL", "http://127.0.0.1:9");
    }
    // a page in a browser reads its own clipboard: the engine's is the program's, beside WebView2 (clip_read)
    okcore::platform::CLIPBOARD_IN_WINDOW.store(true, std::sync::atomic::Ordering::Relaxed);
    // `devserver --mcp <datadir>`: the bridge an AI program starts (ai/mod.rs), asking a test server that runs
    // on that data folder; it never starts one itself
    if args.get(1).map(|a| a.as_str()) == Some("--mcp") {
        let data = args.get(2).cloned().unwrap_or_else(|| "devdata".into());
        let _ = okcore::ai::bridge(std::path::Path::new(&data), std::io::stdin().lock(), std::io::stdout().lock(), &|| true);
        return;
    }
    let data = args.get(1).cloned().unwrap_or_else(|| "devdata".into());
    let ui = Arc::new(args.get(2).cloned().unwrap_or_else(|| "ui/dist".into()));
    let port = args.get(3).cloned().unwrap_or_else(|| "8790".into());
    let eng = okcore::Engine::open(std::path::Path::new(&data)).expect("engine");
    eng.restart_watcher();
    if !eng.settings().roots.is_empty() {
        eng.start_scan();
    }
    let srv = TcpListener::bind(format!("127.0.0.1:{port}")).expect("server");
    eprintln!("devserver on http://127.0.0.1:{port}");
    for s in srv.incoming().flatten() {
        let (eng, ui) = (eng.clone(), ui.clone());
        std::thread::spawn(move || connection(s, &eng, &ui));
    }
}

struct Req {
    method: String,
    path: String,
    query: String,
    range: Option<String>,
    body: Vec<u8>,
    close: bool,
}

struct Resp {
    code: u16,
    ctype: &'static str,
    headers: Vec<String>,
    body: Vec<u8>,
}

fn resp(code: u16, ctype: &'static str, body: Vec<u8>) -> Resp {
    Resp { code, ctype, headers: vec![], body }
}

/// one connection: its requests one after another (HTTP/1.1 keep-alive), until the browser closes it
fn connection(s: TcpStream, eng: &Arc<okcore::Engine>, ui: &str) {
    let _ = s.set_nodelay(true);
    let Ok(rs) = s.try_clone() else { return };
    let mut r = BufReader::new(rs);
    let mut w = s;
    while let Some(req) = read_request(&mut r) {
        let out = handle(&req, eng, ui);
        let reason = match out.code {
            200 => "OK",
            206 => "Partial Content",
            404 => "Not Found",
            _ => "Error",
        };
        let mut head = format!("HTTP/1.1 {} {reason}\r\nContent-Type: {}\r\nContent-Length: {}\r\n", out.code, out.ctype, out.body.len());
        for h in &out.headers {
            head.push_str(h);
            head.push_str("\r\n");
        }
        if req.close {
            head.push_str("Connection: close\r\n");
        }
        head.push_str("\r\n");
        if w.write_all(head.as_bytes()).and_then(|_| w.write_all(&out.body)).and_then(|_| w.flush()).is_err() || req.close {
            return;
        }
    }
}

fn read_request(r: &mut BufReader<TcpStream>) -> Option<Req> {
    let mut line = String::new();
    if r.read_line(&mut line).ok()? == 0 {
        return None;
    }
    let mut it = line.split_whitespace();
    let method = it.next()?.to_string();
    let url = it.next()?.to_string();
    let http10 = it.next() == Some("HTTP/1.0");
    let (mut len, mut range, mut close) = (0usize, None, http10);
    loop {
        let mut h = String::new();
        if r.read_line(&mut h).ok()? == 0 {
            return None;
        }
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        let Some((k, v)) = h.split_once(':') else { continue };
        let v = v.trim();
        match k.trim().to_ascii_lowercase().as_str() {
            "content-length" => len = v.parse().unwrap_or(0),
            "range" => range = Some(v.to_string()),
            "connection" => close = v.eq_ignore_ascii_case("close"),
            _ => {}
        }
    }
    let mut body = vec![0u8; len];
    r.read_exact(&mut body).ok()?;
    let (path, query) = url.split_once('?').map(|(p, q)| (p.to_string(), q.to_string())).unwrap_or((url, String::new()));
    Some(Req { method, path, query, range, body, close })
}

fn handle(req: &Req, eng: &Arc<okcore::Engine>, ui: &str) -> Resp {
    let path = req.path.as_str();
    if req.method == "POST" && path.starts_with("/api/") {
        let cmd = &path[5..];
        let args: serde_json::Value = serde_json::from_slice(&req.body).unwrap_or(serde_json::Value::Null);
        let (code, out) = match okcore::api::call(eng, cmd, &args) {
            Ok(v) => (200, v.to_string()),
            Err(e) => (500, serde_json::json!({ "error": format!("{e:#}") }).to_string()),
        };
        return resp(code, "application/json; charset=utf-8", out.into_bytes());
    }
    // commands that answer bytes (the program's `call_bin`): a page of a PDF as a picture
    if req.method == "POST" && path.starts_with("/bin/") {
        let args: serde_json::Value = serde_json::from_slice(&req.body).unwrap_or(serde_json::Value::Null);
        return match okcore::api::call_bin(eng, &path[5..], &args) {
            Ok(b) => resp(200, "application/octet-stream", b),
            Err(e) => resp(500, "application/json; charset=utf-8", serde_json::json!({ "error": format!("{e:#}") }).to_string().into_bytes()),
        };
    }
    if path == "/file" {
        let p = req.query.split('&').find_map(|kv| kv.strip_prefix("path=")).map(pct_decode).unwrap_or_default();
        return file_response(&p, req.range.clone());
    }
    // static files of the user interface
    let rel = if path == "/" { "index.html".to_string() } else { pct_decode(path.trim_start_matches('/')) };
    if rel.split(['/', '\\']).any(|c| c == "..") {
        return resp(404, "text/plain", b"not found".to_vec());
    }
    let fp = std::path::Path::new(ui).join(rel);
    match std::fs::read(&fp) {
        Ok(b) => {
            let ct = match fp.extension().and_then(|e| e.to_str()).unwrap_or("") {
                "html" => "text/html; charset=utf-8",
                "js" | "mjs" => "text/javascript",
                "css" => "text/css",
                "svg" => "image/svg+xml",
                "png" => "image/png",
                "ico" => "image/x-icon",
                "wasm" => "application/wasm",
                "json" => "application/json",
                "woff2" => "font/woff2",
                "ttf" => "font/ttf",
                _ => "application/octet-stream",
            };
            resp(200, ct, b)
        }
        Err(_) => resp(404, "text/plain", b"not found".to_vec()),
    }
}

fn file_response(p: &str, range: Option<String>) -> Resp {
    // a book's own file inside a pack (okpack-file:<id>:<pack>), as the program's read_bytes reads it
    if let Some(len) = okcore::okpack::virtual_size(p) {
        let accept = "Accept-Ranges: bytes".to_string();
        let (start, end) = match range.as_deref().and_then(|r| r.strip_prefix("bytes=")) {
            Some(r) => {
                let (a, b) = r.split_once('-').unwrap_or((r, ""));
                let start: u64 = a.parse().unwrap_or(0);
                (start, b.parse::<u64>().map(|e| e + 1).unwrap_or(len).min(len))
            }
            None => (0, len),
        };
        return match okcore::fsx::read_range(p, start, Some(end)) {
            Ok(body) if range.is_some() => Resp { code: 206, ctype: "application/octet-stream", headers: vec![accept, format!("Content-Range: bytes {start}-{}/{len}", end.saturating_sub(1))], body },
            Ok(body) => Resp { code: 200, ctype: "application/octet-stream", headers: vec![accept], body },
            Err(_) => resp(404, "application/octet-stream", vec![]),
        };
    }
    let Ok(mut f) = std::fs::File::open(p) else { return resp(404, "application/octet-stream", vec![]) };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let accept = "Accept-Ranges: bytes".to_string();
    if let Some(r) = range.and_then(|r| r.strip_prefix("bytes=").map(|s| s.to_string())) {
        let (a, b) = r.split_once('-').unwrap_or((&r, ""));
        let start: u64 = a.parse().unwrap_or(0);
        let end: u64 = b.parse().unwrap_or(len.saturating_sub(1)).min(len.saturating_sub(1));
        let mut buf = vec![0u8; (end + 1).saturating_sub(start) as usize];
        let _ = f.seek(SeekFrom::Start(start));
        let _ = f.read_exact(&mut buf);
        return Resp { code: 206, ctype: "application/octet-stream", headers: vec![accept, format!("Content-Range: bytes {start}-{end}/{len}")], body: buf };
    }
    let mut buf = Vec::new();
    let _ = f.read_to_end(&mut buf);
    // a page (the Temple model, mikdash.rs) is shown in a frame, as the program's asset protocol shows it
    let ctype = if p.to_ascii_lowercase().ends_with(".html") { "text/html; charset=utf-8" } else { "application/octet-stream" };
    Resp { code: 200, ctype, headers: vec![accept], body: buf }
}

fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}
