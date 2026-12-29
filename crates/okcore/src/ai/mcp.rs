//! The Model Context Protocol, as much of it as a server of tools needs: JSON-RPC 2.0, a message a line on the
//! process's standard streams. It answers both forms of the protocol in use: the one that begins with
//! `initialize` (up to 2025-11-25) and the stateless one (2026-07-28: `server/discover`, each request carrying
//! its protocol version in `_meta`). Nothing here needs the engine: a tool is asked for through `call`.

use anyhow::Result;
use serde_json::{json, Value};

/// The versions answered, the newest first.
const VERSIONS: &[&str] = &["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/// The newest version that begins with `initialize`.
const HANDSHAKE: &str = "2025-11-25";
const META_VERSION: &str = "io.modelcontextprotocol/protocolVersion";
/// The server's name among the AI program's servers, and the first part of every tool's name.
pub const SERVER: &str = "eshkolot";

/// The guidance the AI reads: the server's instructions, and the answer of the tool `eshkolot_guide`.
pub fn guide() -> String {
    include_str!("guide.md").replace("@APP@", super::app_name())
}

fn tool(name: &str, title: &str, about: &str, props: Value, required: &[&str]) -> Value {
    json!({
        "name": name,
        "title": title,
        "description": about,
        "inputSchema": { "type": "object", "properties": props, "required": required },
        "annotations": { "title": title, "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false },
    })
}

/// The tools, each with the words by which the AI knows when to use it.
pub fn tools() -> Value {
    let book = json!({ "type": "string", "description": "The book: its `book` value exactly as another tool gave it (its place in the library), or the book's Hebrew name (e.g. \"משנה ברורה\"). An ambiguous name is answered with a list to choose from." });
    let line = json!({ "type": "integer", "description": "A line number of the book, as the search and the reading tools give it (`line`)." });
    json!([
        tool(
            "eshkolot_guide",
            "הנחיות העבודה עם הספרייה",
            "How to work with the user's Torah library: the rules of citing (never from memory, always with the place), the way of searching, and the search modes. Read it once before the first use of the other eshkolot tools in a conversation.",
            json!({}),
            &[],
        ),
        tool(
            "eshkolot_search",
            "חיפוש בספרייה",
            "Full-text search in the Torah library installed on the user's computer (tens of thousands of Hebrew and Aramaic books: Tanakh and its commentaries, Mishna, Talmud, Midrash, Halakha, responsa, Kabbalah, Musar, Hasidut…). Use it for every question about what the sources say, where something is written, or who says it; do not answer such questions from memory. Returns the number of lines found, where they are by section, and the best lines, each with its book, place, `book` and `line` values and the words around the match. A \"line\" is a paragraph: a verse, a mishna, a passage of Gemara, a seif. Write Hebrew without niqqud; 2–4 key words give the best results. Read a result's passage with eshkolot_read before quoting it.",
            json!({
                "query": { "type": "string", "description": "The words to search, in Hebrew/Aramaic, without niqqud. In mode `smart` a free question may be written (question and joining words are left out). In mode `syntax`: the search syntax (see eshkolot_guide)." },
                "mode": { "type": "string", "enum": ["smart", "words", "exact", "phrase", "syntax"], "description": "smart (default): every word also in its inflections and root, sure abbreviations opened, and after the full lines also lines lacking one word. words: all the words, with prefixes, endings and full/defective spelling. exact: all the words exactly as written, anywhere in the line. phrase: the words side by side, exactly (for finding the source of a quotation). syntax: the full search syntax." },
                "in": { "type": "array", "items": { "type": "string" }, "description": "Limit the search: folders of the library (\"מקרא\", \"תלמוד בבלי\", \"הלכה/שולחן ערוך\"; see eshkolot_library) and/or books (a `book` value or a name). Omit to search the whole library." },
                "limit": { "type": "integer", "description": "How many results to return (default 15, at most 60)." },
                "offset": { "type": "integer", "description": "Skip this many results (for the next page; at most 500: to reach other results narrow the search instead)." },
                "per_book": { "type": "integer", "description": "At most this many results from one book (default 2, at most 30). Raise it when searching inside one book." },
                "sort": { "type": "string", "enum": ["relevance", "library", "period"], "description": "relevance (default): the best lines first. period: the best lines of each period, the earliest first (Tanakh, the Sages, Geonim, Rishonim, Acharonim, contemporary), and a plain statement when no early source has the words; use it for \"what is the source of…\" and \"who was the first to say…\". library: in the library's own order, which inside a section is the order of the generations." },
                "period": { "type": "array", "items": { "type": "string", "enum": ["תנ\"ך", "חז\"ל", "גאונים", "ראשונים", "אחרונים", "מחברי זמננו"] }, "description": "Only books of these periods." },
                "author": { "type": "string", "description": "Only the books of this author, by any of the names people use (\"החיד\"א\", \"רבי עקיבא איגר\")." },
                "notes": { "type": "boolean", "description": "Search also inside the books' footnotes." },
                "headings": { "type": "boolean", "description": "Search the books' headings instead of their text." }
            }),
            &["query"],
        ),
        tool(
            "eshkolot_read",
            "קריאת קטע מספר",
            "Read a passage of a book of the library: the text itself, line by line (each line with its number in brackets, headings as #), the place by the book's headings, and a link that opens the place in the user's program. Use it to read a search result in its context, and before quoting any source. Without `line` it reads from the book's beginning.",
            json!({
                "book": book,
                "line": line,
                "before": { "type": "integer", "description": "Lines to read before `line` (default 1)." },
                "after": { "type": "integer", "description": "Lines to read after it (default 12, at most 200; long text is cut and the answer says where to continue)." },
                "niqqud": { "type": "boolean", "description": "Keep the niqqud (default: the text without niqqud and cantillation)." }
            }),
            &["book"],
        ),
        tool(
            "eshkolot_reference",
            "פתיחת מראה מקום",
            "Open a written reference and read the passage, as references are written in books, abbreviations included: chapter and verse (\"בראשית א, ג\"), daf and side (\"ברכות ב.\", \"ב\"מ נט ע\\\"ב\"), a halakha of the Rambam (\"רמב\\\"ם הל' תשובה פ\\\"ג ה\\\"ב\"), siman, seif and seif katan (\"שו\\\"ע או\\\"ח סי' תרמט ס\\\"ב\", \"משנ\\\"ב תרעא ס\\\"ק כ\"), a commentary on a place (\"רש\\\"י ברכות ב. ד\\\"ה מאימתי\"). Returns the text, its `book` and `line`, and a link. When it does not know the book or the place it says so; then find the book with eshkolot_find_book and the heading with eshkolot_contents. For a list of references use eshkolot_check_refs.",
            json!({
                "ref": { "type": "string", "description": "The reference in Hebrew, as it is written in books." },
                "before": { "type": "integer", "description": "Lines to read before the place (default 0)." },
                "after": { "type": "integer", "description": "Lines to read after it (default: a verse alone; a daf's side to its end)." },
                "niqqud": { "type": "boolean", "description": "Keep the niqqud." }
            }),
            &["ref"],
        ),
        tool(
            "eshkolot_check_refs",
            "בדיקת מראי מקומות וציטוטים",
            "Check the references and quotations of a text (an article, a chapter, a source sheet) against the library, many in one call: whether each place exists, and whether the quoted words are there. For each: exact; in other words (with the source's own words); not at that place (and where in the library the words were found); or the reference was not recognised. It compares words only: whether the source really says what is claimed in its name you must read and judge yourself.",
            json!({
                "items": { "type": "array", "description": "The references, in the order of the text; at most 40 in a call.", "items": { "type": "object", "properties": {
                    "ref": { "type": "string", "description": "The reference as it is written in the text, with the name of the book in full or in its usual abbreviation (\"שם\" must be replaced by the book it stands for)." },
                    "quote": { "type": "string", "description": "The words quoted from it, if any, exactly as in the text; … where words were left out." }
                }, "required": ["ref"] } }
            }),
            &["items"],
        ),
        tool(
            "eshkolot_links",
            "מפרשים וקישורים על שורה",
            "What the library ties to one line of a book: the commentaries on it (Rashi, Tosafot, the commentators of the Shulchan Arukh…), its translations, and the sources and parallels it points to, each with the linked text itself. Use it to answer \"what do the commentators say on this verse / passage / seif\".",
            json!({
                "book": book,
                "line": line,
                "only": { "type": "array", "items": { "type": "string" }, "description": "Show only the linked books whose name holds one of these (e.g. [\"רש\\\"י\", \"רמב\\\"ן\"])." },
                "limit": { "type": "integer", "description": "How many linked books to show with their text (default 12, at most 60); the others are only named." },
                "max_chars": { "type": "integer", "description": "The most letters shown of each linked book (default 700)." }
            }),
            &["book", "line"],
        ),
        tool(
            "eshkolot_cited_by",
            "מי מצטט את המקום",
            "Who cites a place: the lines all over the library that refer, in a bracketed reference like (בראשית א, ג) or (ברכות ב.), to the place of a given line of the Tanakh or the Talmud. In the library's order, each with the citing passage.",
            json!({
                "book": book,
                "line": line,
                "limit": { "type": "integer", "description": "How many to show (default 25, at most 100)." },
                "offset": { "type": "integer", "description": "Skip this many." }
            }),
            &["book", "line"],
        ),
        tool(
            "eshkolot_contents",
            "תוכן העניינים של ספר",
            "The table of contents of a book: its headings (chapters, simanim, dapim…) with the line number of each, to read from with eshkolot_read. To reach one siman, chapter or topic of a long book give `find` (its number in letters or words of its heading): only the headings that have it are listed. Without it a long book is shown to the depth that fits; `from_line`/`to_line` or `depth` show the inner headings of a part.",
            json!({
                "book": book,
                "find": { "type": "string", "description": "Only the headings that have these words, whole and side by side: \"סימן קצו\", \"קצו\", \"הלכות שבת\"." },
                "depth": { "type": "integer", "description": "How many levels of headings to show." },
                "from_line": { "type": "integer", "description": "Only headings from this line." },
                "to_line": { "type": "integer", "description": "Only headings up to this line." }
            }),
            &["book"],
        ),
        tool(
            "eshkolot_find_book",
            "איתור ספר לפי שמו או מחברו",
            "Find books of the library by name (also part of a name, an older name, or a name without quotes), or all the books of an author: returns each book's name, author, period, folder and `book` value. Use it to check whether the user's library has a book, to list what an author wrote, and to get the `book` value the other tools take. Give `name`, `author` or both.",
            json!({
                "name": { "type": "string", "description": "The book's name, or some words of it, in Hebrew." },
                "author": { "type": "string", "description": "The author, by any of the names people use: \"החיד\"א\", \"חיים יוסף דוד אזולאי\", \"בעל החפץ חיים\"." },
                "limit": { "type": "integer", "description": "How many to return (default 20; 60 for an author)." }
            }),
            &[],
        ),
        tool(
            "eshkolot_library",
            "מבנה הספרייה",
            "What the user's library holds: without arguments, the number of books and the main sections; with `folder`, the folders and books inside it. The folders' names serve the search's `in`.",
            json!({
                "folder": { "type": "string", "description": "A folder's path as this tool lists it, e.g. \"הלכה/שולחן ערוך\"." },
                "limit": { "type": "integer", "description": "How many books of the folder to list (default 150)." }
            }),
            &[],
        ),
    ])
}

/// A few words for the AI program's list of servers, and what every conversation is told of this one.
fn instructions() -> String {
    format!(
        "הספרייה התורנית של המשתמש בתוכנת {} (במחשב שלו, לקריאה בלבד). לכל שאלה על מקורות תורניים — היכן כתוב, מה אומר מקור, מי אומר — יש לחפש ולקרוא בכלים eshkolot_* ולא לענות מהזיכרון, לצטט רק מה שנקרא בכלים, ולתת לכל מקור את שמו, מקומו והקישור (הכתובת המלאה, גלויה, בבלוק קוד משלה; לא כקישור עם טקסט, שאינו נפתח בצ'אט). לפני השימוש הראשון בשיחה יש לקרוא את eshkolot_guide.",
        super::app_name()
    )
}

fn server_info() -> Value {
    json!({ "name": SERVER, "title": super::app_name(), "version": env!("CARGO_PKG_VERSION") })
}

fn error(id: &Value, code: i64, message: &str, data: Option<Value>) -> String {
    let mut e = json!({ "code": code, "message": message });
    if let Some(d) = data {
        e["data"] = d;
    }
    json!({ "jsonrpc": "2.0", "id": id, "error": e }).to_string()
}

/// One message of the AI program → the answer to write, when it is owed one (a notification is owed none).
/// `call(tool, arguments)` runs a tool; a text that begins with [`super::FAILED`] is the tool's own failure.
pub fn handle(line: &str, call: &dyn Fn(&str, &Value) -> Result<String>) -> Option<String> {
    let msg: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(_) => return Some(error(&Value::Null, -32700, "Parse error", None)),
    };
    // several messages in one line (the older versions allow it): each is answered, the answers in one list
    if let Some(list) = msg.as_array() {
        let answers: Vec<Value> = list.iter().filter_map(|m| one(m, call)).collect();
        return if answers.is_empty() { None } else { Some(Value::Array(answers).to_string()) };
    }
    one(&msg, call).map(|v| v.to_string())
}

fn one(msg: &Value, call: &dyn Fn(&str, &Value) -> Result<String>) -> Option<Value> {
    let parse = |s: String| serde_json::from_str::<Value>(&s).unwrap_or(Value::Null);
    let method = msg["method"].as_str().unwrap_or("");
    // an answer to something we never asked, or a notification: nothing is owed
    let id = msg.get("id").filter(|i| !i.is_null())?;
    if method.is_empty() {
        return None;
    }
    let params = &msg["params"];
    // the stateless form names its version in every request
    let asked = params["_meta"][META_VERSION].as_str();
    if let Some(v) = asked {
        if !VERSIONS.contains(&v) {
            return Some(parse(error(id, -32022, "Unsupported protocol version", Some(json!({ "supported": VERSIONS, "requested": v })))));
        }
    }
    let modern = asked.is_some_and(|v| v >= "2026-07-28");
    let done = |mut result: Value| {
        if modern {
            result["resultType"] = json!("complete");
        }
        Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
    };
    match method {
        "initialize" => {
            let want = params["protocolVersion"].as_str().unwrap_or("");
            let version = if VERSIONS.contains(&want) && want <= HANDSHAKE { want } else { HANDSHAKE };
            done(json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": server_info(),
                "instructions": instructions(),
            }))
        }
        "server/discover" => Some(json!({ "jsonrpc": "2.0", "id": id, "result": {
            "resultType": "complete",
            "supportedVersions": VERSIONS,
            "capabilities": { "tools": {} },
            "instructions": instructions(),
            "_meta": { "io.modelcontextprotocol/serverInfo": server_info() },
        }})),
        "ping" => done(json!({})),
        "tools/list" => done(json!({ "tools": tools() })),
        "tools/call" => {
            let name = params["name"].as_str().unwrap_or("");
            let known = tools().as_array().is_some_and(|t| t.iter().any(|t| t["name"] == name));
            if !known {
                return Some(parse(error(id, -32602, &format!("Unknown tool: {name}"), None)));
            }
            let empty = json!({});
            let args = if params["arguments"].is_object() { &params["arguments"] } else { &empty };
            let (text, failed) = match call(name, args) {
                Ok(t) => match t.strip_prefix(super::FAILED) {
                    Some(rest) => (rest.to_string(), true),
                    None => (t, false),
                },
                Err(e) => (format!("{e:#}"), true),
            };
            done(json!({ "content": [{ "type": "text", "text": text }], "isError": failed }))
        }
        // asked by some programs though the server offers none
        "resources/list" => done(json!({ "resources": [] })),
        "resources/templates/list" => done(json!({ "resourceTemplates": [] })),
        "prompts/list" => done(json!({ "prompts": [] })),
        _ => Some(parse(error(id, -32601, &format!("Method not found: {method}"), None))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(line: &str) -> Value {
        let call = |tool: &str, a: &Value| -> Result<String> {
            if a["fail"] == true {
                return Ok(format!("{}לא נמצא", crate::ai::FAILED));
            }
            Ok(format!("{tool}: {}", a["query"].as_str().unwrap_or("")))
        };
        serde_json::from_str(&handle(line, &call).expect("an answer")).unwrap()
    }

    #[test]
    fn the_handshake_form() {
        let a = ask(r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}"#);
        assert_eq!(a["result"]["protocolVersion"], "2025-06-18");
        assert_eq!(a["result"]["serverInfo"]["name"], "eshkolot");
        assert!(a["result"]["capabilities"]["tools"].is_object());
        assert!(a["result"].get("resultType").is_none());
        // a version it does not know: the newest of this form is offered
        let a = ask(r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2031-01-01"}}"#);
        assert_eq!(a["result"]["protocolVersion"], HANDSHAKE);
        // a notification is owed no answer
        assert!(handle(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#, &|_, _| Ok(String::new())).is_none());
        let a = ask(r#"{"jsonrpc":"2.0","id":"x","method":"ping"}"#);
        assert_eq!(a["id"], "x");
        assert!(a["result"].is_object());
    }

    #[test]
    fn the_stateless_form() {
        let a = ask(r#"{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}"#);
        assert_eq!(a["result"]["resultType"], "complete");
        assert_eq!(a["result"]["supportedVersions"][0], "2026-07-28");
        let a = ask(r#"{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}"#);
        assert_eq!(a["result"]["resultType"], "complete");
        assert!(a["result"]["tools"].as_array().unwrap().len() >= 8);
        let a = ask(r#"{"jsonrpc":"2.0","id":3,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2040-01-01"}}}"#);
        assert_eq!(a["error"]["code"], -32022);
    }

    #[test]
    fn the_tools() {
        let list = tools();
        for t in list.as_array().unwrap() {
            let name = t["name"].as_str().unwrap();
            assert!(name.starts_with("eshkolot_"), "{name}");
            assert_eq!(t["annotations"]["readOnlyHint"], true, "{name} only reads");
            assert_eq!(t["inputSchema"]["type"], "object");
            for r in t["inputSchema"]["required"].as_array().unwrap() {
                assert!(t["inputSchema"]["properties"].get(r.as_str().unwrap()).is_some(), "{name}: {r}");
            }
        }
        let a = ask(r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"eshkolot_search","arguments":{"query":"נר חנוכה"}}}"#);
        assert_eq!(a["result"]["content"][0]["text"], "eshkolot_search: נר חנוכה");
        assert_eq!(a["result"]["isError"], false);
        let a = ask(r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"eshkolot_search","arguments":{"fail":true}}}"#);
        assert_eq!(a["result"]["isError"], true);
        assert_eq!(a["result"]["content"][0]["text"], "לא נמצא");
        let a = ask(r#"{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"delete_everything","arguments":{}}}"#);
        assert_eq!(a["error"]["code"], -32602);
        let a = ask(r#"{"jsonrpc":"2.0","id":7,"method":"nothing/such"}"#);
        assert_eq!(a["error"]["code"], -32601);
        assert_eq!(ask("{not json")["error"]["code"], -32700);
        // the answer is one line
        let call = |_: &str, _: &Value| -> Result<String> { Ok("שורה\nשורה".into()) };
        let s = handle(r#"{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"eshkolot_guide"}}"#, &call).unwrap();
        assert!(!s.contains('\n'));
    }
}
