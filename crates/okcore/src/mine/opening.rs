//! The large opening word of a paragraph (the editor's `ui/src/write/opening.ts` draws it), for what a document
//! becomes: a Word file and a book of the library. A paragraph says of itself how many lines high its first word is
//! (`open`; 1 = only larger, 0 = none), or its style says it: of the first paragraph after a heading, or of all
//! (`openAt`). `mark_words` says it on the words themselves, for whoever writes them out.
use super::docs::{attr, kids, kind, pm_doc};
use serde_json::{json, Value};

/// the mark of the words that are a paragraph's opening word; its `n` = how many lines high
pub(super) const MARK: &str = "_open";
const MAX: f64 = 6.0;

/// How many lines high a paragraph's opening word is; `prev` = the block before it in its text.
fn lines_of(n: &Value, prev: Option<&Value>, styles: &Value) -> i64 {
    if kind(n) != "paragraph" {
        return 0;
    }
    if let Some(own) = n.get("attrs").and_then(|a| a.get("open")).and_then(|v| v.as_f64()) {
        return own.clamp(0.0, MAX).round() as i64;
    }
    let style = Some(attr(n, "style")).filter(|s| !s.is_empty()).unwrap_or("normal");
    let Some(s) = styles.get(style) else { return 0 };
    let first = prev.is_none_or(|p| matches!(kind(p), "heading" | "divider") || (kind(p) == "paragraph" && attr(p, "style") == "title"));
    if first || s.get("openAt").and_then(|v| v.as_str()) == Some("all") {
        s.get("open").and_then(|v| v.as_f64()).unwrap_or(0.0).clamp(0.0, MAX).round() as i64
    } else {
        0
    }
}

/// The words of a paragraph with its first word marked. The spaces after the word are marked with it: in a Word file
/// the word stands in a paragraph of its own, and the space must not open the line beside it.
fn mark_first(content: &[Value], lines: i64) -> Vec<Value> {
    let mut out = Vec::with_capacity(content.len() + 1);
    // before the word, inside it, after it
    let mut at = 0;
    for x in content {
        let Some(t) = x.get("text").and_then(|t| t.as_str()).filter(|_| at < 2) else {
            // what is no text (a note's mark, a break) ends the word
            at = if at == 1 { 2 } else { at };
            out.push(x.clone());
            continue;
        };
        let lead = if at == 0 { t.len() - t.trim_start().len() } else { 0 };
        if lead == t.len() {
            out.push(x.clone());
            continue;
        }
        let rest = &t[lead..];
        let word = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let end = if word == rest.len() { word } else { rest.len() - rest[word..].trim_start().len() };
        at = if word == rest.len() { 1 } else { 2 };
        let mut piece = |text: &str, open: bool| {
            if text.is_empty() {
                return;
            }
            let mut p = x.clone();
            p["text"] = json!(text);
            if open {
                let mut marks = p.get("marks").and_then(|m| m.as_array()).cloned().unwrap_or_default();
                marks.push(json!({"type": MARK, "attrs": {"n": lines}}));
                p["marks"] = json!(marks);
            }
            out.push(p);
        };
        piece(&t[..lead], false);
        piece(&rest[..end], true);
        piece(&rest[end..], false);
    }
    out
}

/// The document's texts, with every opening word marked (`MARK`).
pub(super) fn mark_words(body: &Value) -> Value {
    let mut doc = pm_doc(body).clone();
    let null = Value::Null;
    let styles = body.get("styles").unwrap_or(&null);
    let Some(streams) = doc.get_mut("content").and_then(|c| c.as_array_mut()) else { return doc };
    for s in streams.iter_mut().filter(|s| !matches!(attr(s, "kind"), "notes" | "dh")) {
        let found: Vec<(usize, Vec<Value>)> = {
            let blocks = kids(s);
            let of = |i: usize| lines_of(&blocks[i], i.checked_sub(1).map(|p| &blocks[p]), styles);
            (0..blocks.len()).map(|i| (i, of(i))).filter(|(_, n)| *n > 0).map(|(i, n)| (i, mark_first(kids(&blocks[i]), n))).collect()
        };
        for (i, content) in found {
            s["content"][i]["content"] = json!(content);
        }
    }
    doc
}

/// How many lines high the opening word these words belong to is (0 = they are not of one).
pub(super) fn lines(text: &Value) -> i64 {
    let marks = text.get("marks").and_then(|m| m.as_array()).map(|m| m.as_slice()).unwrap_or(&[]);
    marks.iter().find(|m| kind(m) == MARK).and_then(|m| m["attrs"]["n"].as_i64()).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_word_is_marked_where_the_paragraph_or_its_style_says_so() {
        let t = |s: &str| json!({"type": "text", "text": s});
        let p = |open: Value, content: Vec<Value>| json!({"type": "paragraph", "attrs": {"style": "", "open": open}, "content": content});
        let h = json!({"type": "heading", "attrs": {"level": 1}, "content": [t("פרק")]});
        let doc = |styles: Value| {
            json!({"styles": styles, "doc": {"type": "doc", "content": [{"type": "stream", "attrs": {"id": "main", "kind": "main"}, "content": [
                h, p(Value::Null, vec![json!({"type": "text", "text": "מי", "marks": [{"type": "strong"}]}), t("לה ראשונה ועוד")]), p(Value::Null, vec![t("שורה שנייה")]), p(json!(2), vec![t(" יחידה")]),
                h, p(json!(0), vec![t("בלי מילה")])]},
                {"type": "stream", "attrs": {"id": "n", "kind": "notes"}, "content": [p(json!(3), vec![t("הערה אחת")])]}]}})
        };
        let marked = |v: &Value| -> Vec<(String, i64)> {
            let mut out = Vec::new();
            for s in kids(v) {
                for b in kids(s) {
                    out.extend(kids(b).iter().filter(|x| lines(x) > 0).map(|x| (x["text"].as_str().unwrap().to_string(), lines(x))));
                }
            }
            out
        };
        let own = |s: &str, n: i64| (s.to_string(), n);
        assert_eq!(marked(&mark_words(&doc(json!({})))), [own("יחידה", 2)]);
        assert_eq!(marked(&mark_words(&doc(json!({"normal": {"open": 3}})))), [own("מי", 3), own("לה ", 3), own("יחידה", 2)]);
        assert_eq!(marked(&mark_words(&doc(json!({"normal": {"open": 3, "openAt": "all"}})))), [own("מי", 3), own("לה ", 3), own("שורה ", 3), own("יחידה", 2)]);
    }
}
