//! The page of a Word file, as the user set it in "תצוגת עימוד" (the document's `page`, read as `ui/src/write/setter.ts`
//! and `pagehead.ts` read it): the paper and its margins, the head and the foot with what stands in each of their three
//! places, and the pages' numbers. The arrangement of several texts around one another has no form in Word and stays in
//! the program's own pages.

use super::docs::{attr, kids, kind};
use super::docx::esc;
use serde_json::Value;
use std::fmt::Write as _;

/// 1 mm in twentieths of a point.
const MM: f64 = 56.692_9;

/// What the pages of the file are made of.
pub(super) struct Page {
    /// the head's and foot's references, which open a section's properties; the first section has those of its first page too
    refs: String,
    first_refs: String,
    /// `pgSz`, `pgMar`, `pgNumType` and what follows them; `first` = in the file's first section
    size: String,
    fmt: &'static str,
    start: i64,
    title_page: bool,
    /// what the file's settings must say
    pub settings: String,
    /// the parts: name, relation id, kind ("header" | "footer"), text
    pub parts: Vec<(String, String, &'static str, String)>,
    /// the width between the margins, in Word's units for a picture (EMU)
    pub wide: i64,
}

fn num(v: &Value, k: &str, usual: f64, min: f64, max: f64) -> f64 {
    v.get(k).and_then(|x| x.as_f64()).map_or(usual, |x| x.clamp(min, max))
}
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("")
}

/// What stands in one place: its kind and, for the user's own words, the words.
type Field = (String, String);
fn row(v: &Value, k: &str, usual: [&str; 3]) -> [Field; 3] {
    let at = |i: usize| match v.get(k).and_then(|r| r.get(i)).filter(|f| f.get("k").is_some_and(|x| x.is_string())) {
        Some(f) => (text(f, "k").to_string(), text(f, "t").to_string()),
        None => (usual[i].to_string(), String::new()),
    };
    [at(0), at(1), at(2)]
}

struct Head<'a> {
    title: &'a str,
    author: &'a str,
    /// the first heading of each of the two levels, shown until Word reads the headings itself; none = no such heading
    h1: Option<String>,
    h2: Option<String>,
    numbered: bool,
    /// the number is written only from this page on
    from: i64,
    rpr: String,
    width: i64,
}

impl Head<'_> {
    fn run(&self, s: &str) -> String {
        format!("<w:r><w:rPr>{}</w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r>", self.rpr, esc(s))
    }
    fn mark(&self, k: &str) -> String {
        format!("<w:r><w:rPr>{}</w:rPr><w:fldChar w:fldCharType=\"{k}\"/></w:r>", self.rpr)
    }
    fn code(&self, s: &str) -> String {
        format!("<w:r><w:rPr>{}</w:rPr><w:instrText xml:space=\"preserve\">{}</w:instrText></w:r>", self.rpr, esc(s))
    }
    /// a field with what it shows until Word works it out
    fn field(&self, code: &str, now: &str) -> String {
        [self.mark("begin"), self.code(&format!(" {code} ")), self.mark("separate"), self.run(now), self.mark("end")].concat()
    }
    fn place(&self, f: &Field) -> String {
        let heading = |level: u8, last: bool, now: &str| self.field(&format!("STYLEREF {level}{}", if last { " \\l" } else { "" }), now);
        match f.0.as_str() {
            "title" => self.run(self.title),
            "author" => self.run(self.author),
            "chap" => self.h1.as_deref().map_or(String::new(), |h| heading(1, false, h)),
            "sec" => self.h2.as_deref().map_or(String::new(), |h| heading(2, false, h)),
            "range" => {
                let (level, h) = match (&self.h2, &self.h1) {
                    (Some(h), _) => (2, h),
                    (None, Some(h)) => (1, h),
                    _ => return String::new(),
                };
                [heading(level, false, h), self.run(" - "), heading(level, true, h)].concat()
            }
            "num" if !self.numbered => String::new(),
            "num" if self.from <= 1 => self.field("PAGE", "1"),
            // IF the page is before the one the numbers are written from, nothing; else its number
            "num" => {
                let page = |c: &str| [self.mark("begin"), self.code(c), self.mark("separate"), self.run("1"), self.mark("end")].concat();
                [self.mark("begin"), self.code(" IF "), page(" PAGE \\* Arabic "), self.code(&format!(" < {} \"\" \"", self.from)), page(" PAGE "), self.code("\" "), self.mark("separate"), self.mark("end")].concat()
            }
            "text" => self.run(&f.1),
            _ => String::new(),
        }
    }
    /// The one line of a head or a foot: what stands at the right, in the middle and at the left.
    fn line(&self, r: [&Field; 3], ppr: &str) -> String {
        let [a, m, z] = r.map(|f| self.place(f));
        let tab = format!("<w:r><w:rPr>{}</w:rPr><w:tab/></w:r>", self.rpr);
        let after = match (m.is_empty(), z.is_empty()) {
            (true, true) => String::new(),
            (false, true) => format!("{tab}{m}"),
            _ => format!("{tab}{m}{tab}{z}"),
        };
        format!(
            "<w:p><w:pPr>{ppr}<w:tabs><w:tab w:val=\"center\" w:pos=\"{}\"/><w:tab w:val=\"right\" w:pos=\"{}\"/></w:tabs><w:bidi/><w:spacing w:before=\"0\" w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/><w:ind w:firstLine=\"0\"/><w:jc w:val=\"left\"/></w:pPr>{a}{after}</w:p>",
            self.width / 2,
            self.width
        )
    }
}

fn first_heading(main: &Value, level: i64) -> Option<String> {
    kids(main).iter().filter(|b| kind(b) == "heading" && b.get("attrs").and_then(|a| a.get("level")).and_then(|l| l.as_i64()) == Some(level)).find_map(|b| {
        let mut s = String::new();
        super::docs::text_of(b, &mut s);
        let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
        (!s.is_empty()).then_some(s)
    })
}

/// The page of a document's kept text; `ns` = the names every part of the file declares.
pub(super) fn of(body: &Value, main: &Value, title: &str, author: &str, ns: &str) -> Page {
    let null = Value::Null;
    let p = body.get("page").unwrap_or(&null);
    let hf = p.get("hf").unwrap_or(&null);
    // the paper, mm (`PAPERS` of setter.ts)
    let (w, h) = match text(p, "paper") {
        "b5" => (176.0, 250.0),
        "s17" => (170.0, 240.0),
        "a5" => (148.0, 210.0),
        "letter" => (216.0, 279.0),
        _ => (210.0, 297.0),
    };
    let (top, bottom, side, bind) = (num(p, "top", 22.0, 5.0, 60.0), num(p, "bottom", 20.0, 5.0, 60.0), num(p, "side", 24.0, 5.0, 60.0), num(p, "bind", 0.0, 0.0, 40.0));
    let one = p.get("one").and_then(|x| x.as_bool()) == Some(true);
    let pt = num(p, "size", 13.0, 7.0, 30.0) * num(hf, "size", 74.0, 40.0, 160.0) / 100.0;
    let start = num(hf, "start", 1.0, 1.0, 9999.0) as i64;
    let half = ((pt * 2.0).round() as i64).max(8);
    let bold = hf.get("bold").and_then(|x| x.as_bool()) == Some(true);
    let font = text(hf, "font");
    let mut rpr = String::new();
    if !font.is_empty() {
        let f = esc(font);
        let _ = write!(rpr, "<w:rFonts w:ascii=\"{f}\" w:hAnsi=\"{f}\" w:cs=\"{f}\"/>");
    }
    if bold {
        rpr.push_str("<w:b/><w:bCs/>");
    }
    let _ = write!(rpr, "<w:sz w:val=\"{half}\"/><w:szCs w:val=\"{half}\"/><w:rtl/>");
    let head = Head {
        title,
        author,
        h1: first_heading(main, 1),
        h2: first_heading(main, 2),
        numbered: text(p, "nums") != "none",
        from: num(hf, "from", 1.0, 1.0, 999.0) as i64 + start - 1,
        rpr,
        width: ((w - 2.0 * side - bind) * MM).round() as i64,
    };
    // the usual head of a page, as `headDefaults` has it
    let up = row(hf, "head", ["title", "", "chap"]);
    let down = row(hf, "foot", ["", "num", ""]);
    let shown = |r: &[Field; 3]| r.iter().any(|f| !head.place(f).is_empty());
    let has_up = p.get("head").and_then(|x| x.as_bool()) != Some(false) && shown(&up);
    let has_down = shown(&down);
    let rule = |k: &str, usual: &'static str, at: &str| match hf.get(k).and_then(|x| x.as_str()).unwrap_or(usual) {
        "thin" => format!("<w:pBdr><w:{at} w:val=\"single\" w:sz=\"4\" w:space=\"2\" w:color=\"777777\"/></w:pBdr>"),
        "double" => format!("<w:pBdr><w:{at} w:val=\"double\" w:sz=\"4\" w:space=\"2\" w:color=\"333333\"/></w:pBdr>"),
        _ => String::new(),
    };
    // the page of the book's name has no head unless the user wants one
    let titled = kids(main).iter().take(6).any(|b| kind(b) == "paragraph" && attr(b, "style") == "title");
    let title_page = has_up && titled && hf.get("onTitle").and_then(|x| x.as_bool()) != Some(true);
    // what stands at the outer edge of a right page stands at the outer edge of a left one
    let sides = !one && (up[0] != up[2] || down[0] != down[2]);
    let mut parts: Vec<(String, String, &'static str, String)> = Vec::new();
    let (mut refs, mut first_refs) = (String::new(), String::new());
    for (tag, has, r, ppr) in [("header", has_up, &up, rule("line", "thin", "bottom")), ("footer", has_down, &down, rule("fline", "none", "top"))] {
        let short = if tag == "header" { "hdr" } else { "ftr" };
        let mut put = |of: &str, xml: String| {
            let name = format!("{tag}{}.xml", parts.len() + 1);
            let id = format!("rIdP{}", parts.len() + 1);
            let text = format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:{short} {ns}>{xml}</w:{short}>");
            let to = if of == "first" { &mut first_refs } else { &mut refs };
            let _ = write!(to, "<w:{tag}Reference w:type=\"{of}\" r:id=\"{id}\"/>");
            parts.push((name, id, tag, text));
        };
        if has {
            let ppr = &ppr;
            put("default", head.line([&r[0], &r[1], &r[2]], ppr));
            if sides {
                put("even", head.line([&r[2], &r[1], &r[0]], ppr));
            }
            if title_page {
                put("first", if tag == "header" { "<w:p><w:pPr><w:bidi/></w:pPr></w:p>".into() } else { head.line([&r[0], &r[1], &r[2]], ppr) });
            }
        }
    }
    // the text begins under the head's line, as on the program's pages
    let tall = (pt * 0.3528 * 1.55).max(6.0);
    let above = if has_up { top + tall + num(hf, "gap", 4.0, 0.0, 20.0) } else { top };
    let below = if has_down { bottom + (tall + 3.0).max(9.0) } else { bottom };
    let mm = |x: f64| (x * MM).round() as i64;
    let size = format!(
        "<w:pgSz w:w=\"{}\" w:h=\"{}\"/><w:pgMar w:top=\"{}\" w:right=\"{side}\" w:bottom=\"{}\" w:left=\"{side}\" w:header=\"{}\" w:footer=\"{}\" w:gutter=\"{}\"/>",
        mm(w),
        mm(h),
        mm(above),
        mm(below),
        mm(top),
        mm(bottom),
        mm(bind),
        side = mm(side)
    );
    let mut settings = String::new();
    if bind > 0.0 && !one {
        settings.push_str("<w:mirrorMargins/>");
    }
    if sides {
        settings.push_str("<w:evenAndOddHeaders/>");
    }
    Page { refs, first_refs, size, fmt: if text(p, "nums") == "num" { "decimal" } else { "hebrew1" }, start, title_page, settings, wide: head.width * 635, parts }
}

impl Page {
    /// A section's properties around `notes` (what it says of the notes' numbers and of its kind).
    pub fn section(&self, first: bool, notes: &str) -> String {
        format!(
            "<w:sectPr>{}{}{notes}{}<w:pgNumType w:fmt=\"{}\"{}/>{}<w:bidi/><w:rtlGutter/></w:sectPr>",
            self.refs,
            if first { self.first_refs.as_str() } else { "" },
            self.size,
            self.fmt,
            if first { format!(" w:start=\"{}\"", self.start) } else { String::new() },
            if first && self.title_page { "<w:titlePg/>" } else { "" },
        )
    }
}
