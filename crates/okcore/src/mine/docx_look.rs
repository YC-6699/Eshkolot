//! How a Word file looks, so that a document made of it looks the same (`docx_in.rs`).
//!
//! Word says a letter's font, size and weight in layers: the file's defaults, the paragraph's style and the styles
//! it is based on, the run's own style, and what was set on the run itself; a font may also be named only as "the
//! theme's". `Looks` reads the layers once and answers, for a paragraph and for a run, what it comes to. Hebrew
//! letters take Word's own set of these (the complex script's font, size and weight), other letters the plain one.
//!
//! The editor keeps a look in two places: the document's styles (how a kind of paragraph looks) and marks on the
//! words that differ from their paragraph's style. `rebase` makes the styles from what most of each kind of
//! paragraph in the file comes to, and leaves on the words only what differs from that.
use crate::booktext::{zip_entry, Kid, Tree};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

fn child(t: &Tree, n: usize, name: &str) -> Option<usize> {
    t.nodes[n].kids.iter().find_map(|k| match k {
        Kid::El(c) if t.nodes[*c].w && t.nodes[*c].local == name => Some(*c),
        _ => None,
    })
}
fn val(t: &Tree, n: usize) -> &str {
    t.attr(n, "w:val").unwrap_or("")
}
/// a switch of Word: not said, on, or turned off
fn switch(t: &Tree, pr: usize, name: &str) -> Option<bool> {
    child(t, pr, name).map(|x| !matches!(val(t, x), "0" | "false" | "off" | "none"))
}
fn num(t: &Tree, n: usize, attr: &str) -> Option<f64> {
    t.attr(n, attr).and_then(|v| v.parse::<f64>().ok())
}
fn hex6(v: &str) -> Option<String> {
    (v.len() == 6 && v.chars().all(|c| c.is_ascii_hexdigit())).then(|| v.to_lowercase())
}

const HIGHLIGHT: [(&str, &str); 8] = [("yellow", "#fff3a3"), ("green", "#d3f2c4"), ("cyan", "#c6ecf5"), ("magenta", "#ead2f5"), ("blue", "#d6dcff"), ("red", "#ffc9c9"), ("lightGray", "#e6e6e6"), ("darkYellow", "#ffd9a8")];

/// the fonts a theme names: for headings (major) and for text (minor), for Latin letters and for Hebrew ones
#[derive(Default)]
struct Theme {
    major: (String, String),
    minor: (String, String),
}
impl Theme {
    fn read(buf: &[u8]) -> Theme {
        let mut th = Theme::default();
        let Some(t) = zip_entry(buf, "word/theme/theme1.xml").ok().flatten().and_then(|x| Tree::parse(&x).ok()) else { return th };
        for (name, slot) in [("majorFont", &mut th.major), ("minorFont", &mut th.minor)] {
            let Some(f) = t.first(0, &|n| n.local == name) else { continue };
            let face = |local: &str| t.first(f, &|n| n.local == local).and_then(|n| t.attr(n, "typeface")).unwrap_or("").to_string();
            let hebrew = t.first(f, &|n| n.local == "font" && n.attrs.iter().any(|(k, v)| k == "script" && v == "Hebr")).and_then(|n| t.attr(n, "typeface")).unwrap_or("").to_string();
            let latin = face("latin");
            let cs = face("cs");
            *slot = (
                latin.clone(),
                if !hebrew.is_empty() {
                    hebrew
                } else if !cs.is_empty() {
                    cs
                } else {
                    latin
                },
            );
        }
        th
    }
    /// the font a theme's name stands for ("minorBidi", "majorHAnsi" …)
    fn font(&self, name: &str, complex: bool) -> Option<String> {
        let pair = if name.starts_with("major") { &self.major } else { &self.minor };
        let f = if complex { &pair.1 } else { &pair.0 };
        (!f.is_empty()).then(|| f.clone())
    }
}

/// what a layer says of the letters; `None` = it does not say
#[derive(Clone, Default)]
pub(super) struct RunLook {
    ascii: Option<String>,
    cs: Option<String>,
    /// half points
    sz: Option<f64>,
    sz_cs: Option<f64>,
    b: Option<bool>,
    b_cs: Option<bool>,
    i: Option<bool>,
    i_cs: Option<bool>,
    u: Option<bool>,
    strike: Option<bool>,
    /// "rrggbb", or "" for the usual colour
    color: Option<String>,
    /// "#rrggbb", or "" for none
    bg: Option<String>,
    /// 0 on the line, 1 above it, 2 below it
    vert: Option<u8>,
    complex: Option<bool>,
}
impl RunLook {
    /// what a `w:rPr` says comes over what was known
    fn take(&mut self, t: &Tree, pr: usize, theme: &Theme) {
        if let Some(f) = child(t, pr, "rFonts") {
            if let Some(x) = t.attr(f, "w:asciiTheme").and_then(|n| theme.font(n, false)).or_else(|| t.attr(f, "w:ascii").map(|s| s.to_string())) {
                self.ascii = Some(x);
            }
            if let Some(x) = t.attr(f, "w:cstheme").and_then(|n| theme.font(n, true)).or_else(|| t.attr(f, "w:cs").map(|s| s.to_string())) {
                self.cs = Some(x);
            }
        }
        let size = |name: &str| child(t, pr, name).and_then(|s| val(t, s).parse::<f64>().ok()).filter(|h| (8.0..=192.0).contains(h));
        self.sz = size("sz").or(self.sz);
        self.sz_cs = size("szCs").or(self.sz_cs);
        self.b = switch(t, pr, "b").or(self.b);
        self.b_cs = switch(t, pr, "bCs").or(self.b_cs);
        self.i = switch(t, pr, "i").or(self.i);
        self.i_cs = switch(t, pr, "iCs").or(self.i_cs);
        self.u = switch(t, pr, "u").or(self.u);
        self.strike = switch(t, pr, "strike").or(self.strike);
        if let Some(c) = child(t, pr, "color") {
            self.color = Some(hex6(val(t, c)).filter(|h| h != "000000").unwrap_or_default());
        }
        // a highlight comes before a shading; one that is said and is none takes away what a style gave
        let hl = child(t, pr, "highlight").map(|h| HIGHLIGHT.iter().find(|x| x.0 == val(t, h)).map(|x| x.1.to_string()).unwrap_or_default());
        let shd = child(t, pr, "shd").map(|s| t.attr(s, "w:fill").and_then(hex6).filter(|f| f != "ffffff").map(|f| format!("#{f}")).unwrap_or_default());
        match (hl, shd) {
            (Some(h), _) if !h.is_empty() => self.bg = Some(h),
            (_, Some(s)) => self.bg = Some(s),
            (Some(h), None) => self.bg = Some(h),
            (None, None) => {}
        }
        if let Some(v) = child(t, pr, "vertAlign") {
            self.vert = Some(match val(t, v) {
                "superscript" => 1,
                "subscript" => 2,
                _ => 0,
            });
        }
        if switch(t, pr, "rtl").or(switch(t, pr, "cs")).is_some() {
            self.complex = Some(switch(t, pr, "rtl") == Some(true) || switch(t, pr, "cs") == Some(true));
        }
    }
}
/// what a layer says of the paragraph
#[derive(Clone, Default)]
pub(super) struct ParLook {
    jc: Option<String>,
    bidi: Option<bool>,
    /// twentieths of a point
    before: Option<f64>,
    after: Option<f64>,
    /// the height of a line, and whether it is in 240ths of a line (else twentieths of a point)
    line: Option<(f64, bool)>,
    pub(super) start: Option<f64>,
    /// the first line's own indent (less than nothing = it hangs)
    first: Option<f64>,
    /// no space between this paragraph and one of its own style (the items of a list)
    close: Option<bool>,
}
impl ParLook {
    fn take(&mut self, t: &Tree, pr: usize) {
        if let Some(j) = child(t, pr, "jc") {
            self.jc = Some(val(t, j).to_string());
        }
        self.bidi = switch(t, pr, "bidi").or(self.bidi);
        self.close = switch(t, pr, "contextualSpacing").or(self.close);
        if let Some(s) = child(t, pr, "spacing") {
            // "automatic" is Word's space around a paragraph that came from a web page: 14 points
            let auto = |name: &str| matches!(t.attr(s, name), Some("1" | "true" | "on")).then_some(280.0);
            self.before = auto("w:beforeAutospacing").or_else(|| num(t, s, "w:before")).or(self.before);
            self.after = auto("w:afterAutospacing").or_else(|| num(t, s, "w:after")).or(self.after);
            if let Some(l) = num(t, s, "w:line") {
                self.line = Some((l, !matches!(t.attr(s, "w:lineRule"), Some("exact" | "atLeast"))));
            }
        }
        if let Some(i) = child(t, pr, "ind") {
            self.start = num(t, i, "w:start").or_else(|| num(t, i, "w:left")).or(self.start);
            if let Some(f) = num(t, i, "w:firstLine").or_else(|| num(t, i, "w:hanging").map(|h| -h)) {
                self.first = Some(f);
            }
        }
    }
}

struct WStyle {
    name: String,
    based: String,
    /// 1–4 = a heading
    level: u8,
    title: bool,
}

/// The layers of a Word file.
pub(super) struct Looks {
    theme: Theme,
    def_par: ParLook,
    def_run: RunLook,
    /// the style of a paragraph that names none
    usual: String,
    styles: HashMap<String, WStyle>,
    /// the style sheet as read: a style's own properties are read from it over those of the styles it is based on
    sheet: Option<Tree>,
    /// a style's place in the sheet
    at: HashMap<String, usize>,
}

/// a paragraph of the file: the editor's style it goes by, what it comes to, and what its letters begin from
pub(super) struct ParOf {
    /// "" the usual paragraph, "h1"… a heading, "title", "quote", or one of the file's own (`c-w3`)
    pub(super) key: String,
    pub(super) level: u8,
    pub(super) par: ParLook,
    pub(super) run: RunLook,
}

/// what the letters of a run come to
pub(super) struct Eff {
    pub(super) font: String,
    /// points
    pub(super) size: f64,
    pub(super) bold: bool,
    pub(super) italic: bool,
    pub(super) underline: bool,
    pub(super) strike: bool,
    /// "#rrggbb" or ""
    pub(super) color: String,
    pub(super) bg: String,
    pub(super) vert: u8,
    /// spaces and marks only: they say nothing of a font or a size
    pub(super) neutral: bool,
}

/// Word's names of styles in Hebrew, as its own Hebrew version shows them
const NAMES: [(&str, &str); 12] = [
    ("footnote text", "טקסט הערת שוליים"),
    ("endnote text", "טקסט הערת סיום"),
    ("list paragraph", "פסקת רשימה"),
    ("no spacing", "ללא מרווח"),
    ("body text", "גוף טקסט"),
    ("subtitle", "כותרת משנה"),
    ("caption", "כיתוב"),
    ("intense quote", "ציטוט חזק"),
    ("block text", "טקסט בלוק"),
    ("plain text", "טקסט רגיל"),
    ("normal (web)", "רגיל (אינטרנט)"),
    ("table paragraph", "פסקת טבלה"),
];
/// no more of the file's own styles than this become styles of the document; the rest go by the usual one, their
/// letters still as they were
const OWN_STYLES: usize = 24;

impl Looks {
    pub(super) fn read(buf: &[u8]) -> Looks {
        let theme = Theme::read(buf);
        let mut l = Looks { theme, def_par: ParLook::default(), def_run: RunLook::default(), usual: String::new(), styles: HashMap::new(), sheet: None, at: HashMap::new() };
        let Some(st) = zip_entry(buf, "word/styles.xml").ok().flatten().and_then(|x| Tree::parse(&x).ok()) else { return l };
        if let Some(d) = st.first(0, &|n| n.w && n.local == "docDefaults") {
            if let Some(pr) = child(&st, d, "rPrDefault").and_then(|x| child(&st, x, "rPr")) {
                l.def_run.take(&st, pr, &l.theme);
            }
            if let Some(pr) = child(&st, d, "pPrDefault").and_then(|x| child(&st, x, "pPr")) {
                l.def_par.take(&st, pr);
            }
        }
        let mut all = Vec::new();
        st.desc(0, &|n| n.w && n.local == "style", &mut all);
        for s in all {
            let id = st.attr(s, "w:styleId").unwrap_or("").to_string();
            let name = child(&st, s, "name").map(|n| val(&st, n).to_string()).unwrap_or_default();
            let low = name.to_lowercase();
            let by_name = low.strip_prefix("heading ").or_else(|| low.strip_prefix("כותרת ")).and_then(|d| d.trim().parse::<u8>().ok()).filter(|l| (1..=9).contains(l)).map(|l| l.min(4));
            let outline = child(&st, s, "pPr").and_then(|p| child(&st, p, "outlineLvl")).and_then(|o| val(&st, o).parse::<u8>().ok()).filter(|l| *l < 9).map(|l| (l + 1).min(4));
            let para = st.attr(s, "w:type").is_none_or(|t| t == "paragraph");
            if para && l.usual.is_empty() && matches!(st.attr(s, "w:default"), Some("1" | "true")) {
                l.usual = id.clone();
            }
            let w = WStyle { name, based: child(&st, s, "basedOn").map(|b| val(&st, b).to_string()).unwrap_or_default(), level: by_name.or(outline).unwrap_or(0), title: low == "title" };
            l.at.insert(id.clone(), s);
            l.styles.insert(id, w);
        }
        l.sheet = Some(st);
        l
    }

    /// a style and those it is based on, the first of them first
    fn chain(&self, id: &str) -> Vec<usize> {
        let mut ids = Vec::new();
        let mut cur = id;
        while let Some(s) = self.styles.get(cur) {
            match self.at.get(cur) {
                Some(n) if !ids.contains(n) && ids.len() < 16 => ids.push(*n),
                _ => break,
            }
            cur = &s.based;
        }
        ids.reverse();
        ids
    }

    /// A paragraph of the file. `own` = no more than `OWN_STYLES` of the file's styles get a key of their own.
    pub(super) fn para(&self, t: &Tree, p: usize, own: &mut Vec<(String, String)>) -> ParOf {
        let pr = child(t, p, "pPr");
        let said = pr.and_then(|x| child(t, x, "pStyle")).map(|s| val(t, s).to_string()).filter(|s| self.styles.contains_key(s));
        let id = said.clone().unwrap_or_else(|| self.usual.clone());
        let (mut par, mut run) = (self.def_par.clone(), self.def_run.clone());
        if let Some(st) = &self.sheet {
            for s in self.chain(&id) {
                if let Some(x) = child(st, s, "pPr") {
                    par.take(st, x);
                }
                if let Some(x) = child(st, s, "rPr") {
                    run.take(st, x, &self.theme);
                }
            }
        }
        if let Some(x) = pr {
            par.take(t, x);
        }
        let known = self.styles.get(&id);
        let outline = pr.and_then(|x| child(t, x, "outlineLvl")).and_then(|o| val(t, o).parse::<u8>().ok()).filter(|l| *l < 4).map(|l| l + 1);
        let level = known.map(|k| k.level).filter(|l| *l > 0).or(outline).unwrap_or(0);
        let low = known.map(|k| k.name.to_lowercase()).unwrap_or_default();
        let key = if level > 0 {
            format!("h{level}")
        } else if known.is_some_and(|k| k.title) {
            "title".to_string()
        } else if said.is_none() || id == self.usual {
            String::new()
        } else if low == "quote" {
            "quote".to_string()
        } else {
            match own.iter().position(|o| o.0 == id) {
                Some(i) => format!("c-w{}", i + 1),
                None if own.len() < OWN_STYLES => {
                    let name = known.map(|k| k.name.as_str()).filter(|n| !n.is_empty()).unwrap_or(&id);
                    own.push((id.clone(), NAMES.iter().find(|n| n.0 == low).map(|n| n.1.to_string()).unwrap_or_else(|| name.to_string())));
                    format!("c-w{}", own.len())
                }
                None => String::new(),
            }
        };
        ParOf { key, level, par, run }
    }

    /// The letters of a run of that paragraph: the run's style and what was set on the run come over `base`.
    pub(super) fn run(&self, base: &RunLook, t: &Tree, r: usize, text: &str) -> Eff {
        let mut look = base.clone();
        if let Some(pr) = child(t, r, "rPr") {
            if let (Some(st), Some(rs)) = (&self.sheet, child(t, pr, "rStyle")) {
                for s in self.chain(val(t, rs)) {
                    if let Some(x) = child(st, s, "rPr") {
                        look.take(st, x, &self.theme);
                    }
                }
            }
            look.take(t, pr, &self.theme);
        }
        let hebrew = text.chars().any(|c| matches!(c, '\u{0590}'..='\u{08FF}' | '\u{FB1D}'..='\u{FDFF}' | '\u{FE70}'..='\u{FEFF}'));
        let cx = hebrew || look.complex == Some(true);
        // Word itself shows what a file leaves unsaid in Times New Roman, 10 points
        let (font, size, bold, italic) =
            if cx { (look.cs.or(look.ascii), look.sz_cs.or(look.sz), look.b_cs.or(look.b), look.i_cs.or(look.i)) } else { (look.ascii.or(look.cs), look.sz.or(look.sz_cs), look.b.or(look.b_cs), look.i.or(look.i_cs)) };
        Eff {
            font: font.filter(|f| !f.is_empty()).unwrap_or_else(|| "Times New Roman".to_string()),
            size: size.unwrap_or(20.0) / 2.0,
            bold: bold == Some(true),
            italic: italic == Some(true),
            underline: look.u == Some(true),
            strike: look.strike == Some(true),
            color: look.color.filter(|c| !c.is_empty()).map(|c| format!("#{c}")).unwrap_or_default(),
            bg: look.bg.unwrap_or_default(),
            vert: look.vert.unwrap_or(0),
            neutral: !text.chars().any(|c| c.is_alphanumeric()),
        }
    }
}

impl ParOf {
    /// Which side the paragraph's lines keep to: "right" | "left" | "center" | "justify". In a paragraph written
    /// right to left Word's "left" is the side the line begins at.
    pub(super) fn align(&self, hebrew: bool) -> &'static str {
        let bidi = self.par.bidi == Some(true);
        match (self.par.jc.as_deref(), bidi) {
            (Some("center"), _) => "center",
            (Some("distribute"), _) => "full",
            (Some("both" | "lowKashida" | "mediumKashida" | "highKashida" | "thaiDistribute"), _) => "justify",
            (Some("right" | "end"), true) => "left",
            (_, true) => "right",
            (Some("right" | "end"), false) => "right",
            (Some(_), false) => "left",
            // a paragraph of Hebrew that the file never said is written right to left
            (None, false) => {
                if hebrew {
                    "right"
                } else {
                    "left"
                }
            }
        }
    }
    /// what the paragraph says of itself, kept in its node until `rebase` reads it
    pub(super) fn note(&self, align: &str) -> Value {
        let (line, auto) = self.par.line.unwrap_or((240.0, true));
        // such paragraphs stand one after another, so the space between them is none
        let space = |v: Option<f64>| if self.par.close == Some(true) { 0.0 } else { v.unwrap_or(0.0) };
        json!({"al": align, "sb": space(self.par.before), "sa": space(self.par.after), "ln": line, "la": auto, "fi": self.par.first.unwrap_or(0.0).max(0.0)})
    }
}

/// the commonest key of a count, the first of those that are equal by their order
fn most<K: Clone + Ord>(m: &HashMap<K, usize>) -> Option<K> {
    let mut all: Vec<(&K, &usize)> = m.iter().collect();
    all.sort_by(|a, b| b.1.cmp(a.1).then(a.0.cmp(b.0)));
    all.first().map(|x| x.0.clone())
}

#[derive(Default)]
struct Count {
    fonts: HashMap<String, usize>,
    /// half points
    sizes: HashMap<i64, usize>,
    colors: HashMap<String, usize>,
    letters: usize,
    bold: usize,
    italic: usize,
    aligns: HashMap<String, usize>,
    before: HashMap<i64, usize>,
    after: HashMap<i64, usize>,
    /// (the height, in 240ths of a line or not)
    lines: HashMap<(i64, bool), usize>,
    first: HashMap<i64, usize>,
}

fn kind(n: &Value) -> &str {
    n.get("type").and_then(|t| t.as_str()).unwrap_or("")
}
fn key_of(n: &Value) -> String {
    if kind(n) == "heading" {
        format!("h{}", n["attrs"]["level"].as_i64().unwrap_or(1).clamp(1, 4))
    } else {
        match n["attrs"]["style"].as_str().unwrap_or("") {
            "" => "normal".to_string(),
            s => s.to_string(),
        }
    }
}
fn mark<'a>(n: &'a Value, name: &str) -> Option<&'a Value> {
    n.get("marks").and_then(|m| m.as_array()).and_then(|m| m.iter().find(|x| kind(x) == name))
}
/// every paragraph and heading under a node, wherever it is (a cell, an item of a list, a note)
fn each_block(n: &mut Value, f: &mut dyn FnMut(&mut Value)) {
    if matches!(kind(n), "paragraph" | "heading") {
        f(n);
        return;
    }
    if let Some(kids) = n.get_mut("content").and_then(|c| c.as_array_mut()) {
        for k in kids {
            each_block(k, f);
        }
    }
}
fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

const BUILTIN: [(&str, &str); 7] = [("normal", "רגיל"), ("h1", "כותרת 1"), ("h2", "כותרת 2"), ("h3", "כותרת 3"), ("h4", "כותרת 4"), ("quote", "ציטוט"), ("title", "שם החיבור")];

/// The document's styles, made of what most of each kind of paragraph comes to; the words keep only the marks that
/// differ from their paragraph's style. `doc` = the document as `docx_in` made it: every word with the font, the
/// size and the colour it has in the file, every paragraph with its note (`_w`). `own` = the file's own styles.
pub(super) fn rebase(doc: &mut Value, own: &[(String, String)]) -> Value {
    let mut counts: HashMap<String, Count> = HashMap::new();
    each_block(doc, &mut |b| {
        let c = counts.entry(key_of(b)).or_default();
        let mut letters = 0;
        for x in b.get("content").and_then(|c| c.as_array()).map(|v| v.as_slice()).unwrap_or(&[]) {
            let Some(text) = x.get("text").and_then(|t| t.as_str()) else { continue };
            let n = text.chars().filter(|ch| ch.is_alphanumeric()).count();
            if n == 0 {
                continue;
            }
            letters += n;
            if let Some(f) = mark(x, "font").and_then(|m| m["attrs"]["f"].as_str()) {
                *c.fonts.entry(f.to_string()).or_default() += n;
            }
            if let Some(s) = mark(x, "size").and_then(|m| m["attrs"]["s"].as_f64()) {
                *c.sizes.entry((s * 2.0).round() as i64).or_default() += n;
            }
            *c.colors.entry(mark(x, "color").and_then(|m| m["attrs"]["c"].as_str()).unwrap_or("").to_string()).or_default() += n;
            c.letters += n;
            c.bold += if mark(x, "strong").is_some() { n } else { 0 };
            c.italic += if mark(x, "em").is_some() { n } else { 0 };
        }
        // a paragraph with nothing written in it says nothing of how its kind looks
        let w = &b["attrs"]["_w"];
        if letters > 0 && w.is_object() {
            let al = w["al"].as_str().unwrap_or("");
            if !al.is_empty() {
                *c.aligns.entry(al.to_string()).or_default() += 1;
            }
            *c.before.entry(w["sb"].as_f64().unwrap_or(0.0).round() as i64).or_default() += 1;
            *c.after.entry(w["sa"].as_f64().unwrap_or(0.0).round() as i64).or_default() += 1;
            *c.lines.entry((w["ln"].as_f64().unwrap_or(240.0).round() as i64, w["la"].as_bool().unwrap_or(true))).or_default() += 1;
            *c.first.entry(w["fi"].as_f64().unwrap_or(0.0).round() as i64).or_default() += 1;
        }
    });

    // the styles
    let mut styles = Map::new();
    let mut keys: Vec<&String> = counts.keys().collect();
    keys.sort();
    let usual_bold = counts.get("normal").is_some_and(|c| c.letters > 0 && c.bold * 2 > c.letters);
    let usual_italic = counts.get("normal").is_some_and(|c| c.letters > 0 && c.italic * 2 > c.letters);
    let usual_first = counts.get("normal").and_then(|c| most(&c.first)).unwrap_or(0) > 0;
    for key in keys {
        let c = &counts[key];
        if c.letters == 0 {
            continue;
        }
        let name = BUILTIN.iter().find(|b| b.0 == key).map(|b| b.1.to_string()).or_else(|| key.strip_prefix("c-w").and_then(|n| n.parse::<usize>().ok()).and_then(|n| own.get(n.wrapping_sub(1))).map(|o| o.1.clone()));
        // a kind of paragraph the editor has and the file did not make (a quote inside a note …) stays the editor's
        let Some(name) = name else { continue };
        let mut s = Map::new();
        s.insert("name".into(), json!(name));
        if let Some(f) = most(&c.fonts).filter(|f| !f.is_empty()) {
            s.insert("font".into(), json!(f));
        }
        let size = most(&c.sizes).map(|h| h as f64 / 2.0).filter(|p| (4.0..=96.0).contains(p));
        if let Some(p) = size {
            s.insert("size".into(), json!(p));
        }
        let pt = size.unwrap_or(12.0);
        let heading = key.starts_with('h') || key == "title";
        let (bold, italic) = (c.bold * 2 > c.letters, c.italic * 2 > c.letters);
        // said only where it is not what such a paragraph has by itself: a heading is bold, a paragraph is not
        if heading || bold || usual_bold {
            s.insert("bold".into(), json!(bold));
        }
        if italic || usual_italic {
            s.insert("italic".into(), json!(italic));
        }
        if let Some(col) = most(&c.colors).filter(|x| !x.is_empty()) {
            s.insert("color".into(), json!(col));
        }
        if let Some(al) = most(&c.aligns) {
            s.insert("align".into(), json!(al));
        }
        s.insert("before".into(), json!(round2((most(&c.before).unwrap_or(0) as f64 / 20.0 / pt).clamp(0.0, 6.0))));
        s.insert("after".into(), json!(round2((most(&c.after).unwrap_or(0) as f64 / 20.0 / pt).clamp(0.0, 6.0))));
        let (line, auto) = most(&c.lines).unwrap_or((240, true));
        // Word's single line is the font's own height, about a fifth more than its size
        s.insert("line".into(), json!(round2(if auto { line as f64 / 200.0 } else { line as f64 / 20.0 / pt }.clamp(1.0, 3.0))));
        let first = most(&c.first).unwrap_or(0);
        if first > 0 || (usual_first && !heading) {
            s.insert("first".into(), json!(round2((first as f64 / 20.0 / pt).clamp(0.0, 6.0))));
        }
        styles.insert(key.clone(), Value::Object(s));
    }

    // the words: only what differs from their paragraph's style
    each_block(doc, &mut |b| {
        let st = styles.get(&key_of(b)).cloned().unwrap_or(Value::Null);
        let (font, size, color) = (st["font"].as_str().unwrap_or("").to_string(), st["size"].as_f64().unwrap_or(0.0), st["color"].as_str().unwrap_or("").to_string());
        let (bold, italic) = (st["bold"].as_bool() == Some(true), st["italic"].as_bool() == Some(true));
        if let Some(kids) = b.get_mut("content").and_then(|c| c.as_array_mut()) {
            for x in kids {
                let Some(o) = x.as_object_mut() else { continue };
                let Some(marks) = o.get_mut("marks").and_then(|m| m.as_array_mut()) else { continue };
                marks.retain(|m| match kind(m) {
                    "font" => m["attrs"]["f"].as_str().is_some_and(|f| !f.is_empty() && f != font),
                    "size" => m["attrs"]["s"].as_f64().is_some_and(|s| (s - size).abs() > 0.01),
                    "color" => m["attrs"]["c"].as_str().is_some_and(|c| !c.is_empty() && c != color),
                    "strong" => !bold,
                    "em" => !italic,
                    _ => true,
                });
                if marks.is_empty() {
                    o.remove("marks");
                }
            }
        }
        if let Some(a) = b.get_mut("attrs").and_then(|a| a.as_object_mut()) {
            if let Some(w) = a.remove("_w") {
                let al = w["al"].as_str().unwrap_or("");
                // a paragraph that keeps to the side its style keeps to says nothing of it
                let same = al.is_empty() || st["align"].as_str() == Some(al) || (st["align"].is_null() && al == "right");
                a.insert("align".into(), json!(if same { "" } else { al }));
                // and so of its spaces, its lines' height and its first line: only where they are not its style's
                if st.is_object() {
                    let pt = if size > 0.0 { size } else { 12.0 };
                    let (ln, auto) = (w["ln"].as_f64().unwrap_or(240.0), w["la"].as_bool().unwrap_or(true));
                    let mine = [
                        ("b", "before", round2((w["sb"].as_f64().unwrap_or(0.0) / 20.0 / pt).clamp(0.0, 6.0))),
                        ("a", "after", round2((w["sa"].as_f64().unwrap_or(0.0) / 20.0 / pt).clamp(0.0, 6.0))),
                        ("l", "line", round2(if auto { ln / 200.0 } else { ln / 20.0 / pt }.clamp(1.0, 3.0))),
                        ("f", "first", round2((w["fi"].as_f64().unwrap_or(0.0) / 20.0 / pt).clamp(0.0, 6.0))),
                    ];
                    let mut fmt = Map::new();
                    for (k, of_style, v) in mine {
                        let usual = st[of_style].as_f64().unwrap_or(if k == "l" { 1.2 } else { 0.0 });
                        if (v - usual).abs() > 0.015 {
                            fmt.insert(k.into(), json!(v));
                        }
                    }
                    if !fmt.is_empty() {
                        a.insert("fmt".into(), Value::Object(fmt));
                    }
                }
            }
        }
    });
    Value::Object(styles)
}

#[cfg(test)]
mod tests {
    use super::super::docs::mine_doc_get;
    use super::super::docx::mine_doc_docx;
    use super::super::docx_in::mine_docx_read;
    use crate::contract::args;
    use serde_json::{json, Value};
    use std::io::Write;

    const W: &str = "xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"";

    /// a Word file as Word itself writes one in Hebrew: the fonts in the theme, the defaults and the styles
    fn word_file() -> Vec<u8> {
        let theme = "<a:theme xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\"><a:themeElements><a:fontScheme name=\"Office\">\
            <a:majorFont><a:latin typeface=\"Calibri Light\"/><a:cs typeface=\"\"/><a:font script=\"Hebr\" typeface=\"Times New Roman\"/></a:majorFont>\
            <a:minorFont><a:latin typeface=\"Calibri\"/><a:cs typeface=\"\"/><a:font script=\"Hebr\" typeface=\"Arial\"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>";
        let styles = format!(
            "<w:styles {W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme=\"minorHAnsi\" w:cstheme=\"minorBidi\"/><w:sz w:val=\"22\"/><w:szCs w:val=\"22\"/></w:rPr></w:rPrDefault>\
             <w:pPrDefault><w:pPr><w:spacing w:after=\"160\" w:line=\"259\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults>\
             <w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"a\"><w:name w:val=\"Normal\"/><w:pPr><w:bidi/></w:pPr><w:rPr><w:rFonts w:ascii=\"David\" w:cs=\"David\"/><w:sz w:val=\"24\"/><w:szCs w:val=\"28\"/></w:rPr></w:style>\
             <w:style w:type=\"paragraph\" w:styleId=\"1\"><w:name w:val=\"heading 1\"/><w:basedOn w:val=\"a\"/><w:pPr><w:spacing w:before=\"240\" w:after=\"0\"/><w:jc w:val=\"center\"/></w:pPr>\
             <w:rPr><w:rFonts w:asciiTheme=\"majorHAnsi\" w:cstheme=\"majorBidi\"/><w:b/><w:bCs/><w:color w:val=\"2F5496\"/><w:sz w:val=\"32\"/><w:szCs w:val=\"32\"/></w:rPr></w:style>\
             <w:style w:type=\"paragraph\" w:styleId=\"fn\"><w:name w:val=\"footnote text\"/><w:basedOn w:val=\"a\"/><w:pPr><w:spacing w:after=\"0\" w:line=\"240\"/></w:pPr><w:rPr><w:sz w:val=\"20\"/><w:szCs w:val=\"20\"/></w:rPr></w:style>\
             <w:style w:type=\"paragraph\" w:styleId=\"mine\"><w:name w:val=\"מובאה\"/><w:basedOn w:val=\"a\"/><w:pPr><w:ind w:firstLine=\"280\"/><w:jc w:val=\"both\"/></w:pPr><w:rPr><w:rFonts w:cs=\"Narkisim\"/><w:i/><w:iCs/></w:rPr></w:style>\
             <w:style w:type=\"character\" w:styleId=\"red\"><w:name w:val=\"Red\"/><w:rPr><w:b/><w:bCs/><w:color w:val=\"FF0000\"/></w:rPr></w:style></w:styles>"
        );
        let p = |pr: &str, runs: &str| format!("<w:p><w:pPr>{pr}</w:pPr>{runs}</w:p>");
        let r = |pr: &str, text: &str| format!("<w:r><w:rPr>{pr}</w:rPr><w:t xml:space=\"preserve\">{text}</w:t></w:r>");
        let body = [
            p("<w:pStyle w:val=\"1\"/>", &r("<w:rtl/>", "כותרת הפרק")),
            p(
                "",
                &[
                    r("<w:rtl/>", "פסקה מספר 1, רגילה, "),
                    r("<w:rFonts w:cs=\"Guttman Yad\"/><w:szCs w:val=\"36\"/><w:rtl/>", "מילים גדולות"),
                    r("<w:rtl/>", " ועוד "),
                    r("<w:rStyle w:val=\"red\"/><w:rtl/>", "מילים אדומות"),
                    r("", " abc"),
                    "<w:r><w:footnoteReference w:id=\"2\"/></w:r>".to_string(),
                ]
                .concat(),
            ),
            p("<w:jc w:val=\"both\"/>", &r("<w:rtl/>", "פסקה מספר 2, מיושרת לשני הצדדים")),
            p("", &r("<w:rtl/>", "פסקה מספר 3")),
            p("<w:spacing w:before=\"560\" w:after=\"0\" w:line=\"480\" w:lineRule=\"auto\"/><w:ind w:firstLine=\"280\"/>", &r("<w:rtl/>", "פסקה מספר 4, ברווחים משלה")),
            p("<w:pStyle w:val=\"mine\"/>", &r("<w:rtl/>", "פסקה מספר 5, בסגנון של הקובץ")),
            p("<w:jc w:val=\"right\"/>", &r("<w:rtl/>", "פסקה מספר 6, לשמאל")),
            p("", ""),
        ]
        .concat();
        let doc = format!("<w:document {W}><w:body>{body}</w:body></w:document>");
        let notes = format!(
            "<w:footnotes {W}><w:footnote w:id=\"2\"><w:p><w:pPr><w:pStyle w:val=\"fn\"/></w:pPr><w:r><w:footnoteRef/></w:r><w:r><w:rPr><w:rtl/></w:rPr><w:t xml:space=\"preserve\"> הערה מספר 1</w:t></w:r></w:p></w:footnote></w:footnotes>"
        );
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let opt = zip::write::SimpleFileOptions::default();
        for (name, text) in [("word/document.xml", doc.as_str()), ("word/styles.xml", styles.as_str()), ("word/theme/theme1.xml", theme), ("word/footnotes.xml", notes.as_str())] {
            z.start_file(name, opt).unwrap();
            z.write_all(text.as_bytes()).unwrap();
        }
        z.finish().unwrap().into_inner()
    }

    fn marks(n: &Value) -> Vec<String> {
        n["marks"]
            .as_array()
            .map(|m| m.iter().map(|x| format!("{}{}", x["type"].as_str().unwrap_or(""), x["attrs"].as_object().map(|a| a.values().map(|v| format!("={v}")).collect::<String>()).unwrap_or_default())).collect())
            .unwrap_or_default()
    }

    #[test]
    fn a_word_file_looks_in_the_editor_as_it_does_in_word() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let file = d.join("מסמך.docx");
        std::fs::write(&file, word_file()).unwrap();
        let id = mine_docx_read(d, args(json!({"path": file.to_string_lossy()}))).unwrap();
        let v: Value = serde_json::from_str(&mine_doc_get(d, args(json!({"id": id}))).unwrap().body).unwrap();
        let st = &v["styles"];
        // the usual paragraph: the font and the size of the file's Hebrew letters, its spacing and its side
        assert_eq!(st["normal"], json!({"name": "רגיל", "font": "David", "size": 14.0, "align": "right", "before": 0.0, "after": 0.57, "line": 1.3, }), "{st}");
        // a heading: the theme's font for Hebrew headings, and the style's own size, weight, colour and spacing
        assert_eq!(st["h1"], json!({"name": "כותרת 1", "font": "Times New Roman", "size": 16.0, "bold": true, "color": "#2f5496", "align": "center", "before": 0.75, "after": 0.0, "line": 1.3}), "{st}");
        // the file's own styles: the note's (met first, at its mark) and the user's
        assert_eq!(st["c-w1"], json!({"name": "טקסט הערת שוליים", "font": "David", "size": 10.0, "align": "right", "before": 0.0, "after": 0.0, "line": 1.2}), "{st}");
        assert_eq!(st["c-w2"], json!({"name": "מובאה", "font": "Narkisim", "size": 14.0, "italic": true, "align": "justify", "before": 0.0, "after": 0.57, "line": 1.3, "first": 1.0}), "{st}");
        assert_eq!(st.as_object().unwrap().len(), 4);

        let streams = v["doc"]["content"].as_array().unwrap();
        let main = streams[0]["content"].as_array().unwrap();
        // a word keeps only what differs from its paragraph's style
        assert_eq!(main[0]["type"], "heading");
        assert!(main[0]["content"][0].get("marks").is_none(), "{}", main[0]);
        let line = main[1]["content"].as_array().unwrap();
        assert_eq!(line.iter().map(marks).collect::<Vec<_>>(), vec![vec![], vec!["font=\"Guttman Yad\"".to_string(), "size=18.0".into()], vec![], vec!["strong".into(), "color=\"#ff0000\"".into()], vec!["size=12.0".into()], vec![]]);
        // the side of a paragraph, where it is not its style's; in Hebrew Word's "right" is the left
        assert_eq!(main.iter().map(|p| p["attrs"]["align"].as_str().unwrap_or("?")).collect::<Vec<_>>(), ["", "", "justify", "", "", "", "left", ""]);
        // a paragraph's own spaces, lines and first line, only where they are not its style's (em of its size, 14 points)
        assert_eq!(main[4]["attrs"]["fmt"], json!({"b": 2.0, "a": 0.0, "l": 2.4, "f": 1.0}), "{}", main[4]);
        assert!(main.iter().enumerate().all(|(i, p)| i == 4 || p["attrs"].get("fmt").is_none()), "{main:?}");
        assert_eq!(main[5]["attrs"]["style"], "c-w2");
        assert!(main[5]["content"][0].get("marks").is_none());
        // nothing of the reading's own notes stays in the document
        assert!(!v.to_string().contains("_w"));
        let note = &streams[1]["content"][0]["content"][0];
        assert_eq!(note["attrs"]["style"], "c-w1");
        assert!(note["content"][0].get("marks").is_none(), "{note}");

        // written as a Word file and read again, the document looks the same: its styles, and each paragraph's own
        let again = d.join("שוב.docx");
        mine_doc_docx(d, args(json!({"id": id, "path": again.to_string_lossy()}))).unwrap();
        let id2 = mine_docx_read(d, args(json!({"path": again.to_string_lossy()}))).unwrap();
        let v2: Value = serde_json::from_str(&mine_doc_get(d, args(json!({"id": id2}))).unwrap().body).unwrap();
        for key in ["normal", "h1"] {
            for what in ["font", "size", "bold", "color", "align", "before", "after", "line"] {
                assert_eq!(v2["styles"][key][what], st[key][what], "{key} {what}: {}", v2["styles"]);
            }
        }
        let mine = v2["styles"].as_object().unwrap().values().find(|s| s["name"] == "מובאה").unwrap();
        assert_eq!((mine["font"].as_str(), mine["size"].as_f64(), mine["italic"].as_bool(), mine["first"].as_f64()), (Some("Narkisim"), Some(14.0), Some(true), Some(1.0)), "{mine}");
        let main2 = v2["doc"]["content"][0]["content"].as_array().unwrap();
        assert_eq!(main2[4]["attrs"]["fmt"], main[4]["attrs"]["fmt"], "{}", main2[4]);
        assert_eq!(main2.iter().map(|p| p["attrs"]["align"].as_str().unwrap_or("?")).collect::<Vec<_>>(), ["", "", "justify", "", "", "", "left", ""]);
        assert_eq!(main2[1]["content"].as_array().unwrap().iter().map(marks).collect::<Vec<_>>(), line.iter().map(marks).collect::<Vec<_>>());
    }
}
