//! A small picture drawn by the program itself: smoothed shapes, thin lines and Hebrew letters in the program's own
//! fonts, straight into pixels. The small calendar of the taskbar's date (flyview.rs) is drawn with it: Windows' own
//! old drawing (GDI) does not smooth letters from top to bottom, and the program's fonts are not installed on the
//! computer, so the letters are drawn here from their outlines — the same on every computer and at every scale.
//! The fonts are small subsets (letters, digits, marks) of the program's Noto Sans Hebrew (the owner's choice, Dec 28 2026: one family, the menus')
//! (`ui/public/fonts`, SIL OFL, `LICENSE-Noto-OFL.txt`).
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

/// The fonts of the program: its menus' letters, and the same semibold
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Face {
    Text,
    Strong,
}

fn data(f: Face) -> &'static [u8] {
    match f {
        Face::Text => include_bytes!("NotoSansHebrew-Regular-cal.ttf"),
        Face::Strong => include_bytes!("NotoSansHebrew-SemiBold-cal.ttf"),
    }
}

/// Where a line stands in its box
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Align {
    Right,
    Left,
    Mid,
}

/// The part of each pixel an outline covers, added up edge by edge (the signed area under each edge)
struct Cover {
    w: usize,
    h: usize,
    a: Vec<f32>,
    start: (f32, f32),
    last: (f32, f32),
    /// from the font's units to the picture's pixels: x·k + ox, oy − y·k
    k: f32,
    ox: f32,
    oy: f32,
}

impl Cover {
    fn line(&mut self, p0: (f32, f32), p1: (f32, f32)) {
        if p0.1 == p1.1 {
            return;
        }
        let (dir, p0, p1) = if p0.1 < p1.1 { (1.0, p0, p1) } else { (-1.0, p1, p0) };
        let dxdy = (p1.0 - p0.0) / (p1.1 - p0.1);
        let mut x = p0.0;
        if p0.1 < 0.0 {
            x -= p0.1 * dxdy;
        }
        let y0 = p0.1.max(0.0);
        for y in y0 as usize..self.h.min(p1.1.ceil().max(0.0) as usize) {
            let row = y * self.w;
            let dy = ((y + 1) as f32).min(p1.1) - (y as f32).max(p0.1);
            let xnext = x + dxdy * dy;
            let d = dy * dir;
            let (x0, x1) = if x < xnext { (x, xnext) } else { (xnext, x) };
            let x0f = x0.floor();
            let x0i = x0f as i32;
            let x1c = x1.ceil();
            let x1i = x1c as i32;
            let mut add = |i: i32, v: f32| {
                if i >= 0 && (i as usize) < self.w {
                    self.a[row + i as usize] += v;
                }
            };
            if x1i <= x0i + 1 {
                let xm = 0.5 * (x + xnext) - x0f;
                add(x0i, d - d * xm);
                add(x0i + 1, d * xm);
            } else {
                let s = 1.0 / (x1 - x0);
                let x0r = x0 - x0f;
                let a0 = 0.5 * s * (1.0 - x0r) * (1.0 - x0r);
                let x1r = x1 - x1c + 1.0;
                let am = 0.5 * s * x1r * x1r;
                add(x0i, d * a0);
                if x1i == x0i + 2 {
                    add(x0i + 1, d * (1.0 - a0 - am));
                } else {
                    let a1 = s * (1.5 - x0r);
                    add(x0i + 1, d * (a1 - a0));
                    for xi in x0i + 2..x1i - 1 {
                        add(xi, d * s);
                    }
                    let a2 = a1 + (x1i - x0i - 3) as f32 * s;
                    add(x1i - 1, d * (1.0 - a2 - am));
                }
                add(x1i, d * am);
            }
            x = xnext;
        }
    }
    fn at(&self, x: f32, y: f32) -> (f32, f32) {
        (x * self.k + self.ox, self.oy - y * self.k)
    }
    /// The pixels' coverage, 0–1
    fn done(self) -> Vec<f32> {
        let mut out = vec![0f32; self.w * self.h];
        for y in 0..self.h {
            let mut acc = 0.0;
            for x in 0..self.w {
                acc += self.a[y * self.w + x];
                out[y * self.w + x] = acc.abs().min(1.0);
            }
        }
        out
    }
}

impl ttf_parser::OutlineBuilder for Cover {
    fn move_to(&mut self, x: f32, y: f32) {
        self.start = self.at(x, y);
        self.last = self.start;
    }
    fn line_to(&mut self, x: f32, y: f32) {
        let p = self.at(x, y);
        self.line(self.last, p);
        self.last = p;
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let (a, b, c) = (self.last, self.at(x1, y1), self.at(x, y));
        for i in 1..=8 {
            let t = i as f32 / 8.0;
            let u = 1.0 - t;
            let p = (u * u * a.0 + 2.0 * u * t * b.0 + t * t * c.0, u * u * a.1 + 2.0 * u * t * b.1 + t * t * c.1);
            self.line(self.last, p);
            self.last = p;
        }
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let (a, b, c, d) = (self.last, self.at(x1, y1), self.at(x2, y2), self.at(x, y));
        for i in 1..=10 {
            let t = i as f32 / 10.0;
            let u = 1.0 - t;
            let f = |a: f32, b: f32, c: f32, d: f32| u * u * u * a + 3.0 * u * u * t * b + 3.0 * u * t * t * c + t * t * t * d;
            let p = (f(a.0, b.0, c.0, d.0), f(a.1, b.1, c.1, d.1));
            self.line(self.last, p);
            self.last = p;
        }
    }
    fn close(&mut self) {
        self.line(self.last, self.start);
        self.last = self.start;
    }
}

/// A letter drawn at a size: its pixels and where they stand from the pen
struct Glyph {
    w: usize,
    h: usize,
    left: i32,
    top: i32,
    cov: Vec<f32>,
}

/// A letter of a font, at a size, moved by quarters of a pixel
type Key = (Face, u16, u32, u8);

/// The fonts, read once, and the letters already drawn
struct Letters {
    faces: HashMap<Face, ttf_parser::Face<'static>>,
    drawn: HashMap<Key, Rc<Glyph>>,
}

thread_local! {
    static LETTERS: RefCell<Letters> = RefCell::new(Letters {
        faces: [Face::Text, Face::Strong].into_iter().filter_map(|f| ttf_parser::Face::parse(data(f), 0).ok().map(|x| (f, x))).collect(),
        drawn: HashMap::new(),
    });
}

/// The letters of a line as they stand from left to right: Hebrew turned round, numbers (12:30, 1.5) and Latin words kept, and
/// brackets mirrored
fn visual(s: &str) -> Vec<char> {
    let c: Vec<char> = s.chars().collect();
    let digit = |i: usize| c.get(i).is_some_and(|x| x.is_ascii_alphanumeric());
    let latin = |i: usize| c.get(i).is_some_and(|x| x.is_ascii_alphabetic());
    let mut runs: Vec<Vec<char>> = vec![];
    let mut i = 0;
    while i < c.len() {
        if digit(i) {
            let from = i;
            while digit(i) || (matches!(c.get(i), Some(':' | '.' | ',' | '/' | '\'' | '-')) && digit(i + 1)) || (c.get(i) == Some(&' ') && latin(i + 1)) {
                i += 1;
            }
            runs.push(c[from..i].to_vec());
        } else {
            runs.push(vec![match c[i] {
                '(' => ')',
                ')' => '(',
                x => x,
            }]);
            i += 1;
        }
    }
    runs.into_iter().rev().flatten().collect()
}

/// A little room between a digit and the slash beside it, in a date like 28/12/2026 (the owner's wish: the digits
/// themselves stay as close as they are)
fn slash_room(a: char, b: char, px: f32) -> f32 {
    if (a == '/' && b.is_ascii_digit()) || (a.is_ascii_digit() && b == '/') {
        // whole pixels, so the digits after it stay as sharp as they were
        (px * 0.07).round().max(1.0)
    } else {
        0.0
    }
}

impl Letters {
    /// The size really drawn: the one asked, moved a little so that a full Hebrew letter is a whole number of pixels
    /// high (its top and its base are then sharp lines, not blurred ones)
    fn fit(&self, f: Face, px: f32) -> f32 {
        let Some(face) = self.faces.get(&f) else { return px };
        let Some(b) = face.glyph_index('ה').and_then(|g| face.glyph_bounding_box(g)) else { return px };
        let h = b.y_max as f32 / face.units_per_em() as f32;
        let want = (h * px).round().max(1.0) / h;
        if (want / px - 1.0).abs() < 0.075 {
            want
        } else {
            px
        }
    }
    fn width(&self, f: Face, px: f32, s: &str) -> f32 {
        let Some(face) = self.faces.get(&f) else { return 0.0 };
        let k = px / face.units_per_em() as f32;
        let all: f32 = s.chars().filter_map(|c| face.glyph_index(c)).map(|g| face.glyph_hor_advance(g).unwrap_or(0) as f32 * k).sum();
        let c: Vec<char> = s.chars().collect();
        all + c.windows(2).map(|w| slash_room(w[0], w[1], px)).sum::<f32>()
    }
    fn glyph(&mut self, f: Face, g: ttf_parser::GlyphId, px: f32, sub: u8) -> Option<Rc<Glyph>> {
        let key = (f, g.0, px.to_bits(), sub);
        if let Some(x) = self.drawn.get(&key) {
            return Some(x.clone());
        }
        let face = self.faces.get(&f)?;
        let b = face.glyph_bounding_box(g)?;
        let k = px / face.units_per_em() as f32;
        let shift = sub as f32 / 4.0;
        let left = (b.x_min as f32 * k + shift).floor() as i32;
        let top = (-(b.y_max as f32) * k).floor() as i32;
        let w = ((b.x_max as f32 * k + shift).ceil() as i32 - left + 2).max(1) as usize;
        let h = ((-(b.y_min as f32) * k).ceil() as i32 - top + 1).max(1) as usize;
        let mut c = Cover { w, h, a: vec![0.0; w * h], start: (0.0, 0.0), last: (0.0, 0.0), k, ox: shift - left as f32, oy: -top as f32 };
        face.outline_glyph(g, &mut c)?;
        let out = Rc::new(Glyph { w, h, left, top, cov: c.done() });
        // a scale changed, another screen: what was drawn for the old one is let go
        if self.drawn.len() > 1500 {
            self.drawn.clear();
        }
        self.drawn.insert(key, out.clone());
        Some(out)
    }
}

/// A box in logical pixels (96 dpi): left, top, right, bottom
pub type Rect = (f32, f32, f32, f32);

/// The picture: 0x00RRGGBB, the rows from the top; everything is told in logical pixels and drawn at `k`
pub struct Canvas {
    pub w: usize,
    pub h: usize,
    pub k: f32,
    pub px: Vec<u32>,
}

impl Canvas {
    pub fn new(w: f32, h: f32, k: f32, bg: u32) -> Canvas {
        let (w, h) = ((w * k).round() as usize, (h * k).round() as usize);
        Canvas { w, h, k, px: vec![bg; w * h] }
    }
    /// A line of one pixel around the whole picture
    pub fn frame(&mut self, rgb: u32) {
        let (w, h) = (self.w, self.h);
        for (i, p) in self.px.iter_mut().enumerate() {
            let (x, y) = (i % w, i / w);
            if x == 0 || y == 0 || x + 1 == w || y + 1 == h {
                *p = rgb;
            }
        }
    }
    fn blend(&mut self, x: i32, y: i32, rgb: u32, a: f32) {
        if x < 0 || y < 0 || x as usize >= self.w || y as usize >= self.h || a <= 0.0 {
            return;
        }
        let i = y as usize * self.w + x as usize;
        let d = self.px[i];
        let mix = |sh: u32| (((rgb >> sh) & 0xff) as f32 * a + ((d >> sh) & 0xff) as f32 * (1.0 - a)).round() as u32;
        self.px[i] = (mix(16) << 16) | (mix(8) << 8) | mix(0);
    }
    /// A plain box, its edges on whole pixels
    pub fn fill(&mut self, r: Rect, rgb: u32) {
        let v = |x: f32| (x * self.k).round().max(0.0) as usize;
        let (x0, y0, x1, y1) = (v(r.0), v(r.1), v(r.2).min(self.w), v(r.3).min(self.h));
        for y in y0..y1 {
            self.px[y * self.w + x0.min(x1)..y * self.w + x1].fill(rgb);
        }
    }
    /// A thin line across, one pixel of the screen at 100% (never blurred)
    pub fn rule(&mut self, x0: f32, x1: f32, y: f32, rgb: u32) {
        let t = self.k.round().max(1.0) / self.k;
        let y = (y * self.k).round() / self.k;
        self.fill((x0, y, x1, y + t), rgb);
    }
    /// A box with round corners, filled, or (`ring`) only its edge, that thick
    pub fn round(&mut self, r: Rect, rad: f32, rgb: u32, ring: Option<f32>) {
        let k = self.k;
        let on = |v: f32| (v * k).round();
        let (x0, y0, x1, y1) = (on(r.0), on(r.1), on(r.2), on(r.3));
        let (cx, cy, hx, hy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0, (x1 - x0) / 2.0, (y1 - y0) / 2.0);
        let rad = (rad * k).min(hx).min(hy);
        let ring = ring.map(|t| (t * k).max(1.0));
        for y in y0 as i32 - 1..=y1 as i32 {
            for x in x0 as i32 - 1..=x1 as i32 {
                let qx = (x as f32 + 0.5 - cx).abs() - (hx - rad);
                let qy = (y as f32 + 0.5 - cy).abs() - (hy - rad);
                let d = (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt() + qx.max(qy).min(0.0) - rad;
                let a = (0.5 - d).clamp(0.0, 1.0) - ring.map_or(0.0, |t| (0.5 - (d + t)).clamp(0.0, 1.0));
                self.blend(x, y, rgb, a);
            }
        }
    }
    /// A thin line through points, with round ends and joints
    pub fn stroke(&mut self, pts: &[(f32, f32)], width: f32, rgb: u32) {
        let k = self.k;
        let p: Vec<(f32, f32)> = pts.iter().map(|q| (q.0 * k, q.1 * k)).collect();
        let half = (width * k / 2.0).max(0.55);
        let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
        for q in &p {
            (x0, y0, x1, y1) = (x0.min(q.0), y0.min(q.1), x1.max(q.0), y1.max(q.1));
        }
        for y in (y0 - half - 1.0).floor() as i32..=(y1 + half + 1.0).ceil() as i32 {
            for x in (x0 - half - 1.0).floor() as i32..=(x1 + half + 1.0).ceil() as i32 {
                let c = (x as f32 + 0.5, y as f32 + 0.5);
                let mut d2 = f32::MAX;
                for s in p.windows(2) {
                    let (dx, dy) = (s[1].0 - s[0].0, s[1].1 - s[0].1);
                    let l = dx * dx + dy * dy;
                    let t = if l > 0.0 { (((c.0 - s[0].0) * dx + (c.1 - s[0].1) * dy) / l).clamp(0.0, 1.0) } else { 0.0 };
                    d2 = d2.min((s[0].0 + t * dx - c.0).powi(2) + (s[0].1 + t * dy - c.1).powi(2));
                }
                self.blend(x, y, rgb, (half + 0.5 - d2.sqrt()).clamp(0.0, 1.0));
            }
        }
    }
    /// How wide a line is, in logical pixels
    pub fn width(&self, f: Face, size: f32, s: &str) -> f32 {
        LETTERS.with(|l| {
            let l = l.borrow();
            l.width(f, l.fit(f, size * self.k), s) / self.k
        })
    }
    /// A line in its box: its letters in the middle from top to bottom, cut with an ellipsis when it is too long
    pub fn text(&mut self, f: Face, size: f32, s: &str, r: Rect, rgb: u32, align: Align) {
        let k = self.k;
        LETTERS.with(|l| {
            let mut l = l.borrow_mut();
            let px = l.fit(f, size * k);
            let room = (r.2 - r.0) * k;
            let mut line = s.to_string();
            if l.width(f, px, &line) > room + 0.5 {
                while !line.is_empty() && l.width(f, px, &format!("{line}...")) > room {
                    line.pop();
                }
                line = format!("{}...", line.trim_end_matches([' ', '·', '–']));
            }
            let wide = l.width(f, px, &line);
            let mut x = match align {
                Align::Right => r.2 * k - wide,
                Align::Left => r.0 * k,
                Align::Mid => (r.0 + r.2) / 2.0 * k - wide / 2.0,
            };
            // the middle of a full letter in the middle of the box, the base on a whole pixel
            let tall = l.faces.get(&f).and_then(|c| Some(c.glyph_bounding_box(c.glyph_index('ה')?)?.y_max as f32 / c.units_per_em() as f32)).unwrap_or(0.6) * px;
            let base = ((r.1 + r.3) / 2.0 * k + tall / 2.0).round() as i32;
            let mut before = ' ';
            for c in visual(&line) {
                x += slash_room(before, c, px);
                before = c;
                let Some(g) = l.faces.get(&f).and_then(|c2| c2.glyph_index(c)) else { continue };
                let adv = l.faces.get(&f).map(|c2| c2.glyph_hor_advance(g).unwrap_or(0) as f32 * px / c2.units_per_em() as f32).unwrap_or(0.0);
                let q = (x * 4.0).round() / 4.0;
                let (ix, sub) = (q.floor(), ((q - q.floor()) * 4.0) as u8);
                if let Some(d) = l.glyph(f, g, px, sub) {
                    for yy in 0..d.h {
                        for xx in 0..d.w {
                            self.blend(ix as i32 + d.left + xx as i32, base + d.top + yy as i32, rgb, d.cov[yy * d.w + xx]);
                        }
                    }
                }
                x += adv;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_stands_from_right_to_left_with_its_numbers() {
        let v = |s: &str| visual(s).into_iter().collect::<String>();
        assert_eq!(v("יום של John Smith"), "John Smith לש םוי");
        assert_eq!(v("אב 12:30"), "12:30 בא");
        assert_eq!(v("(א) 25"), "25 (א)");
        assert_eq!(v("2026 – 2027"), "2027 – 2026");
    }

    #[test]
    fn letters_are_drawn_and_cut_to_their_box() {
        let mut c = Canvas::new(100.0, 30.0, 1.5, 0xffffff);
        c.text(Face::Strong, 18.0, "ט\"ו בטבת", (0.0, 0.0, 100.0, 30.0), 0, Align::Right);
        assert!(c.px.contains(&0), "no full ink");
        // nothing is written out of the box
        let mut c = Canvas::new(200.0, 30.0, 1.0, 0xffffff);
        c.text(Face::Text, 14.0, "סוף זמן קריאת שמע לדעת המגן אברהם", (100.0, 0.0, 200.0, 30.0), 0, Align::Right);
        assert!((0..30).all(|y| (0..98).all(|x| c.px[y * 200 + x] == 0xffffff)));
        // every letter the calendar writes is in the fonts
        for f in [Face::Text, Face::Strong] {
            let face = ttf_parser::Face::parse(data(f), 0).unwrap();
            for ch in ('א'..='ת').chain("'\"0123456789:.,–·()- ".chars()) {
                assert!(face.glyph_index(ch).is_some(), "{f:?} lacks {ch}");
            }
        }
    }
}
