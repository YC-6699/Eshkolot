//! A book's line as the AI reads it: plain text. The tags are taken out, a footnote stands in brackets where its
//! mark was, cantillation marks are left out (they are no part of a quote) and niqqud only when asked for.

use regex::Regex;
use std::sync::OnceLock;

fn note_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r#"(?s)<sup[^>]*class="footnote-marker"[^>]*>(.*?)</sup>\s*<i[^>]*class="footnote"[^>]*>(.*?)</i>"#).unwrap())
}

pub fn unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    s.replace("&quot;", "\"").replace("&#x27;", "'").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ").replace("&thinsp;", " ").replace("&amp;", "&")
}

fn teamim(c: char) -> bool {
    matches!(c, '\u{0591}'..='\u{05AF}' | '\u{05BD}' | '\u{05C0}' | '\u{05C6}')
}
fn nikud(c: char) -> bool {
    matches!(c, '\u{05B0}'..='\u{05BC}' | '\u{05BF}' | '\u{05C1}' | '\u{05C2}' | '\u{05C4}' | '\u{05C5}' | '\u{05C7}')
}

/// The line's text. `niqqud`: the vowel points are kept.
pub fn plain(html: &str, niqqud: bool) -> String {
    let with_notes = if html.contains("footnote") { note_re().replace_all(html, " [הערה $1: $2] ").into_owned() } else { html.to_string() };
    let t = unescape(&crate::hebnum::strip_tags(&with_notes));
    let mut out = String::with_capacity(t.len());
    let mut space = true;
    for c in t.chars() {
        if teamim(c) || (!niqqud && nikud(c)) {
            continue;
        }
        if c.is_whitespace() {
            if !space {
                out.push(' ');
            }
            space = true;
        } else {
            out.push(c);
            space = false;
        }
    }
    out.trim_end().to_string()
}

/// The line's own words, without the notes that stand inside it.
pub fn bare(html: &str) -> String {
    if html.contains("footnote") {
        plain(&note_re().replace_all(html, " "), false)
    } else {
        plain(html, false)
    }
}

/// A search result's words around, the words found between ** … **.
pub fn snippet(snip: &str) -> String {
    plain(&snip.replace("<mark>", "\u{2}").replace("</mark>", "\u{3}"), false).replace(['\u{2}', '\u{3}'], "**")
}

/// A text cut at about `max` letters, at a word's end.
pub fn cut(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max).collect();
    if let Some(i) = out.rfind(' ') {
        if i > max / 2 {
            out.truncate(i);
        }
    }
    out.push_str(" …");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_as_plain_text() {
        assert_eq!(plain("<b>בְּרֵאשִׁ֖ית</b> בָּרָ֣א&nbsp;אֱלֹהִ֑ים", false), "בראשית ברא אלהים");
        assert_eq!(plain("<b>בְּרֵאשִׁ֖ית</b>", true), "בְּרֵאשִׁית");
        assert_eq!(plain(r#"אמר<sup class="footnote-marker">א</sup><i class="footnote">כך בכ"י</i> רבא"#, false), "אמר [הערה א: כך בכ\"י] רבא");
        assert_eq!(snippet("נתן <mark>לולבו לחבירו</mark> סתם &quot;כך&quot;"), "נתן **לולבו לחבירו** סתם \"כך\"");
        assert_eq!(cut("אחת שתים שלוש ארבע", 12), "אחת שתים …");
    }
}
