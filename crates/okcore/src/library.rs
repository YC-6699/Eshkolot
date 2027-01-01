//! The library as a whole, as the reader has always seen it (reader/src/01-core.js buildLinks):
//! which books are base texts, which are other editions (נוסחים) of the same text, and which are
//! commentaries or translations of which base text, found from the books' names, titles and folders.
//! The window gets the result and keeps only the user's own links and the labels' last touches.

use crate::booknames::{How, Reading, Word};
use crate::contract::lenient;
use crate::hebnum::{js_trim, norm};
use rayon::prelude::*;
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

macro_rules! re {
    ($name:ident, $pat:expr) => {
        fn $name() -> &'static Regex {
            static R: OnceLock<Regex> = OnceLock::new();
            R.get_or_init(|| Regex::new($pat).unwrap())
        }
    };
}

pub const TANAKH: &[&str] = &[
    "בראשית", "שמות", "ויקרא", "במדבר", "דברים", "יהושע", "שופטים", "שמואל א", "שמואל ב", "מלכים א", "מלכים ב", "ישעיהו", "ירמיהו", "יחזקאל", "הושע", "יואל", "עמוס", "עבדיה", "יונה", "מיכה", "נחום", "חבקוק", "צפניה", "חגי", "זכריה",
    "מלאכי", "תהלים", "משלי", "איוב", "שיר השירים", "רות", "איכה", "קהלת", "אסתר", "דניאל", "עזרא", "נחמיה", "דברי הימים א", "דברי הימים ב",
];

pub fn tanakh_n() -> &'static HashSet<String> {
    static S: OnceLock<HashSet<String>> = OnceLock::new();
    S.get_or_init(|| TANAKH.iter().map(|t| norm(t)).collect())
}

/// A name of a book of the Tanakh, also as Otzaria spells some of them (עובדיה, תהילים).
fn is_tanakh(n: &str) -> bool {
    tanakh_n().contains(n) || ["עובדיה", "תהילים"].iter().any(|x| norm(x) == n)
}

re!(bavli1, r"(^|\s)בבלי(\s|$)");
re!(yer1, r"(^|\s)ירושלמי(\s|$)");
re!(mishna1, r"(^|\s)משנה(\s|$)");
// books whose names begin with the word משנה but are not the Mishna or on it (משנה ברורה is on the Shulchan Aruch)
re!(not_mishna, r"(^|\s)משנה (תורה|ברורה|למלך|הלכות|שכיר|כסף|לחם|חכמים|מקוצרת)(\s|$)");
re!(comm_dir, r"^(מפרשי|מפרשים|פרשני|תרגומים|פירושי|פירושים|ביאורים|נושאי כלים)");
re!(trans_dir, r"^(תרגומים|תרגום)");
re!(canon_dir, r#"^(תנ״ך|תנ"ך|תנך|תלמוד בבלי|תלמוד ירושלמי|משנה נוסח הדפוסים|משנה|תוספתא|מקרא)$"#);
re!(al_re, r"(^|\s)על\s");
re!(hearot_re, r"^הערות(\s|$)");
re!(al_split, r"\s+על\s+");
re!(dash_split, r"\s+[-–]\s+");
re!(ws_split, r"\s+");
re!(tanakh_dirs, r#"^(תנ״ך|תנ"ך|תנך|מקרא|כתר|נוסח|כתבי יד)"#);
re!(group_dirs, r"^(ראשונים|אחרונים|מחברי זמננו|מפרשים)$");

/// The collection a book belongs to (בבלי, ירושלמי, תוספתא, משנה), from its title and folders.
pub fn collection_of(dirs: &[String], title: &str) -> &'static str {
    let hay = std::iter::once(title).chain(dirs.iter().rev().map(|s| s.as_str()));
    for d in hay {
        if bavli1().is_match(d) || d.contains("תלמוד בבלי") {
            return "בבלי";
        }
        if yer1().is_match(d) && !d.contains("תרגום") {
            return "ירושלמי";
        }
        if d.contains("תוספתא") {
            return "תוספתא";
        }
        if mishna1().is_match(d) && !not_mishna().is_match(d) {
            return "משנה";
        }
    }
    ""
}

/// The words of a commentary's name that may name its base: when it has the word "על", what stands before it is the
/// commentary's own name ("דברי יואל על התורה" is not on יואל, "רבנו יונה על פרקי אבות" not on יונה), and only what
/// follows it counts, with a part of its own between dashes ("שיעורי הגר"י שרייבר - יבמות - הערות על האשה רבה").
///
/// The answer: the words of each, and whether it is a part between dashes: that one names only a base text (a
/// tractate, a book of the Tanakh), as such a part is mostly an author ("עטרת זקנים - בעלי התוספות על התורה").
fn base_words(s: &str) -> Vec<(Vec<String>, bool)> {
    let parts = js_split(al_split(), s);
    if parts.len() < 2 {
        return vec![(tokens_of(s), false)];
    }
    std::iter::once((tokens_of(&parts[1..].join(" על ")), false)).chain(js_split(dash_split(), parts[0])[1..].iter().map(|w| (tokens_of(w), true))).collect()
}

/// A tractate's own name, of a name already made plain (`norm`): without its collection ("תלמוד ירושלמי שקלים" →
/// שקלים).
fn tractate_name(n: &str) -> String {
    n.split(' ').filter(|w| !["תלמוד", "ירושלמי", "משנה", "תוספתא", "מסכת", "פרקי"].contains(w)).collect::<Vec<_>>().join(" ")
}

/// A name without ו / י, which are written or not (ביכורים, בכורים).
fn no_vowel_letters(n: &str) -> String {
    n.chars().filter(|c| !matches!(c, 'ו' | 'י')).collect()
}

/// The tractates of one collection by their own names: as they are written, and without ו / י where only one of
/// them is written so (שבועות and שביעית are not one).
#[derive(Default)]
struct Tractates {
    by_name: HashMap<String, usize>,
    loosely: HashMap<String, Option<usize>>,
}

impl Tractates {
    fn add(&mut self, name: String, id: usize) {
        let loose = no_vowel_letters(&name);
        if let std::collections::hash_map::Entry::Vacant(e) = self.by_name.entry(name) {
            e.insert(id);
            self.loosely.entry(loose).and_modify(|x| *x = None).or_insert(Some(id));
        }
    }
    fn find(&self, name: &str) -> Option<usize> {
        self.by_name.get(name).copied().or_else(|| self.loosely.get(&no_vowel_letters(name)).copied().flatten())
    }
}

/// A book's name without the collection or the commentary it stands under: "משנה תורה, הלכות שבת" → שבת, "רש\"י על
/// ברכות" → ברכות.
fn own_name(title: &str) -> &str {
    let t = title.rsplit(" על ").next().unwrap_or(title);
    let t = ["משנה תורה, ", "תלמוד ירושלמי ", "שולחן ערוך, ", "ארבעה טורים, ", "תוספתא ", "משנה ", "רי\"ף "].iter().find_map(|p| t.strip_prefix(p)).unwrap_or(t);
    t.strip_prefix("הלכות ").unwrap_or(t)
}

/// A commentary's name without the name of the book it is on, whichever of `names` it ends with, so that it is the
/// same beside every part of a work: "כסף משנה על משנה תורה, הלכות שבת" → "כסף משנה", "חידושי רבי עקיבא איגר על מסכת
/// ברכות" → "חידושי רבי עקיבא איגר", "מסורת התוספתא תוספתא שבת" → "מסורת התוספתא".
fn without_base<'a>(title: &'a str, names: &[&str]) -> &'a str {
    // what may stand between the two
    const BETWEEN: [&str; 14] = ["משנה תורה", "תלמוד", "ירושלמי", "מסכת", "משנה", "תוספתא", "ספר", "פרקי", "מגילת", "הלכות", "שולחן ערוך", "שלחן ערוך", "ארבעה טורים", "טור"];
    let ends = [' ', ',', '-', '–'];
    // a whole word at the end of a text, taken off
    let off = |s: &'a str, w: &str| s.strip_suffix(w).filter(|r| r.ends_with(ends)).map(|r| r.trim_end_matches(ends));
    for n in names.iter().filter(|n| !n.is_empty()) {
        let Some(mut lab) = off(title, n) else { continue };
        while let Some(r) = BETWEEN.iter().find_map(|w| off(lab, w)) {
            lab = r;
        }
        lab = off(lab, "על").unwrap_or(lab);
        if !lab.is_empty() {
            return lab;
        }
    }
    title
}

fn tokens_of(s: &str) -> Vec<String> {
    norm(s).split(' ').filter(|w| !w.is_empty()).map(|w| w.to_string()).collect()
}

/// JavaScript's String.split with a regular expression (empty pieces kept)
fn js_split<'a>(re: &Regex, s: &'a str) -> Vec<&'a str> {
    re.split(s).collect()
}

/// One book of the library, as `lib_links` gets it.
#[derive(Deserialize, Hash)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "LinkFile"))]
pub struct FileIn {
    /// the window's number of the book: the answer names books by it
    pub id: i64,
    /// the place in the library: "root/folder/name.ext"
    pub path: String,
    /// the name without the extension (else taken from the path)
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub name: Option<String>,
    #[serde(default)]
    pub title: String,
    /// other names of the book (a pack book that the library's order renamed keeps its source title here), so
    /// that commentaries named after the old title ("… על טור") still find it
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<String>>"))]
    pub aliases: Vec<String>,
    /// the id of the book it comments on, when the library's order names it by work id (okorder's `base`,
    /// through `libscan::links_files`): stronger than every guess by names
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub base: Option<i64>,
    /// the id of the pack it comes from (none: a book of the user's own folders). Where two packs have a book of
    /// one name in one place (an edition of a private pool beside Otzaria's), a commentary of a pack goes to its
    /// own pack's book (the owner's rule, Dec 2026): each edition's commentaries count its own lines
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub pool: Option<String>,
    /// one of several editions of a title, as the library's order marked it (okorder's `edition`): `true` the one
    /// shown first, `false` another. The book that is not another edition is the group's main book, which the
    /// commentaries of every other pack go to
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub edition: Option<bool>,
    /// a book of a pack whose commentaries are the library's own list (`bases.rs`): it is a commentary only of its
    /// `base`, and its name is never asked (the owner's rule, Dec 2026)
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub fixed: bool,
}

struct F {
    id: i64,
    path: String,
    name: String,
    title: String,
    dirs: Vec<String>,
    coll: &'static str,
    comm_root: i64,
    commish: bool,
    k2: Option<String>,
    target: Option<usize>,
    role: Option<&'static str>,
    label: String,
    group: String,
}

#[derive(Clone)]
struct Short {
    id: usize,
    coll: &'static str,
}

struct Hit {
    id: usize,
    len: usize,
}

/// buildLinks without the user's own links (applied by the window): `files` = the supported books, in
/// the library's order. Answers, per book: [title, coll, commRoot, commish, k2, target id, role, label,
/// group], and the maps keyMap / shortMap / titleMap.
/// `otz`: the Otzaria links' summary (otzlinks::summary → pairs), when the library has them.
#[cfg(test)]
pub fn links(a: &Value, otz: Option<&Value>) -> anyhow::Result<Value> {
    links_of(Vec::<FileIn>::deserialize(&a["files"])?, otz)
}

/// The same, for the books as they were read.
pub fn links_of(list: Vec<FileIn>, otz: Option<&Value>) -> anyhow::Result<Value> {
    let alias_of: Vec<Vec<String>> = list.iter().map(|x| x.aliases.clone()).collect();
    let base_of: Vec<Option<i64>> = list.iter().map(|x| x.base).collect();
    let pool_of: Vec<Option<String>> = list.iter().map(|x| x.pool.clone()).collect();
    let fixed: Vec<bool> = list.iter().map(|x| x.fixed).collect();
    // another edition (not the one shown first): never the main book of its name while another is there
    let other_ed: Vec<bool> = list.iter().map(|x| x.edition == Some(false)).collect();
    let mut fs: Vec<F> = list
        .into_iter()
        .map(|x| {
            let mut parts: Vec<String> = x.path.split('/').map(|s| s.to_string()).collect();
            let file = parts.pop().unwrap_or_default();
            // the name without its extension, as the scan makes it (/\.[^.]+$/)
            let name = x.name.clone().unwrap_or_else(|| match file.rfind('.') {
                Some(i) if i + 1 < file.len() => file[..i].to_string(),
                _ => file.clone(),
            });
            // the scan names the second of two pack books of one title in one folder "<title> (<its id>)"
            // (libscan), so that their paths differ: the number is not the book's name
            let name = match name.strip_suffix(')').and_then(|n| n.rsplit_once(" (")) {
                Some((n, d)) if !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()) && !x.title.ends_with(&format!("({d})")) => n.to_string(),
                _ => name,
            };
            let title = if x.title.is_empty() { name.clone() } else { x.title };
            F { id: x.id, path: x.path, name, title, dirs: parts, coll: "", comm_root: -1, commish: false, k2: None, target: None, role: None, label: String::new(), group: String::new() }
        })
        .collect();
    let mut key_map: HashMap<String, usize> = HashMap::new();
    let mut key_order: Vec<String> = vec![];
    let mut short_map: HashMap<String, Vec<Short>> = HashMap::new();
    let mut short_order: Vec<String> = vec![];
    let mut title_map: HashMap<String, usize> = HashMap::new();
    let mut title_order: Vec<String> = vec![];
    let mut name_n: Vec<String> = Vec::with_capacity(fs.len());
    let mut title_n: Vec<String> = Vec::with_capacity(fs.len());
    for (i, f) in fs.iter_mut().enumerate() {
        f.coll = collection_of(&f.dirs, &f.title);
        let ci = f.dirs.iter().position(|d| comm_dir().is_match(d));
        f.comm_root = ci.map(|x| x as i64).unwrap_or(-1);
        f.commish = ci.is_some() || al_re().is_match(&f.title) || hearot_re().is_match(&f.name) || al_re().is_match(&f.name);
        let nt = norm(&f.title);
        if !title_map.contains_key(&nt) {
            title_map.insert(nt.clone(), i);
            title_order.push(nt.clone());
        }
        let nn = norm(&f.name);
        if !title_map.contains_key(&nn) {
            title_map.insert(nn.clone(), i);
            title_order.push(nn.clone());
        }
        title_n.push(nt);
        name_n.push(nn);
    }
    let mut set_key = |key_map: &mut HashMap<String, usize>, k: String, id: usize| {
        if !k.is_empty() && !key_map.contains_key(&k) {
            key_order.push(k.clone());
            key_map.insert(k, id);
        }
    };
    // bases and versions
    let mut groups: Vec<(String, Vec<usize>)> = vec![];
    let mut gi: HashMap<String, usize> = HashMap::new();
    for i in 0..fs.len() {
        if fs[i].commish {
            continue;
        }
        let f = &fs[i];
        let pre = if !f.coll.is_empty() && !name_n[i].starts_with(&norm(f.coll)) { format!("{} ", f.coll) } else { String::new() };
        // a book of the Tanakh in another edition, named so: "בראשית (כתאב אלתאג')" is a version of בראשית
        let name = match f.name.trim_end().strip_suffix(')').and_then(|s| s.rfind(" (").map(|k| s[..k].trim_end().to_string())) {
            Some(n) if is_tanakh(&norm(&n)) => n,
            _ => f.name.clone(),
        };
        let k2 = norm(&format!("{pre}{name}"));
        fs[i].k2 = Some(k2.clone());
        match gi.get(&k2) {
            Some(&g) => groups[g].1.push(i),
            None => {
                gi.insert(k2.clone(), groups.len());
                groups.push((k2, vec![i]));
            }
        }
    }
    for (k2, mut g) in groups {
        let score = |i: usize| -> f64 {
            let f = &fs[i];
            (if title_n[i] == k2 { 4.0 } else { 0.0 }) + (if f.dirs.iter().any(|d| canon_dir().is_match(d)) { 3.0 } else { 0.0 }) + (if f.path.contains("נוסח הדפוסים") { 2.0 } else { 0.0 }) - f.dirs.len() as f64 * 0.1
        };
        g.sort_by(|&a, &b| score(b).partial_cmp(&score(a)).unwrap_or(std::cmp::Ordering::Equal).then(other_ed[a].cmp(&other_ed[b])));
        let p = g[0];
        set_key(&mut key_map, k2.clone(), p);
        set_key(&mut key_map, title_n[p].clone(), p);
        let pcoll = fs[p].coll;
        let in_tanakh = is_tanakh(&k2);
        for &i in &g[1..] {
            // two books of one name in one folder are editions of one book, whatever else (the library's order puts
            // a private pool's edition beside Otzaria's book)
            let ok = fs[i].dirs == fs[p].dirs || if !fs[i].coll.is_empty() { fs[i].coll == pcoll } else { in_tanakh && fs[i].dirs.iter().any(|d| tanakh_dirs().is_match(d)) };
            if !ok {
                let last = fs[i].dirs.last().cloned().unwrap_or_else(|| "undefined".into());
                set_key(&mut key_map, norm(&format!("{last} {}", fs[i].name)), i);
                set_key(&mut key_map, title_n[i].clone(), i);
                continue;
            }
            fs[i].role = Some("version");
            fs[i].target = Some(p);
            let diff = fs[i].dirs.iter().enumerate().find(|(j, d)| fs[p].dirs.get(*j) != Some(*d)).map(|(_, d)| d.clone()).unwrap_or_else(|| fs[i].title.clone());
            fs[i].label = diff;
            fs[i].group = "נוסחים".into();
        }
        set_key(&mut key_map, k2.clone(), p);
        set_key(&mut key_map, title_n[p].clone(), p);
        let sn = name_n[p].clone();
        if !short_map.contains_key(&sn) {
            short_order.push(sn.clone());
        }
        short_map.entry(sn).or_default().push(Short { id: p, coll: pcoll });
    }
    // the editions of a main book by their packs: a commentary of such a pack goes to its own pack's edition
    let mut own_ed: HashMap<(usize, &str), usize> = HashMap::new();
    for (i, f) in fs.iter().enumerate() {
        if let (Some("version"), Some(t), Some(p)) = (f.role, f.target, pool_of[i].as_deref()) {
            if pool_of[t].as_deref() != Some(p) {
                own_ed.entry((t, p)).or_insert(i);
            }
        }
    }
    let mut shared: HashSet<(&[String], String)> = HashSet::new();
    let mut said: HashSet<(&[String], String)> = HashSet::new();
    for (i, f) in fs.iter().enumerate().filter(|(_, f)| !f.commish && f.role.is_none()) {
        for al in alias_of[i].iter().map(|a| norm(a)).collect::<HashSet<_>>() {
            if !said.insert((f.dirs.as_slice(), al.clone())) {
                shared.insert((f.dirs.as_slice(), al));
            }
        }
    }
    // a base book's other names find it too (after its own names, which win)
    for i in 0..fs.len() {
        if fs[i].commish || fs[i].role.is_some() {
            continue;
        }
        for al in &alias_of[i] {
            // a name that the parts of one book share ("טור", of the four parts of the Tur) names none of them
            if !shared.contains(&(fs[i].dirs.as_slice(), norm(al))) {
                set_key(&mut key_map, norm(al), i);
            }
        }
        for k in code_names(&fs[i].title) {
            set_key(&mut key_map, k, i);
        }
    }
    // commentaries
    let find_key = |tokens: &[String], ctx: &str, exclude: usize| -> Option<Hit> {
        for len in (1..=tokens.len().min(6)).rev() {
            for i in 0..=tokens.len() - len {
                let k = tokens[i..i + len].join(" ");
                if let Some(&id) = key_map.get(&k) {
                    if id != exclude {
                        return Some(Hit { id, len });
                    }
                }
                if let Some(shorts) = short_map.get(&k) {
                    let mut c: Vec<Short> = shorts.iter().filter(|x| x.id != exclude).cloned().collect();
                    if c.len() > 1 && !ctx.is_empty() {
                        let m: Vec<Short> = c.iter().filter(|x| x.coll == ctx).cloned().collect();
                        if !m.is_empty() {
                            c = m;
                        }
                    }
                    if c.len() > 1 {
                        let no: Vec<Short> = c.iter().filter(|x| x.coll.is_empty()).cloned().collect();
                        if no.len() == 1 && ctx.is_empty() {
                            c = no;
                        }
                    }
                    if c.len() == 1 {
                        return Some(Hit { id: c[0].id, len });
                    }
                }
            }
        }
        None
    };
    // the collection's name put before a commentary's own name (משנה + …) must not alone find a book that is
    // named only that ("משנה", "בבלי"): such a hit says nothing about the commentary's base
    let colls_n: HashSet<String> = ["בבלי", "ירושלמי", "תוספתא", "משנה"].iter().map(|c| norm(c)).collect();
    let coll_named: Vec<bool> = (0..fs.len()).map(|id| colls_n.contains(&title_n[id]) || fs[id].k2.as_ref().is_some_and(|k| colls_n.contains(k))).collect();
    let names_coll = |id: usize| coll_named[id];
    // a base text: a tractate, or a book of the Tanakh
    let base_text: Vec<bool> = (0..fs.len()).map(|id| !fs[id].commish && (!fs[id].coll.is_empty() || is_tanakh(&title_n[id]))).collect();
    let is_base_text = |id: usize| base_text[id];
    // the tractates of the Yerushalmi, the Mishna and the Tosefta by their own names, as their commentaries call
    // them ("נועם ירושלמי על ברכות", "גליוני הש"ס על ירושלמי שבת"): without this a commentary on the Yerushalmi
    // went to the Bavli's tractate, which is named by its name alone
    let mut of_coll: HashMap<&str, Tractates> = HashMap::new();
    for i in 0..fs.len() {
        if fs[i].role.is_none() && base_text[i] && matches!(fs[i].coll, "ירושלמי" | "משנה" | "תוספתא") {
            of_coll.entry(fs[i].coll).or_default().add(tractate_name(&title_n[i]), i);
        }
    }
    let mut sorted_titles: Vec<(&str, usize)> = title_map.iter().map(|(k, &v)| (k.as_str(), v)).collect();
    sorted_titles.sort_unstable();
    for i in 0..fs.len() {
        // the library's own list says what its books comment on, below
        if !fs[i].commish || fixed[i] {
            continue;
        }
        let (coll, title, name) = (fs[i].coll, fs[i].title.clone(), fs[i].name.clone());
        let chain: Vec<String> = if fs[i].comm_root >= 0 { fs[i].dirs[fs[i].comm_root as usize + 1..].to_vec() } else { vec![] };
        let chain_tok: HashSet<String> = chain.iter().flat_map(|c| tokens_of(c)).collect();
        let mut hit: Option<Hit> = None;
        let mut label_base = String::new();
        let on_t = js_split(al_split(), &title);
        if on_t.len() > 1 {
            label_base = js_trim(on_t[0]).to_string();
            let rest = on_t[1..].join(" על ");
            let nr = norm(&rest);
            let exact = title_map.get(&nr).copied().filter(|&x| x != i);
            let rest_len = tokens_of(&rest).len();
            // in the commentaries' folder inside a book's own folder (הלכה/משנה תורה/מפרשים) "… על הלכות X" is
            // that book's part: "משנה תורה, הלכות X" (before any other book named "הלכות X")
            let cr = fs[i].comm_root;
            if cr > 0 {
                let ctx = norm(&fs[i].dirs[cr as usize - 1]);
                // the name after the last "על" too ("קובץ על היד החזקה על משנה תורה, הלכות …")
                let mut tries = vec![nr.clone()];
                if on_t.len() > 2 {
                    tries.push(norm(on_t[on_t.len() - 1]));
                }
                // and the plural spelled ־ין / ־ים the other way ("הלכות ערכין וחרמין" = "הלכות ערכים וחרמין")
                let swap = |t: &String| {
                    t.split(' ')
                        .map(|w| {
                            if let Some(b) = w.strip_suffix("ינ") {
                                format!("{b}ימ")
                            } else if let Some(b) = w.strip_suffix("ימ") {
                                format!("{b}ינ")
                            } else {
                                w.to_string()
                            }
                        })
                        .collect::<Vec<_>>()
                };
                for t in tries.clone() {
                    let w: Vec<&str> = t.split(' ').collect();
                    let sw = swap(&t);
                    for j in 0..w.len() {
                        if sw[j] != w[j] {
                            let mut v: Vec<&str> = w.clone();
                            v[j] = &sw[j];
                            tries.push(v.join(" "));
                        }
                    }
                }
                for t in &tries {
                    if hit.is_some() {
                        break;
                    }
                    let k = if t.starts_with(&ctx) { t.clone() } else { format!("{ctx} {t}") };
                    if let Some(id) = key_map.get(&k).or(title_map.get(&k)).copied().filter(|&x| x != i) {
                        hit = Some(Hit { id, len: rest_len });
                    } else {
                        // or the one book there whose name begins so ("… על הלכות מגילה" → "משנה תורה, הלכות מגילה וחנוכה")
                        let pre = format!("{k} ");
                        let from = sorted_titles.partition_point(|(t, _)| *t < pre.as_str());
                        let m: HashSet<usize> =
                            sorted_titles[from..].iter().take_while(|(t, _)| t.starts_with(&pre)).map(|&(_, id)| id).filter(|&id| id != i && !fs[id].commish && fs[id].dirs.starts_with(&fs[i].dirs[..cr as usize])).collect();
                        if m.len() == 1 {
                            hit = Some(Hit { id: *m.iter().next().unwrap(), len: rest_len });
                        }
                    }
                }
                // else by the letters that make the words (no ו/י, no ו or ה before a word), the one book there whose
                // name holds them in a row ("הלכות לולב" in "הלכות שופר וסוכה ולולב", "מקוואות" = "מקואות")
                if hit.is_none() {
                    let ctx_w: HashSet<&str> = ctx.split(' ').collect();
                    let skel = |t: &str| -> Vec<String> {
                        t.split(' ')
                            .filter(|w| !ctx_w.contains(w) && *w != "הלכות" && *w != "הלכת")
                            .map(|w| {
                                let w = w.strip_prefix('ו').filter(|r| r.chars().count() > 1).unwrap_or(w);
                                let w = w.strip_prefix('ה').filter(|r| r.chars().count() > 2).unwrap_or(w);
                                w.chars().filter(|&c| c != 'ו' && c != 'י').collect::<String>()
                            })
                            .filter(|w| !w.is_empty())
                            .collect()
                    };
                    let pre = format!("{ctx} ");
                    let from = sorted_titles.partition_point(|(t, _)| *t < pre.as_str());
                    let books: Vec<(Vec<String>, usize)> =
                        sorted_titles[from..].iter().take_while(|(t, _)| t.starts_with(&pre)).filter(|&&(_, id)| id != i && !fs[id].commish && fs[id].dirs.starts_with(&fs[i].dirs[..cr as usize])).map(|&(t, id)| (skel(t), id)).collect();
                    for t in tries.iter().take(if on_t.len() > 2 { 2 } else { 1 }) {
                        let want = skel(t);
                        if want.is_empty() {
                            continue;
                        }
                        let m: HashSet<usize> = books.iter().filter(|(b, _)| b.windows(want.len()).any(|w| w == want.as_slice())).map(|&(_, id)| id).collect();
                        if m.len() == 1 {
                            hit = Some(Hit { id: *m.iter().next().unwrap(), len: rest_len });
                            break;
                        }
                    }
                }
            }
            // in the Yerushalmi, the Mishna and the Tosefta: that collection's own tractate
            if hit.is_none() && collection_of(&[], &rest) != "בבלי" {
                let c = Some(collection_of(&[], &rest)).filter(|c| !c.is_empty()).unwrap_or(coll);
                hit = of_coll.get(c).and_then(|t| t.find(&tractate_name(&nr))).filter(|&x| x != i).map(|id| Hit { id, len: rest_len });
            }
            // the whole name of the book it is on, however long (find_key looks at up to 6 words)
            if hit.is_none() {
                // also without the word "מסכת" ("… על משנה מסכת מדות" = "משנה מדות")
                let nm = nr.split(' ').filter(|w| *w != "מסכת").collect::<Vec<_>>().join(" ");
                if let Some(id) = key_map.get(&nr).or(if nm != nr { key_map.get(&nm).or(title_map.get(&nm)) } else { None }).copied().filter(|&x| x != i) {
                    hit = Some(Hit { id, len: rest_len });
                }
            }
            if hit.is_none() && !key_map.contains_key(&nr) {
                if let Some(e) = exact {
                    hit = Some(Hit { id: e, len: 0 });
                }
            }
            if hit.is_none() {
                // a book named only like a collection ("משנה") is no base by that word alone ("… על משנה תורה")
                hit = find_key(&tokens_of(&rest), coll, i).filter(|h| !names_coll(h.id) || title_n[h.id] == nr);
            }
            if hit.is_none() {
                if let Some(e) = exact {
                    hit = Some(Hit { id: e, len: 0 });
                }
            }
            if hit.is_none() && !coll.is_empty() {
                // also without "מסכת" / "פרקי" ("… על מסכת אהלות", "… על פרקי אבות" = "משנה אהלות", "משנה אבות")
                let words = tokens_of(&format!("{coll} {rest}"));
                let bare: Vec<String> = words.iter().filter(|w| *w != "מסכת" && *w != "פרקי").cloned().collect();
                hit = find_key(&words, coll, i).filter(|h| !names_coll(h.id)).or_else(|| find_key(&bare, coll, i).filter(|h| !names_coll(h.id)));
            }
        }
        let by_on = hit.is_some();
        if hit.is_none() {
            hit = base_words(&title).into_iter().find_map(|(w, part)| {
                let tt: Vec<String> = w.iter().filter(|t| !chain_tok.contains(*t)).cloned().collect();
                find_key(if tt.is_empty() { &w } else { &tt }, coll, i).filter(|h| !names_coll(h.id) && (!part || is_base_text(h.id)))
            });
        }
        if hit.is_none() {
            hit = base_words(&name).into_iter().find_map(|(w, part)| {
                let nt: Vec<String> = w.iter().filter(|t| !chain_tok.contains(*t)).cloned().collect();
                let with_coll = || if coll.is_empty() { None } else { find_key(&tokens_of(&format!("{coll} {}", w.join(" "))), coll, i).filter(|h| !names_coll(h.id)) };
                find_key(&nt, coll, i).filter(|h| !names_coll(h.id)).or_else(with_coll).filter(|h| !part || is_base_text(h.id))
            });
        }
        // a book in the commentaries' folder of a base book, found by the words of its own name (no "על" in it, or
        // what follows it found nothing): a book elsewhere in the library is not its base ("בנין יהושע" among the
        // commentaries on משנה תורה, "חפץ חיים על הרמב"ם")
        if !by_on && fs[i].comm_root > 0 {
            let base = &fs[i].dirs[..fs[i].comm_root as usize];
            if let Some((hid, hlen)) = hit.as_ref().filter(|h| !fs[h.id].dirs.starts_with(base)).map(|h| (h.id, h.len)) {
                // "כתוב שם ברכות" in רי"ף/מפרשים found "ברכות": its base is that book's part, "רי"ף ברכות"
                let k = norm(&format!("{} {}", base[base.len() - 1], fs[hid].title));
                hit = key_map.get(&k).or(title_map.get(&k)).copied().filter(|&x| x != i && fs[x].dirs.starts_with(base)).map(|id| Hit { id, len: hlen });
            }
        }
        let Some(hit) = hit else { continue };
        let mut tgt = hit.id;
        if fs[tgt].role == Some("version") {
            if let Some(t) = fs[tgt].target {
                tgt = t;
            }
        }
        if let Some(&e) = pool_of[i].as_deref().filter(|p| pool_of[tgt].as_deref() != Some(*p)).and_then(|p| own_ed.get(&(tgt, p))) {
            tgt = e;
        }
        fs[i].target = Some(tgt);
        let cr = fs[i].comm_root;
        fs[i].role = Some(if cr >= 0 && trans_dir().is_match(&fs[i].dirs[cr as usize]) { "trans" } else { "comm" });
        let root_dir = if cr >= 0 { fs[i].dirs[cr as usize].clone() } else { String::new() };
        let mut tgt_tok: HashSet<String> = tokens_of(&fs[tgt].title).into_iter().chain(tokens_of(&fs[tgt].name)).chain(tokens_of(&root_dir)).collect();
        tgt_tok.insert("על".into());
        // "הגהות הב"ח על מסכת ברכות" is "הגהות הב"ח", not "הגהות הב"ח – מסכת"
        tgt_tok.insert("מסכת".into());
        tgt_tok.insert("פרקי".into());
        let keep = |w: &&str| -> bool {
            let n = norm(w);
            !n.is_empty() && !tgt_tok.contains(&n) && !chain_tok.contains(&n)
        };
        let lab = if !chain.is_empty() {
            let mut lab = chain[0].clone();
            if chain.len() > 1 {
                lab.push_str(&format!(" ({})", chain[1..].join(", ")));
            }
            let extra = js_split(ws_split(), &title).into_iter().filter(keep).collect::<Vec<_>>().join(" ");
            if !extra.is_empty() {
                lab.push_str(&format!(" – {extra}"));
            }
            lab
        } else if !label_base.is_empty() {
            let mut lab = label_base.clone();
            let rest = js_split(al_split(), &title)[1..].join(" על ");
            let extra = js_split(ws_split(), &rest).into_iter().filter(keep).collect::<Vec<_>>().join(" ");
            if !extra.is_empty() && hit.len > 0 {
                lab.push_str(&format!(" – {extra}"));
            }
            lab
        } else {
            js_split(ws_split(), &title).into_iter().filter(keep).collect::<Vec<_>>().join(" ")
        };
        fs[i].label = if lab.is_empty() { title.clone() } else { lab };
        fs[i].group = if cr >= 0 { root_dir } else { fs[i].dirs.iter().find(|d| group_dirs().is_match(d)).cloned().unwrap_or_else(|| "פירושים".into()) };
    }
    // a commentary kept in the folder of another edition of its book (כתאב אלתאג') says so: beside the
    // book's other commentaries of the same name it is that edition's
    let edition: HashMap<usize, Vec<String>> = fs.iter().filter(|f| f.role == Some("version")).filter_map(|f| Some((f.target?, f.label.clone()))).fold(HashMap::new(), |mut m, (t, l)| {
        m.entry(t).or_insert_with(Vec::new).push(l);
        m
    });
    for f in fs.iter_mut() {
        if !matches!(f.role, Some("comm" | "trans")) {
            continue;
        }
        let Some(eds) = f.target.and_then(|t| edition.get(&t)) else { continue };
        if let Some(d) = eds.iter().find(|d| !d.is_empty() && f.dirs.iter().any(|x| x == *d)) {
            if !f.label.contains(d.as_str()) {
                f.label = format!("{} ({d})", f.label);
            }
        }
    }
    // a commentary whose base the library's order names by work id (two books of one title in two packs:
    // the private pool's Tosefta and Otzaria's): that very book, whatever the names would say
    if base_of.iter().any(Option::is_some) {
        let at: HashMap<i64, usize> = fs.iter().enumerate().map(|(i, f)| (f.id, i)).collect();
        for (i, b) in base_of.iter().enumerate() {
            let Some(&t) = b.and_then(|b| at.get(&b)) else {
                continue;
            };
            if t == i {
                continue;
            }
            let (bt, bn) = (fs[t].title.clone(), fs[t].name.clone());
            let f = &mut fs[i];
            f.target = Some(t);
            f.role = Some(if f.dirs.iter().any(|d| trans_dir().is_match(d)) { "trans" } else { "comm" });
            f.commish = true;
            f.label = match without_base(&f.title, &[own_name(&bt), &bt, &bn]) {
                // "תרגום משלי" → "תרגום כתובים": its folder says which
                "תרגום" => f.dirs.last().cloned().unwrap_or_else(|| f.title.clone()),
                lab => lab.to_string(),
            };
            f.group = if f.comm_root >= 0 { f.dirs[f.comm_root as usize].clone() } else { f.dirs.iter().find(|d| group_dirs().is_match(d)).cloned().unwrap_or_else(|| "פירושים".into()) };
        }
    }
    remember(&fs, &key_map, &short_map);
    let otz_rows = match otz {
        Some(pairs) => otz_candidates(&fs, &other_ed, &fixed, pairs),
        None => vec![],
    };
    let id_of = |i: usize| fs[i].id;
    let rows: Vec<Value> = fs.iter().map(|f| json!([f.title, f.coll, f.comm_root, f.commish, f.k2, f.target.map(id_of), f.role, f.label, f.group])).collect();
    Ok(json!({
        "n": fs.len(),
        "files": rows,
        "keyMap": key_order.iter().map(|k| json!([k, id_of(key_map[k])])).collect::<Vec<_>>(),
        "shortMap": short_order.iter().map(|k| json!([k, short_map[k].iter().map(|s| json!({ "id": id_of(s.id), "coll": s.coll })).collect::<Vec<_>>()])).collect::<Vec<_>>(),
        "titleMap": title_order.iter().map(|k| json!([k, id_of(title_map[k])])).collect::<Vec<_>>(),
        "otz": otz_rows,
    }))
}

// ---------------------------------------------------------------- references written in the books

/// What the last lib_links found, for resolving references such as (בראשית א, ג) without the window.
struct Known {
    key_map: HashMap<String, usize>,
    short_map: HashMap<String, Vec<(usize, bool)>>,
    paths: Vec<String>,
}
fn known() -> &'static parking_lot::RwLock<Option<std::sync::Arc<Known>>> {
    static K: OnceLock<parking_lot::RwLock<Option<std::sync::Arc<Known>>>> = OnceLock::new();
    K.get_or_init(|| parking_lot::RwLock::new(None))
}
static KNOWN_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn remember(fs: &[F], key_map: &HashMap<String, usize>, short_map: &HashMap<String, Vec<Short>>) {
    let k = Known { key_map: key_map.clone(), short_map: short_map.iter().map(|(k, v)| (k.clone(), v.iter().map(|s| (s.id, s.coll.is_empty())).collect())).collect(), paths: fs.iter().map(|f| f.path.clone()).collect() };
    *known().write() = Some(std::sync::Arc::new(k));
    KNOWN_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
}

// lib_links keeps its answers for a library it has seen (libscan::memo). The names are kept once, with the key
// of the answer they came with; an answer given again from what was kept makes its own names anew from the
// answer itself (rare: another window with another library), so no library's names are kept beside the last.
static KNOWN_KEY: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// The names lib_links just found go with its answer `key`.
pub fn keep_known(key: u64) {
    KNOWN_KEY.store(key, std::sync::atomic::Ordering::SeqCst);
}
/// lib_links answered `key` from what it kept: the library's names are that answer's again, made from it and
/// from the files it was asked about, in the order they were given.
pub fn recall_known(key: u64, answer: &Value, files: impl FnOnce() -> Vec<FileIn>) {
    if KNOWN_KEY.load(std::sync::atomic::Ordering::SeqCst) == key && known().read().is_some() {
        return;
    }
    *known().write() = Some(std::sync::Arc::new(known_from(answer, &files())));
    KNOWN_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    KNOWN_KEY.store(key, std::sync::atomic::Ordering::SeqCst);
}
/// What `remember` kept when `links` gave `answer` for `files`, from the answer itself: it names books by the
/// window's ids, `Known` by their place in the list.
fn known_from(answer: &Value, files: &[FileIn]) -> Known {
    let at: HashMap<i64, usize> = files.iter().enumerate().map(|(i, f)| (f.id, i)).collect();
    let pairs = |k: &str| answer[k].as_array().map(|v| v.as_slice()).unwrap_or(&[]);
    Known {
        key_map: pairs("keyMap").iter().filter_map(|e| Some((e[0].as_str()?.to_string(), *at.get(&e[1].as_i64()?)?))).collect(),
        short_map: pairs("shortMap")
            .iter()
            .filter_map(|e| {
                let list = e[1].as_array()?.iter().filter_map(|s| Some((*at.get(&s["id"].as_i64()?)?, s["coll"].as_str().unwrap_or("").is_empty()))).collect();
                Some((e[0].as_str()?.to_string(), list))
            })
            .collect(),
        paths: files.iter().map(|f| f.path.clone()).collect(),
    }
}

/// Changes every time the library's names change (a new lib_links).
pub fn known_gen() -> u64 {
    KNOWN_GEN.load(std::sync::atomic::Ordering::SeqCst)
}

/// The reader's resolveRefText, the book's part: the library's book a name written in a reference means.
pub fn resolve_book(name: &str) -> Option<String> {
    let g = known().read();
    let k = g.as_ref()?;
    let toks: Vec<String> = norm(name).split(' ').filter(|t| !t.is_empty()).map(|t| t.to_string()).collect();
    for i in 0..toks.len() {
        let sub = toks[i..].join(" ");
        if let Some(&id) = k.key_map.get(&sub) {
            return Some(k.paths[id].clone());
        }
        if let Some(s) = k.short_map.get(&sub) {
            let pref = s.iter().find(|x| x.1).or(if s.len() == 1 { s.first() } else { None });
            if let Some(p) = pref {
                return Some(k.paths[p.0].clone());
            }
        }
    }
    None
}

// ---------------------------------------------------------------- Otzaria's commentaries

/// The ways a part of the Tur and of the Shulchan Aruch is written in short, as they are typed and as books cite
/// it: "טור או"ח", "שו"ע יו"ד" (as `norm` leaves them).
fn code_names(title: &str) -> Vec<String> {
    let codes: &[&str] = if title.starts_with("ארבעה טורים, ") {
        &["טור", "ארבעה טורים"]
    } else if title.starts_with("שולחן ערוך, ") {
        &["שו\"ע", "שולחן ערוך"]
    } else {
        return vec![];
    };
    let part = title.split_once(", ").map_or("", |x| x.1);
    let short: &[&str] = match part {
        "אורח חיים" => &["או\"ח", "א\"ח"],
        "יורה דעה" => &["יו\"ד", "י\"ד"],
        "אבן העזר" => &["אה\"ע", "אבה\"ע"],
        "חושן משפט" => &["חו\"מ", "ח\"מ"],
        _ => return vec![],
    };
    codes.iter().flat_map(|c| std::iter::once(&part).chain(short).map(move |p| norm(&format!("{c} {p}")))).collect()
}

/// the reader's `\s+על\s+<name>$` taken off the end of a title
fn strip_al(title: &str, name: &str) -> String {
    let re = Regex::new(&format!("[\\s\\x{{FEFF}}]+על[\\s\\x{{FEFF}}]+{}$", regex::escape(name)));
    match re {
        Ok(re) => re.replace(title, "").into_owned(),
        Err(_) => title.to_string(),
    }
}

/// The reader's otzAugment, the part that depends only on the library and the Otzaria links (not on the
/// user's own links, which the window checks): for every pair of books Otzaria links mostly as commentary
/// or translation, the library's book of the commentary, the book it is on, its role and its label.
/// `pairs`: the rows of otzlinks::summary, [src, tgt, links, commentary-like, targum, daf].
fn otz_candidates(fs: &[F], other_ed: &[bool], fixed: &[bool], pairs: &Value) -> Vec<Value> {
    let mut named: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, f) in fs.iter().enumerate() {
        let (a, b) = (norm(&f.name), norm(&f.title));
        named.entry(a.clone()).or_default().push(i);
        if b != a {
            named.entry(b).or_default().push(i);
        }
    }
    let otz_re = Regex::new("(?i)אוצריא|otzaria").unwrap();
    // Otzaria's line links count the lines of the books they were made for: never another edition's
    for v in named.values_mut() {
        // books that came from Otzaria itself first, then the shorter names (a stable sort, as the reader's)
        v.sort_by_key(|&i| (other_ed[i], !otz_re.is_match(&fs[i].path), fs[i].name.encode_utf16().count()));
    }
    let talmud = Regex::new("בבלי|תלמוד").unwrap();
    let mut out = vec![];
    for p in pairs.as_array().into_iter().flatten() {
        let Some(p) = p.as_array() else { continue };
        let (src, tgt) = (p[0].as_str().unwrap_or(""), p[1].as_str().unwrap_or(""));
        let (cnt, comm, targ) = (p[2].as_i64().unwrap_or(0), p[3].as_i64().unwrap_or(0), p[4].as_i64().unwrap_or(0));
        let daf = p[5].as_bool().unwrap_or(false);
        if cnt < 3 || ((comm + targ) as f64) / (cnt as f64) < 0.6 {
            continue;
        }
        let Some(&si) = named.get(&norm(src)).and_then(|v| v.first()) else { continue };
        let Some(c) = named.get(&norm(tgt)) else { continue };
        let ti = if c.len() > 1 && daf { c.iter().copied().find(|&i| talmud.is_match(&fs[i].path)).unwrap_or(c[0]) } else { c[0] };
        // a book of the library's own list has its one base already, or stands beside each of its bases by its links
        if ti == si || fixed[si] {
            continue;
        }
        let lab = strip_al(&strip_al(&fs[si].title, &fs[ti].title), &fs[ti].name);
        let lab = if lab.is_empty() { fs[si].title.clone() } else { lab };
        out.push(json!([fs[si].id, fs[ti].id, if targ > comm { "trans" } else { "comm" }, lab]));
    }
    out
}

// ---------------------------------------------------------------- quick open (Ctrl+K)

struct Qk {
    id: i64,
    main: bool,
    /// one of the base texts (ספרי יסוד), shown in a group of its own before the other books: its place among them
    /// from 1 (the Bible, the Mishna … by their own order); 0 = it is none
    base: u32,
    title_len: usize,
    t: String,
    n: String,
    all: String,
    lt: String,
    /// its folders' names
    dirs: Vec<String>,
    /// the words of its title written as abbreviations: רש"י, או"ח
    marks: Vec<String>,
    /// its other names (a pack book the library's order renamed: its source title), normalised
    al: Vec<String>,
}

/// Is `tok` an acronym of words that follow each other in `name`: each of them begins with its part of `tok`
/// (שוע = שו|ע = שולחן ערוך, מב = משנה ברורה, שות = שאלות ותשובות), two words at least?
fn qk_acronym(tok: &str, name: &str) -> bool {
    let t: Vec<char> = tok.chars().collect();
    if t.len() < 2 {
        return false;
    }
    let words: Vec<Vec<char>> = name.split(' ').filter(|w| !w.is_empty()).map(|w| w.chars().collect()).collect();
    // from word i, the letters of tok from k on: can they be the beginnings of words i, i+1, …?
    fn rest(t: &[char], k: usize, words: &[Vec<char>], i: usize, n: usize) -> bool {
        if k == t.len() {
            return n >= 2;
        }
        let Some(w) = words.get(i) else { return false };
        let mut j = 0;
        while j < w.len() && k + j < t.len() && w[j] == t[k + j] {
            j += 1;
            if rest(t, k + j, words, i + 1, n + 1) {
                return true;
            }
        }
        false
    }
    (0..words.len()).any(|i| rest(&t, 0, &words, i, 0))
}

fn qk() -> &'static parking_lot::Mutex<Vec<Qk>> {
    static Q: OnceLock<parking_lot::Mutex<Vec<Qk>>> = OnceLock::new();
    Q.get_or_init(|| parking_lot::Mutex::new(vec![]))
}

fn ulen(s: &str) -> usize {
    s.encode_utf16().count()
}

/// the reader's qkLoose: past the first letter, ו and י do not count
fn qk_loose(s: &str) -> String {
    norm(s)
        .split(' ')
        .map(|w| {
            if ulen(w) > 2 {
                let mut it = w.chars();
                let f = it.next().unwrap();
                std::iter::once(f).chain(it.filter(|c| *c != 'ו' && *c != 'י')).collect()
            } else {
                w.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct QkIndexArgs<'a> {
    /// The library's books, a row each: [id, title, name, folders (a / between them), author, a book of the
    /// user's own, its place among the base texts from 1 (0: none of them), its number in the engine's scan (-1: none)]. Read where they are in the request: a library is
    /// tens of thousands of rows.
    #[serde(borrow)]
    books: Vec<(i64, &'a str, &'a str, &'a str, &'a str, bool, u32, i64)>,
    /// The engine's scan the numbers are of (`lib_scan`): the books' other names are taken from it.
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    scan: Option<u64>,
}

/// The books for quick open (kept until the next list); answers how many.
pub(crate) fn qk_index(_: &std::path::Path, a: QkIndexArgs) -> anyhow::Result<usize> {
    let scan = a.scan.and_then(crate::libscan::get);
    let idx: Vec<Qk> = a
        .books
        .into_iter()
        .map(|(id, title, name, dirs, au, main, base, g)| {
            let tt = if title.is_empty() { name } else { title };
            let (t, n, d, au) = (norm(tt), norm(name), norm(dirs), norm(au));
            let lt = format!("{} {}", qk_loose(tt), qk_loose(name));
            let all = format!("{t} {n} {au} {d}");
            let marks = title.split_whitespace().filter(|w| crate::abbr::is_abbr(w)).map(norm).collect();
            let dirs = dirs.split('/').map(norm).filter(|x| !x.is_empty()).collect();
            let al = match (&scan, usize::try_from(g)) {
                (Some(sc), Ok(g)) => sc.get(g).map(|e| e.aliases.iter().map(|x| norm(x)).filter(|x| !x.is_empty() && *x != t).collect()).unwrap_or_default(),
                _ => vec![],
            };
            Qk { id, main, base, title_len: ulen(tt), t, n, all, lt, dirs, marks, al }
        })
        .collect();
    let n = idx.len();
    *qk().lock() = idx;
    Ok(n)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct QkFindArgs {
    /// What was typed.
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    q: Option<String>,
    /// How many books at most (40).
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    max: Option<u64>,
    /// The books read last: { id: its place in the history, 0 the newest }.
    #[serde(default, deserialize_with = "lenient::whole")]
    #[cfg_attr(test, ts(optional = nullable))]
    recent: Option<HashMap<String, f64>>,
}

/// `qk_find`'s answer.
#[derive(serde::Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct QkFound {
    /// The books found, the best first: the base texts (ספרי יסוד) whose names fit first, a group of their own.
    pub ids: Vec<i64>,
    /// How many of `ids` are that group.
    pub base: usize,
    /// What was typed, made Hebrew: it was typed with the English keyboard (crtah, → בראשית), and searched so.
    pub typed: Option<String>,
    /// A place in a book is what was typed (רמב"ם תשובה ג, ב"ק ב.): the book, and what follows its name.
    pub place: Option<QkPlace>,
}
#[derive(serde::Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct QkPlace {
    /// The books of that name (its copies in several libraries), the best first.
    pub ids: Vec<i64>,
    /// Its numbers in letters; after a daf's number its side, "." or ":".
    pub rest: Vec<String>,
}

/// How well a book's name fits one wording of what was typed (0: not at all), and whether every word of it is a
/// whole word of the name.
fn qk_fits(x: &Qk, r: &Reading, text: &str) -> (f64, bool) {
    // every word typed is, or begins, a word of `hay`
    let words = |hay: &str| -> Option<bool> { r.words.iter().try_fold(true, |full, w| hay.split(' ').filter_map(|h| w.is(h)).max().map(|b| full && b)) };
    let (t, n) = (words(&x.t), if x.n == x.t { None } else { words(&x.n) });
    let full = t == Some(true) || n == Some(true);
    if x.t == text || x.n == text {
        return (100.0, true);
    }
    if x.al.iter().any(|a| a == text) {
        return (95.0, true);
    }
    // the name of a base text's own section: תורה, תלמוד בבלי, ספר המדע ("הלכה" holds other things besides)
    if x.base > 0 && text != "הלכה" && x.dirs.iter().any(|d| d == text || d.strip_prefix("ספר ").or(d.strip_prefix("סדר ")) == Some(text)) {
        return (90.0, true);
    }
    if (t.is_some() && x.t.starts_with(text)) || (n.is_some() && x.n.starts_with(text)) {
        return (85.0, full);
    }
    if x.al.iter().any(|a| a.starts_with(text) && words(a).is_some()) {
        return (80.0, full);
    }
    if (t.is_some() && x.t.contains(text)) || (n.is_some() && x.n.contains(text)) {
        return (70.0, full);
    }
    // every word typed begins a word of the name ("הלכות יסו" → "הלכות יסודי התורה")
    if t.is_some() || n.is_some() {
        return (60.0, full);
    }
    // … or of the name and its section, for a base text: "תלמוד בבלי ברכות", "תורה בראשית"
    if x.base > 0 && r.words.len() > 1 {
        let of = |h: &str, w: &Word| h.split(' ').filter_map(|h| w.is(h)).max();
        let (mut full, mut own, mut all) = (true, false, true);
        for w in &r.words {
            let by_name = of(&x.t, w);
            own |= by_name.is_some();
            match by_name.or_else(|| x.dirs.iter().filter_map(|d| of(d, w).or_else(|| of(d, &Word { t: format!("ה{}", w.t), how: w.how }))).max()) {
                Some(b) => full &= b,
                None => all = false,
            }
        }
        if all && own {
            return (58.0, full);
        }
    }
    if x.al.iter().any(|a| words(a).is_some()) {
        return (55.0, false);
    }
    (0.0, false)
}

/// The same for the words as they were typed, when no wording fits: a word inside a word, an acronym of the name,
/// the author and the folders, the name without ו and י.
fn qk_fits_loosely(x: &Qk, r: &Reading, ltoks: &[&str]) -> f64 {
    let whole = |hay: &str, w: &Word| hay.split(' ').any(|h| w.is(h) == Some(true));
    let inside = |hay: &str, w: &Word| if w.how == How::Whole { whole(hay, w) } else { hay.contains(&w.t) };
    if r.words.iter().all(|w| inside(&x.t, w) || inside(&x.n, w)) {
        // a word typed only inside a word of the name ("יסו" in "איסורי"): never ahead of the above
        45.0
    } else if r.words.iter().all(|w| inside(&x.t, w) || qk_acronym(&w.t, &x.t)) {
        // an acronym of the name: שוע ערוה"ש, מב
        50.0
    } else if r.words.iter().all(|w| inside(&x.all, w)) {
        40.0
    } else if r.words.iter().zip(ltoks).all(|(w, l)| if w.how == How::Whole { whole(&x.lt, w) } else { x.lt.contains(l) }) {
        30.0
    } else {
        0.0
    }
}

/// The books for what was typed, the best first (the book-list search of the library panel and the home page). A
/// book is found by its name, by the name people call it and by an abbreviation of it (`booknames.rs`).
pub(crate) fn qk_find(_: &std::path::Path, a: QkFindArgs) -> anyhow::Result<QkFound> {
    let q = a.q.as_deref().unwrap_or("");
    // Hebrew typed with the English keyboard: no Hebrew letter at all, and every word a Hebrew one in its keys
    let p = crate::squery::prep(q);
    let typed = p.keyboard.as_ref().map(|_| p.text.clone());
    let q = typed.as_deref().unwrap_or(q);
    let max = a.max.unwrap_or(40) as usize;
    let recent = a.recent.unwrap_or_default();
    let idx = qk().lock();
    let (mut ids, mut base) = qk_list(&idx, q, max, &recent);
    let place = qk_place(&idx, q);
    // the book of the place stands first in the list as well
    if let Some(p) = &place {
        let is_base = p.ids.iter().filter(|i| idx.iter().any(|x| x.id == **i && x.base > 0)).count();
        base = is_base + ids[..base].iter().filter(|i| !p.ids.contains(i)).count();
        ids.retain(|i| !p.ids.contains(i));
        ids.splice(if is_base > 0 { 0..0 } else { base..base }, p.ids.iter().copied());
        ids.truncate(max);
        base = base.min(ids.len());
    }
    Ok(QkFound { place, ids, base, typed })
}

fn qk_list(idx: &[Qk], q: &str, max: usize, recent: &HashMap<String, f64>) -> (Vec<i64>, usize) {
    let mut reads = crate::booknames::readings(q);
    if reads.is_empty() {
        return (vec![], 0);
    }
    let lq = qk_loose(q);
    let ltoks: Vec<&str> = lq.split(' ').collect();
    let nql = ulen(&norm(q)) as f64;
    let mut out: Vec<(bool, f64, usize, &Qk)> = vec![];
    // (what was typed as an abbreviation is found as the letters it is only when it is found in no other way)
    for turn in 0..2 {
        if turn == 1 {
            if !out.is_empty() || reads[0].words.iter().all(|w| w.how != How::Whole) {
                break;
            }
            reads.truncate(1);
            reads[0].words.iter_mut().for_each(|w| w.how = How::Open);
        }
        let texts: Vec<String> = reads.iter().map(Reading::text).collect();
        let one = |x| {
            let x: &Qk = x;
            let mut s: f64 = 0.0;
            let mut lead = false;
            for (r, text) in reads.iter().zip(&texts) {
                let (mut v, full) = qk_fits(x, r, text);
                if v == 0.0 {
                    continue;
                }
                // רא"ש is not the ראש of ראש השנה
                if r.words.iter().any(|w| w.how == How::Whole && !x.marks.iter().any(|m| w.is(m).is_some())) {
                    v -= 30.0;
                }
                // (nor is תוס' first of all the beginning of תוספתא)
                if !r.sure && r.cost == 0.0 && r.words.iter().any(|w| w.how == How::Cut) {
                    v -= 20.0;
                }
                // a base text whose name fits (not one found only by its folder or author) leads
                lead |= x.base > 0 && r.sure;
                // a word that is the whole of a word of the name before one that only begins it
                s = s.max(v - r.cost + if x.base > 0 && full && v < 90.0 { 4.0 } else { 0.0 });
            }
            if s == 0.0 {
                s = qk_fits_loosely(x, &reads[0], &ltoks);
            }
            if s <= 0.0 {
                return None;
            }
            if let Some(r) = recent.get(&x.id.to_string()) {
                s += 12.0 - r.min(12.0);
            }
            if x.main {
                s += 3.0;
            }
            // (the base texts that fit alike stand in their own order, not by the length of their names)
            if !lead {
                s -= ((ulen(&x.t) as f64 - nql) / 6.0).clamp(-10.0, 10.0);
            }
            Some((lead, s, if lead { x.base as usize } else { x.title_len }, x))
        };
        out = idx.par_iter().filter_map(one).collect();
    }
    out.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.total_cmp(&a.1)).then(a.2.cmp(&b.2)));
    let ids: Vec<i64> = out.iter().take(max).map(|x| x.3.id).collect();
    let base = out.iter().take(max).take_while(|x| x.0).count();
    (ids, base)
}

/// The place that was typed: a book named exactly, or the one base text whose name holds the words, and numbers.
fn qk_place(idx: &[Qk], q: &str) -> Option<QkPlace> {
    let exact = |r: &Reading, text: &str| -> Vec<&Qk> {
        let mut v: Vec<&Qk> = idx.iter().filter(|x| x.t == text || x.n == text || x.al.iter().any(|a| a == text)).collect();
        if v.is_empty() {
            // "רש"י שבת" is רש"י על שבת
            v = idx.iter().filter(|x| x.t.contains(" על ") && x.t.replacen(" על ", " ", 1) == text).collect();
        }
        v.sort_by_key(|x| (x.base == 0, x.t != text, !x.main));
        if v.is_empty() && r.words.len() > 1 {
            // "רמב"ם תשובה": the one base text that has these words in its name
            v = idx.iter().filter(|x| x.base > 0 && matches!(qk_fits(x, r, text), (s, true) if s < 90.0)).collect();
            if v.iter().any(|x| x.base != v[0].base) {
                v.clear();
            }
        }
        v
    };
    let find = |name: &str| crate::booknames::readings(name).iter().filter(|r| r.sure || r.cost == 0.0).map(|r| exact(r, &r.text())).find(|v| !v.is_empty());
    let ways = crate::booknames::places(q);
    // (a name that ends as a number does, "שמואל א", is a book and no place)
    if ways.is_empty() || crate::booknames::readings(q).iter().any(|r| r.sure && idx.iter().any(|x| x.t == r.text())) {
        return None;
    }
    ways.into_iter().find_map(|(name, rest)| find(&name).map(|v| QkPlace { ids: v.iter().take(8).map(|x| x.id).collect(), rest }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_book_list_search_puts_the_base_texts_first_and_reads_acronyms_and_the_english_keyboard() {
        let dir = std::path::Path::new(".");
        let rows: Vec<(i64, &str, &str, &str, &str, bool, u32, i64)> = vec![
            (0, "בראשית רבה", "בראשית רבה", "מדרש", "", false, 0, -1),
            (1, "רש\"י על בראשית", "רש\"י על בראשית", "תנך מפרשים", "רש\"י", false, 0, -1),
            (2, "בראשית", "בראשית", "תנך תורה", "", false, 1, -1),
            (3, "תמיד", "תמיד", "תלמוד בבלי", "", false, 1, -1),
            (4, "תמיד נר", "תמיד נר", "ספרים", "", false, 0, -1),
            (5, "שולחן ערוך, אורח חיים", "שולחן ערוך, אורח חיים", "הלכה", "", false, 1, -1),
            (6, "משנה ברורה", "משנה ברורה", "הלכה", "", false, 0, -1),
        ];
        qk_index(dir, QkIndexArgs { books: rows.clone(), scan: None }).unwrap();
        let find = |q: &str| qk_find(dir, QkFindArgs { q: Some(q.into()), max: Some(10), recent: None }).unwrap();
        let r = find("בראשית");
        assert_eq!((r.ids[0], r.base), (2, 1));
        let r = find("תמיד");
        assert_eq!((r.ids[0], r.base), (3, 1));
        assert_eq!(find("שו\"ע או\"ח").ids.first(), Some(&5));
        assert_eq!(find("מ\"ב").ids.first(), Some(&6));
        // a word typed that begins a word of the name before one found inside a word
        let rows2: Vec<(i64, &str, &str, &str, &str, bool, u32, i64)> =
            vec![(0, "משנה תורה, הלכות איסורי מזבח", "משנה תורה, הלכות איסורי מזבח", "הלכה", "", false, 1, -1), (1, "משנה תורה, הלכות יסודי התורה", "משנה תורה, הלכות יסודי התורה", "הלכה", "", false, 1, -1)];
        qk_index(dir, QkIndexArgs { books: rows2, scan: None }).unwrap();
        let r = find("הלכות יסו");
        assert_eq!((r.ids.first(), r.base), (Some(&1), 1));
        qk_index(dir, QkIndexArgs { books: rows.clone(), scan: None }).unwrap();
        let r = find("crtah,");
        assert_eq!(r.typed.as_deref(), Some("בראשית"));
        assert_eq!(r.ids[0], 2);
        by_the_names_people_call_them();
    }
    /// (part of the test above: the index is one for the whole program)
    fn by_the_names_people_call_them() {
        let dir = std::path::Path::new(".");
        let t = |id: i64, title: &'static str, dirs: &'static str, base: u32| (id, title, title, dirs, "", false, base, -1i64);
        let rows = vec![
            t(0, "בראשית", "מקרא/תורה", 1),
            t(1, "שמואל א", "מקרא/נביאים", 2),
            t(2, "משנה בבא קמא", "משנה/סדר נזיקין", 3),
            t(3, "משנה אבות", "משנה/סדר נזיקין", 4),
            t(4, "ברכות", "תלמוד בבלי/סדר זרעים", 5),
            t(5, "ראש השנה", "תלמוד בבלי/סדר מועד", 6),
            t(6, "בבא קמא", "תלמוד בבלי/סדר נזיקין", 7),
            t(7, "תוספתא ברכות", "תוספתא/סדר זרעים", 8),
            t(8, "משנה תורה, הלכות יסודי התורה", "הלכה/משנה תורה/ספר המדע", 9),
            t(9, "משנה תורה, הלכות תשובה", "הלכה/משנה תורה/ספר המדע", 10),
            t(10, "משנה תורה, הלכות מגילה וחנוכה", "הלכה/משנה תורה/ספר זמנים", 11),
            t(11, "ארבעה טורים", "הלכה/טור", 12),
            t(12, "שולחן ערוך, אורח חיים", "הלכה/שולחן ערוך", 13),
            t(13, "שולחן ערוך, חושן משפט", "הלכה/שולחן ערוך", 14),
            t(20, "רמב\"ם על משנה אבות", "משנה/ראשונים", 0),
            t(21, "תוספות על ברכות", "תלמוד בבלי/ראשונים", 0),
            t(22, "רא\"ש על התורה", "מקרא/ראשונים", 0),
            t(23, "משנה ברורה", "הלכה/שולחן ערוך/אחרונים", 0),
            t(24, "הושעיה לישועה", "חסידות", 0),
            t(25, "לחם משנה על הלכות תשובה", "הלכה/משנה תורה/אחרונים", 0),
            t(26, "רש\"י על שבת", "תלמוד בבלי/ראשונים", 0),
        ];
        qk_index(dir, QkIndexArgs { books: rows, scan: None }).unwrap();
        let find = |q: &str| qk_find(dir, QkFindArgs { q: Some(q.into()), max: Some(20), recent: None }).unwrap();
        let lead = |q: &str| {
            let r = find(q);
            r.ids[..r.base].to_vec()
        };
        // the books themselves, in their own order, before the commentaries on them
        for q in ["רמב\"ם", "רמב״ם", "רמבם", "הרמב\"ם", "יד החזקה", "rnc\"o"] {
            assert_eq!(lead(q), [8, 9, 10], "{q}");
        }
        for (q, want) in [
            ("רמב\"ם הלכות תשובה", 9),
            ("רמב\"ם הל' תשובה", 9),
            ("רמב\"ם תשובה", 9),
            ("טור", 11),
            ("שו\"ע", 12),
            ("שלחן ערוך", 12),
            ("שו\"ע חו\"מ", 13),
            ("או\"ח", 12),
            ("חומש", 0),
            ("חומש בראשית", 0),
            ("שמו\"א", 1),
            ("גמרא ברכות", 4),
            ("מסכת ברכות", 4),
            ("ב\"ק", 6),
            ("ר\"ה", 5),
            ("משניות ב\"ק", 2),
            ("פרקי אבות", 3),
        ] {
            assert_eq!(lead(q).first(), Some(&want), "{q}");
        }
        for (q, want) in [("מ\"ב", 23), ("רא\"ש", 22), ("תוס' ברכות", 21), ("רמב\"ם על משנה", 20)] {
            assert_eq!(find(q).ids.first(), Some(&want), "{q}");
        }
        // letters of an abbreviation inside another word are not it
        assert!(!find("שו\"ע").ids.contains(&24));
        // a place written after the name people use
        for (q, id, rest) in [
            ("רמב\"ם תשובה ג", 9, &["ג"][..]),
            ("רמב\"ם הל' תשובה פ\"ג ה\"ב", 9, &["ג", "ב"]),
            ("רמב\"ם חנוכה ד", 10, &["ד"]),
            ("ב\"ק ב.", 6, &["ב", "."]),
            ("ברכות ה ע\"ב", 4, &["ה", ":"]),
            ("שו\"ע או\"ח סי' תרעא", 12, &["תרעא"]),
            ("שמואל א ג", 1, &["ג"]),
            ("רש\"י שבת כג", 26, &["כג"]),
            ("מ\"ב ב", 23, &["ב"]),
        ] {
            let r = find(q);
            let p = r.place.unwrap_or_else(|| panic!("{q}"));
            assert_eq!((p.ids[0], r.ids[0]), (id, id), "{q}");
            assert_eq!(p.rest.iter().map(|x| x.replace(['"', '\''], "")).collect::<Vec<_>>(), rest, "{q}");
        }
        for q in ["שמואל א", "ברא", "רמב\"ם", "שו\"ע או\"ח", "רמב\"ם שבת"] {
            assert_eq!(find(q).place, None, "{q}");
        }
    }
    #[test]
    fn a_book_named_like_a_collection_is_not_its_base() {
        // משנה ברורה is not the Mishna, and a book called just "משנה" is no commentary's base by that name alone
        let files = json!({ "files": [
            { "id": 0, "path": "@p/מדרש/אגדה/תלמוד ומדרש/משנה.txt", "title": "משנה" },
            { "id": 1, "path": "@p/הלכה/שולחן ערוך/מפרשים/משנה ברורה/משנה ברורה.txt", "title": "משנה ברורה" },
            { "id": 2, "path": "@p/הלכה/שולחן ערוך/מפרשים/משנה ברורה/משנה ברורה המבואר/משנה ברורה המבואר ח״א כרך ג.txt", "title": "משנה ברורה המבואר ח״א כרך ג" },
            { "id": 3, "path": "@p/משנה/סדר זרעים/משנה ברכות.txt", "title": "משנה ברכות" },
            { "id": 4, "path": "@p/משנה/מפרשים/ברטנורא/ברטנורא על משנה ברכות.txt", "title": "ברטנורא על משנה ברכות" },
        ] });
        let r = links(&files, None).unwrap();
        assert_eq!(r["files"][1][5], Value::Null);
        assert_eq!(r["files"][2][5], Value::Null);
        assert_ne!(r["files"][1][1], "משנה");
        assert_eq!(r["files"][4][5], 3);
    }
    #[test]
    fn the_names_made_again_from_a_kept_answer_are_the_ones_that_were_kept() {
        // ids that are not the places in the list, as the window's are
        let list = json!([
            { "id": 40, "path": "ספרייה/תנך/תורה/בראשית.txt", "title": "בראשית" },
            { "id": 7, "path": "ספרייה/תנך/מפרשים/רשי/רשי על בראשית.txt", "title": "רש\"י על בראשית" },
            { "id": 12, "path": "ספרייה/תנך כתר/בראשית.txt", "title": "בראשית" },
            { "id": 3, "path": "ספרייה/תלמוד בבלי/סדר מועד/שבת.txt", "title": "שבת" },
            { "id": 9, "path": "ספרייה/משנה/סדר מועד/משנה שבת.txt", "title": "משנה שבת" },
        ]);
        for _ in 0..200 {
            let answer = links(&json!({ "files": list }), None).unwrap();
            let kept = known().read().clone().unwrap();
            // the names are the whole engine's: another test's library may have come in between
            if kept.paths.len() != 5 || kept.paths[3] != "ספרייה/תלמוד בבלי/סדר מועד/שבת.txt" {
                continue;
            }
            let again = known_from(&answer, &Vec::<FileIn>::deserialize(&list).unwrap());
            assert!(!kept.key_map.is_empty() && !kept.short_map.is_empty());
            assert_eq!(kept.key_map, again.key_map);
            assert_eq!(kept.short_map, again.short_map);
            assert_eq!(kept.paths, again.paths);
            return;
        }
        panic!("the names were never this library's");
    }
    #[test]
    fn a_commentary_finds_its_base() {
        let files = json!({ "files": [
            { "id": 0, "path": "ספרייה/תנך/בראשית.txt", "title": "בראשית" },
            { "id": 1, "path": "ספרייה/מפרשי המקרא/רשי/רשי על בראשית.txt", "title": "רש\"י על בראשית" },
            { "id": 2, "path": "ספרייה/תנך כתר/בראשית.txt", "title": "בראשית" },
        ] });
        let r = links(&files, None).unwrap();
        assert_eq!(r["files"][1][5], 0);
        assert_eq!(r["files"][1][6], "comm");
        assert_eq!(r["files"][2][6], "version");
    }
    #[test]
    fn a_tanakh_book_in_another_edition_is_its_version() {
        let files = json!({ "files": [
            { "id": 0, "path": "ספרייה/מקרא/תורה/בראשית.txt", "title": "בראשית" },
            { "id": 1, "path": "ספרייה/מקרא/כתאב אלתאג'/תורה/בראשית (כתאב אלתאג').txt", "title": "בראשית (כתאב אלתאג')" },
            { "id": 2, "path": "ספרייה/שו\"ת/שו\"ת הרשב\"א (חלק א).txt", "title": "שו\"ת הרשב\"א (חלק א)" },
        ] });
        let r = links(&files, None).unwrap();
        assert_eq!(r["files"][1][5], 0);
        assert_eq!(r["files"][1][6], "version");
        assert_eq!(r["files"][1][7], "כתאב אלתאג'");
        assert!(r["files"][2][6].is_null());
        // a commentary in that edition's folder says it is that edition's
        let files = json!({ "files": [
            { "id": 0, "path": "ספרייה/מקרא/תורה/בראשית.txt", "title": "בראשית" },
            { "id": 1, "path": "ספרייה/מקרא/כתאב אלתאג'/תורה/בראשית (כתאב אלתאג').txt", "title": "בראשית (כתאב אלתאג')" },
            { "id": 2, "path": "ספרייה/מקרא/ראשונים/רשי/רש\"י על בראשית.txt", "title": "רש\"י על בראשית" },
            { "id": 3, "path": "ספרייה/מקרא/כתאב אלתאג'/ראשונים/רש״י/רש״י על בראשית.txt", "title": "רש״י על בראשית" },
        ] });
        let r = links(&files, None).unwrap();
        assert_eq!((r["files"][2][5].clone(), r["files"][2][7].clone()), (json!(0), json!("רש\"י")));
        assert_eq!((r["files"][3][5].clone(), r["files"][3][7].clone()), (json!(0), json!("רש״י (כתאב אלתאג')")));
    }
    #[test]
    fn each_packs_commentaries_go_to_its_own_edition() {
        // the owner's rule (Dec 2026): a private pool's edition (marked as another edition) stands
        // beside the main book of its name; the other packs' commentaries go to the main book, its own pool's to it
        for flip in [false, true] {
            let mut list = vec![
                json!({ "id": 0, "path": "ספרייה/מקרא/תורה/בראשית.txt", "title": "בראשית", "pool": "eshkolot" }),
                json!({ "id": 1, "path": "ספרייה/מקרא/תורה/בראשית (77).txt", "title": "בראשית", "pool": "private-x", "edition": false }),
            ];
            if flip {
                // which of them the scan lists first must not matter
                list.reverse();
            }
            list.extend([
                json!({ "id": 2, "path": "ספרייה/מקרא/ראשונים/רשי/רש\"י על בראשית.txt", "title": "רש\"י על בראשית", "pool": "otzaria" }),
                json!({ "id": 3, "path": "ספרייה/מקרא/תרגומים/תרגום אונקלוס על בראשית.txt", "title": "תרגום אונקלוס על בראשית", "pool": "otzaria" }),
                json!({ "id": 4, "path": "ספרייה/מקרא/ראשונים/רדק/רד\"ק על בראשית.txt", "title": "רד\"ק על בראשית", "pool": "private-x" }),
                json!({ "id": 5, "path": "ספרייה/מקרא/ראשונים/רשבם/רשב\"ם על בראשית.txt", "title": "רשב\"ם על בראשית" }),
                // a Talmud tractate twin: the number the scan adds to the path is no part of its name
                json!({ "id": 6, "path": "ספרייה/תלמוד בבלי/סדר מועד/שבת (81).txt", "title": "שבת", "pool": "private-x", "edition": false }),
                json!({ "id": 7, "path": "ספרייה/תלמוד בבלי/סדר מועד/שבת.txt", "title": "שבת", "pool": "otzaria" }),
                json!({ "id": 8, "path": "ספרייה/תלמוד בבלי/מפרשים/תוספות/תוספות על שבת.txt", "title": "תוספות על שבת", "pool": "otzaria" }),
                json!({ "id": 9, "path": "ספרייה/תלמוד בבלי/מפרשים/ריטבא/ריטב\"א על שבת.txt", "title": "ריטב\"א על שבת", "pool": "private-x" }),
            ]);
            let r = links(&json!({ "files": list }), None).unwrap();
            let row = |id: i64| r["files"].as_array().unwrap().iter().zip(list.iter()).find(|(_, f)| f["id"] == id).map(|(x, _)| x.clone()).unwrap();
            assert_eq!(row(1)[6], "version", "{flip}");
            assert_eq!(row(1)[5], 0);
            assert!(row(0)[6].is_null());
            assert_eq!(row(2)[5], 0, "Otzaria's Rashi goes to the main book");
            assert_eq!(row(3)[5], 0, "and Onkelos");
            assert_eq!(row(4)[5], 1, "the pool's own Radak to the pool's edition");
            assert_eq!(row(5)[5], 0, "a book of the user's folders to the main book");
            assert_eq!((row(6)[6].clone(), row(6)[5].clone()), (json!("version"), json!(7)));
            assert_eq!(row(8)[5], 7);
            assert_eq!(row(9)[5], 6);
        }
    }
    #[test]
    fn a_renamed_base_is_found_by_its_old_name() {
        // the library's order renamed "טור" to "ארבעה טורים"; the pack keeps the old title as an alias
        let files = json!({ "files": [
            { "id": 0, "path": "ספרייה/הלכה/טור/ארבעה טורים.txt", "title": "ארבעה טורים", "aliases": ["טור"] },
            { "id": 1, "path": "ספרייה/הלכה/טור/מפרשים/כפי אהרן על טור אורח חיים.txt", "title": "כפי אהרן על טור אורח חיים" },
        ] });
        let r = links(&files, None).unwrap();
        assert_eq!(r["files"][1][5], 0);
        assert_eq!(r["files"][1][6], "comm");
    }
    #[test]
    fn a_commentary_in_a_books_own_folder_finds_that_books_part() {
        // the commentaries on משנה תורה name only "הלכות X", in their own words; the Bavli's tractates are no base
        let files = json!({ "files": [
            { "id": 0, "path": "@p/הלכה/משנה תורה/ספר זמנים/משנה תורה, הלכות מגילה וחנוכה.txt", "title": "משנה תורה, הלכות מגילה וחנוכה" },
            { "id": 1, "path": "@p/הלכה/משנה תורה/ספר זמנים/משנה תורה, הלכות שופר וסוכה ולולב.txt", "title": "משנה תורה, הלכות שופר וסוכה ולולב" },
            { "id": 2, "path": "@p/הלכה/משנה תורה/ספר קדושה/משנה תורה, הלכות ערכים וחרמין.txt", "title": "משנה תורה, הלכות ערכים וחרמין" },
            { "id": 3, "path": "@p/תלמוד בבלי/סדר מועד/מגילה.txt", "title": "מגילה" },
            { "id": 4, "path": "@p/תלמוד בבלי/סדר קדשים/ערכין.txt", "title": "ערכין" },
            { "id": 5, "path": "@p/מדרש/משנה.txt", "title": "משנה" },
            { "id": 6, "path": "@p/הלכה/משנה תורה/מפרשים/משנה למלך/משנה למלך על משנה תורה, הלכות מגילה.txt", "title": "משנה למלך על משנה תורה, הלכות מגילה" },
            { "id": 7, "path": "@p/הלכה/משנה תורה/מפרשים/משנה למלך/משנה למלך על משנה תורה, הלכות לולב.txt", "title": "משנה למלך על משנה תורה, הלכות לולב" },
            { "id": 8, "path": "@p/הלכה/משנה תורה/מפרשים/מעשה רקח/מעשה רקח על הלכות ערכין וחרמין.txt", "title": "מעשה רקח על הלכות ערכין וחרמין" },
            { "id": 9, "path": "@p/הלכה/משנה תורה/מפרשים/קובץ על היד החזקה על משנה תורה, הלכות מגילה וחנוכה.txt", "title": "קובץ על היד החזקה על משנה תורה, הלכות מגילה וחנוכה" },
            { "id": 10, "path": "@p/הלכה/משנה תורה/מפרשים/בנין שלמה/בנין שלמה.txt", "title": "בנין שלמה" },
            { "id": 11, "path": "@p/מקרא/כתובים/שלמה.txt", "title": "שלמה" },
            { "id": 12, "path": "@p/תלמוד בבלי/ראשונים/רי\"ף/רי\"ף מגילה.txt", "title": "רי\"ף מגילה" },
            { "id": 13, "path": "@p/תלמוד בבלי/ראשונים/רי\"ף/מפרשים/כתוב שם/כתוב שם מגילה.txt", "title": "כתוב שם מגילה" },
            { "id": 14, "path": "@p/תלמוד בבלי/ראשונים/רי\"ף/מפרשים/ר\"ן/ר\"ן על מגילה.txt", "title": "ר\"ן על מגילה" },
        ] });
        let r = links(&files, None).unwrap();
        for (c, b) in [(6, 0), (7, 1), (8, 2), (9, 0), (13, 12), (14, 12)] {
            assert_eq!(r["files"][c][5], b, "{}", files["files"][c]["title"]);
        }
        assert_eq!(r["files"][10][5], Value::Null);
    }
    #[test]
    fn a_commentary_has_one_name_beside_every_part_of_a_work() {
        for (title, base, want) in [
            ("כסף משנה על משנה תורה, הלכות שבת", "משנה תורה, הלכות שבת", "כסף משנה"),
            ("מעשה רקח על הלכות שבת", "משנה תורה, הלכות שבת", "מעשה רקח"),
            ("חידושי רבי עקיבא איגר על מסכת ברכות", "ברכות", "חידושי רבי עקיבא איגר"),
            ("פסקי תוספות על ברכות", "תוספות על ברכות", "פסקי תוספות"),
            ("שיעורי הרב - יבמות", "יבמות", "שיעורי הרב"),
            ("מסורת התוספתא תוספתא שבת", "תוספתא שבת", "מסורת התוספתא"),
            ("יד אפרים על שלחן ערוך אורח חיים", "שולחן ערוך, אורח חיים", "יד אפרים"),
            ("בית יוסף, אורח חיים", "ארבעה טורים, אורח חיים", "בית יוסף"),
            ("כפי אהרן על טור חושן משפט", "ארבעה טורים, חושן משפט", "כפי אהרן"),
            ("רי\"ף ברכות", "ברכות", "רי\"ף"),
            ("משנה ברורה", "שולחן ערוך, אורח חיים", "משנה ברורה"),
            ("ברכות", "ברכות", "ברכות"),
        ] {
            assert_eq!(without_base(title, &[own_name(base), base]), want, "{title}");
        }
    }
    #[test]
    fn a_part_of_the_tur_is_known_by_its_short_names() {
        let tur = |id: usize, part: &str| json!({ "id": id, "path": format!("ספרייה/הלכה/טור/ארבעה טורים, {part}.txt"), "title": format!("ארבעה טורים, {part}"), "aliases": ["טור", format!("טור, {part}")], "fixed": true });
        let sa = json!({ "id": 2, "path": "ספרייה/הלכה/שולחן ערוך/שולחן ערוך, יורה דעה.txt", "title": "שולחן ערוך, יורה דעה", "fixed": true });
        let r = links(&json!({ "files": [tur(0, "אבן העזר"), tur(1, "אורח חיים"), sa] }), None).unwrap();
        let of = |name: &str| r["keyMap"].as_array().unwrap().iter().find(|e| e[0] == json!(norm(name))).map(|e| e[1].as_u64().unwrap());
        for (name, want) in [("טור או\"ח", Some(1)), ("טור אורח חיים", Some(1)), ("ארבעה טורים אה\"ע", Some(0)), ("שו\"ע יו\"ד", Some(2)), ("שו\"ע", None)] {
            assert_eq!(of(name), want, "{name}");
        }
        // the name all the parts share names none of them
        assert_eq!(of("טור"), None);
    }
    #[test]
    fn the_librarys_list_alone_says_what_a_book_comments_on() {
        let files = json!([
            { "id": 0, "path": "ספרייה/תורה/בראשית.txt", "title": "בראשית", "fixed": true },
            { "id": 1, "path": "ספרייה/מפרשים/רש\"י על בראשית.txt", "title": "רש\"י על בראשית", "fixed": true, "base": 0 },
            // named as a commentary, and the list does not have it: derashot
            { "id": 2, "path": "ספרייה/מפרשים/אמרי פלוני על בראשית.txt", "title": "אמרי פלוני על בראשית", "fixed": true },
            // the user's own book goes by its name
            { "id": 3, "path": "שלי/מפרשים/ביאורי על בראשית.txt", "title": "ביאורי על בראשית" },
        ]);
        let r = links(&json!({ "files": files }), None).unwrap();
        let of = |i: usize| (r["files"][i][5].clone(), r["files"][i][6].clone(), r["files"][i][7].clone());
        assert_eq!(of(1), (json!(0), json!("comm"), json!("רש\"י")));
        assert_eq!((of(2).0, of(2).1), (Value::Null, Value::Null));
        assert_eq!(of(3), (json!(0), json!("comm"), json!("ביאורי")));
    }
    #[test]
    fn only_what_follows_the_word_on_names_the_base() {
        let list = [
            ("מקרא/נביאים/יואל", "יואל"),
            ("מקרא/נביאים/יונה", "יונה"),
            ("תלמוד בבלי/סדר זרעים/ברכות", "ברכות"),
            ("תלמוד בבלי/סדר נשים/יבמות", "יבמות"),
            ("תלמוד ירושלמי/סדר זרעים/תלמוד ירושלמי ברכות", "תלמוד ירושלמי ברכות"),
            ("תלמוד ירושלמי/סדר זרעים/תלמוד ירושלמי בכורים", "תלמוד ירושלמי בכורים"),
            ("תלמוד ירושלמי/סדר זרעים/תלמוד ירושלמי שביעית", "תלמוד ירושלמי שביעית"),
            ("תלמוד ירושלמי/סדר נזיקין/תלמוד ירושלמי שבועות", "תלמוד ירושלמי שבועות"),
            ("משנה/סדר נזיקין/משנה אבות", "משנה אבות"),
            ("משנה/סדר טהרות/משנה אהלות", "משנה אהלות"),
            ("תלמוד בבלי/אחרונים/מרומי שדה", "מרומי שדה"),
            ("שו\"ת/ראשונים/בעלי התוספות", "בעלי התוספות"),
        ];
        // the commentary, and the book it is on (none: "")
        let comm = [
            ("חסידות/סאטמר/דברי יואל על התורה", ""),
            ("משנה/ראשונים/רבנו יונה על פרקי אבות", "משנה אבות"),
            ("משנה/אחרונים/מרומי שדה על מסכת אהלות", "משנה אהלות"),
            ("מקרא/ראשונים/עטרת זקנים - בעלי התוספות על התורה ומגילות", ""),
            ("תלמוד בבלי/מחברי זמננו/שיעורי הרב - יבמות - הערות על האשה רבה", "יבמות"),
            ("תלמוד ירושלמי/אחרונים/נועם ירושלמי על ברכות", "תלמוד ירושלמי ברכות"),
            ("תלמוד ירושלמי/אחרונים/גליוני הש\"ס על ירושלמי ברכות", "תלמוד ירושלמי ברכות"),
            ("תלמוד ירושלמי/מחברי זמננו/ירושלמי מבואר ומפורש על ביכורים", "תלמוד ירושלמי בכורים"),
            ("תלמוד ירושלמי/אחרונים/פני משה על שבועות", "תלמוד ירושלמי שבועות"),
            ("תלמוד ירושלמי/אחרונים/פני משה על שביעית", "תלמוד ירושלמי שביעית"),
            ("תלמוד בבלי/ראשונים/רשב\"א על ברכות", "ברכות"),
        ];
        let title = |p: &str| p.rsplit('/').next().unwrap().to_string();
        let files: Vec<Value> = list.iter().map(|x| x.0).chain(comm.iter().map(|x| x.0)).enumerate().map(|(i, p)| json!({ "id": i, "path": format!("ספרייה/{p}.txt"), "title": title(p) })).collect();
        let r = links(&json!({ "files": files }), None).unwrap();
        for (i, (p, want)) in comm.iter().enumerate() {
            let t = r["files"][list.len() + i][5].as_u64().map(|t| list[t as usize].1).unwrap_or("");
            assert_eq!(t, *want, "{p}");
        }
    }
}
