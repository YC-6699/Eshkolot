//! The conversation against a pretend service: what is sent, what comes back, and what the user is told.

use super::*;
use std::io::{BufRead, BufReader, Read, Write};

/// A pretend service on this computer: gives `answers` one after another (status, body), and keeps what it was asked.
fn service(answers: Vec<(u16, String)>) -> Arc<Mutex<Vec<(String, Value)>>> {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    std::env::set_var("OK_GEMINI_URL", format!("http://{}", l.local_addr().unwrap()));
    let asked: Arc<Mutex<Vec<(String, Value)>>> = Default::default();
    let kept = asked.clone();
    std::thread::spawn(move || {
        for (status, body) in answers {
            let (mut s, _) = l.accept().unwrap();
            let mut r = BufReader::new(s.try_clone().unwrap());
            let (mut head, mut len) = (String::new(), 0);
            loop {
                let mut line = String::new();
                r.read_line(&mut line).unwrap();
                if let Some(n) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    len = n.trim().parse().unwrap();
                }
                if line.trim().is_empty() {
                    break;
                }
                head.push_str(&line);
            }
            let mut b = vec![0; len];
            r.read_exact(&mut b).unwrap();
            kept.lock().push((head, serde_json::from_slice(&b).unwrap_or(Value::Null)));
            if status == 0 {
                // an answer that never comes, until the test ends
                std::mem::forget(s);
                continue;
            }
            write!(s, "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        }
    });
    asked
}
fn sse(parts: Vec<Value>) -> (u16, String) {
    let n = parts.len();
    let lines = parts.into_iter().enumerate().map(|(i, p)| {
        let mut c = json!({ "content": { "role": "model", "parts": [p] } });
        if i + 1 == n {
            c["finishReason"] = json!("STOP");
        }
        format!("data: {}\r\n\r\n", json!({ "candidates": [c] }))
    });
    (200, lines.collect())
}
fn ask(data: &Path, id: &str, text: &str) -> String {
    chat_ask(data, crate::contract::args(json!({ "id": id, "text": text }))).unwrap()
}
fn id(id: &str) -> ChatId {
    ChatId { id: id.into() }
}
fn answered(data: &Path, chat: &str) -> ChatShown {
    let t0 = std::time::Instant::now();
    while chat_live(data, id(chat)).unwrap().running {
        assert!(t0.elapsed() < Duration::from_secs(60), "no end");
        std::thread::sleep(Duration::from_millis(20));
    }
    chat_open(data, id(chat)).unwrap()
}

/// One test, as the service's address is the process's.
#[test]
fn a_conversation_from_the_library() {
    let tmp = tempfile::tempdir().unwrap();
    let data = crate::ai::tools::tests::library_of(tmp.path());
    let list = json!({ "models": [{ "name": "models/gemini-9-flash", "displayName": "Gemini 9 Flash", "supportedGenerationMethods": ["generateContent"] }] }).to_string();

    // no key: nothing is asked; a wrong key is not kept
    assert!(chat_ask(&data, crate::contract::args(json!({ "id": "", "text": "שאלה" }))).is_err());
    service(vec![(400, json!({ "error": { "code": 400, "message": "API key not valid", "details": [{ "reason": "API_KEY_INVALID" }] } }).to_string())]);
    let e = chat_key(&data, ChatKey { key: "AIzaWrongWrong".into(), agreed: true }).err().unwrap().to_string();
    assert!(e.contains("אינו תקף") && !chat_status(&data, Nothing {}).unwrap().key);

    // a question: two tools together, then the answer
    let call = |name: &str, args: Value, sign: &str| json!({ "functionCall": { "name": name, "args": args, "id": format!("c-{name}") }, "thoughtSignature": sign });
    let asked = service(vec![
        (200, list),
        (429, json!({ "error": { "code": 429, "details": [{ "retryDelay": "1s" }] } }).to_string()),
        sse(vec![call("eshkolot_search", json!({ "query": "נר חנוכה" }), "sig-1"), call("eshkolot_read", json!({ "book": "ספרים/הלכה/ספר ההלכות.txt", "line": 2 }), "")]),
        sse(vec![json!({ "text": "<title>דין נר חנוכה</title>\n\nכתוב \"מצות נר חנוכה " }), json!({ "text": "נר איש וביתו\". וגם \"אין מדליקין בשום מקום לעולם\" [שם](S99)." })]),
        sse(vec![json!({ "text": "כן." })]),
        (0, String::new()),
    ]);
    let st = chat_key(&data, ChatKey { key: " AIzaGoodGood\n".into(), agreed: true }).unwrap();
    assert!(st.key && st.model == "gemini-9-flash" && st.models[0].name == "Gemini 9 Flash");
    // no key is kept without the terms, and the user's own books are read until he turns it off
    assert!(chat_key(&data, ChatKey { key: "AIzaOther1234".into(), agreed: false }).is_err());
    assert!(st.own && !chat_own(&data, ChatOwn { on: false }).unwrap().own && reach::library(&data, false).unwrap().books.is_empty());
    assert!(use_tool(&data, false, "eshkolot_search", &json!({ "query": "נר חנוכה" })).unwrap().contains("לא נמצאו"));
    assert!(use_tool(&data, false, "eshkolot_read", &json!({ "book": "ספרים/הלכה/ספר ההלכות.txt" })).is_err());
    assert!(chat_own(&data, ChatOwn { on: true }).unwrap().own);
    let chat = ask(&data, "", "מה דין נר חנוכה?");
    let c = answered(&data, &chat);
    let t = &c.turns[0];
    assert_eq!(t.err, "");
    // the title is the model's own (not the question), and is no part of the answer
    assert_eq!(c.title, "דין נר חנוכה");
    assert_eq!(chat_list(&data, Nothing {}).unwrap()[0].title, "דין נר חנוכה");
    assert_eq!(t.a, "כתוב \"מצות נר חנוכה נר איש וביתו\". וגם \"אין מדליקין בשום מקום לעולם\" שם.");
    assert_eq!(t.steps, ["חיפוש: נר חנוכה", "קריאה: ספר ההלכות"]);
    // the quotation that was read is right, and the other one is told
    assert_eq!(t.unread, ["אין מדליקין בשום מקום לעולם"]);
    {
        let asked = asked.lock();
        assert!(asked[0].0.to_ascii_lowercase().contains("x-goog-api-key: aizagoodgood"));
        // the second question of the turn holds the model's parts exactly as they came, and the tools' texts together
        let c = asked[3].1["contents"].as_array().unwrap();
        assert_eq!(c.len(), 3);
        assert_eq!(c[1]["parts"][0]["thoughtSignature"], "sig-1");
        assert_eq!(c[2]["parts"][0]["functionResponse"]["id"], "c-eshkolot_search");
        assert!(c[2]["parts"][1]["functionResponse"]["response"]["result"].as_str().unwrap().contains("נר איש וביתו"));
        assert!(!asked[3].1.to_string().contains(&*tmp.path().to_string_lossy()), "nothing of the computer is sent");
    }

    // a second question in the same conversation: what was said goes with it
    ask(&data, &chat, "בטוח?");
    let c = answered(&data, &chat);
    assert_eq!((c.turns.len(), c.turns[1].a.as_str()), (2, "כן."));
    assert_eq!(asked.lock()[4].1["contents"].as_array().unwrap().len(), 5);
    // the title is asked for until there is one, and then it stays
    let system = |n: usize| asked.lock()[n].1["systemInstruction"].to_string();
    assert!(system(3).contains("<title>") && !system(4).contains("<title>"));
    assert_eq!(c.title, "דין נר חנוכה");

    // stopped while the service is silent: at once, and the question stays
    ask(&data, &chat, "ועוד?");
    assert!(chat_ask(&data, crate::contract::args(json!({ "id": chat, "text": "שוב" }))).is_err());
    assert!(chat_list(&data, Nothing {}).unwrap()[0].running);
    assert!(chat_stop(&data, id(&chat)).unwrap());
    let c = answered(&data, &chat);
    assert_eq!((c.turns[2].q.as_str(), c.turns[2].err.as_str()), ("ועוד?", "נעצר."));

    // the key taken out, the conversation deleted; an id is never a path
    let st = chat_key(&data, ChatKey { key: String::new(), agreed: false }).unwrap();
    assert!(!st.key && st.own);
    assert!(chat_del(&data, id(&chat)).unwrap() && chat_list(&data, Nothing {}).unwrap().is_empty());
    assert!(chat_open(&data, id("../chat")).is_err());
}

#[test]
fn old_turns_are_sent_as_their_words() {
    let t = |a: &str, n: usize| Turn { q: "ש".into(), a: a.into(), raw: vec![json!({ "x": "א".repeat(n) })], ..Default::default() };
    let mut turns = vec![t("א", 10), t("ב", KEEP), t("ג", 100), t("", 5)];
    slim(&mut turns);
    assert_eq!(turns.iter().map(|t| t.raw.len()).collect::<Vec<_>>(), [0, 0, 1, 0]);
    let c = contents(&turns);
    assert_eq!(c.iter().map(|c| c["role"].as_str().unwrap_or("raw")).collect::<Vec<_>>(), ["user", "model", "user", "model", "user", "raw", "user"]);
}

#[test]
fn the_list_reads_only_the_head_of_a_conversation() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("7.json");
    // a title that holds the very letters the head ends with
    let title = r#"מה זה ,"turns":[ כאן"#;
    let mut c = Chat { id: "7".into(), title: title.into(), at: 7, turns: vec![Turn { q: "א".repeat(9000), ..Default::default() }], ..Default::default() };
    put(&file, &c).unwrap();
    let h = head(&file).unwrap();
    assert_eq!((h.id.as_str(), h.title.as_str(), h.at), ("7", title, 7));
    // what follows the head is not read: a file cut after it still has its name
    let whole = std::fs::read(&file).unwrap();
    std::fs::write(&file, &whole[..5000]).unwrap();
    assert_eq!(head(&file).unwrap().title, title);
    // a title longer than the part read
    c.title = "ארוך ".repeat(2000);
    put(&file, &c).unwrap();
    assert_eq!(head(&file).unwrap().title, c.title);
    std::fs::write(&file, b"{").unwrap();
    assert!(head(&file).is_none());
}
