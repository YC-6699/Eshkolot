//! The picture of today's Hebrew date for the taskbar (the notification area): the day of the month in Hebrew
//! letters, white on a tile of the brand's blue-green, a little lighter than the brand itself so it stands out on a
//! dark taskbar too (the owner's wish: no gold line, as clear as possible). The shade was chosen by measure: white on it
//! keeps a contrast of 5.6 (above 4.5), and it differs from a dark taskbar by 3.0 and from a light one by 5.1. The letters are the program's own font,
//! Noto Sans Hebrew Bold (as the whole program; the owner's wish), kept here as a small subset of the Hebrew letters
//! and the geresh marks (`NotoSansHebrew-Bold-sub.ttf`, made from `ui/public/fonts/noto-sans-hebrew-hebrew-700-normal.woff2`;
//! SIL OFL, `LICENSE-Noto-OFL.txt`), drawn here from its outlines; a bold Hebrew font of the computer only if a
//! letter is missing from it.
use std::sync::OnceLock;

const TILE: [u8; 3] = [0x13, 0x70, 0x8c];

const NOTO: &[u8] = include_bytes!("NotoSansHebrew-Bold-sub.ttf");

/// The program's font, when it has every letter of the text
fn noto_for(text: &str) -> Option<(&'static [u8], u32)> {
    let f = ttf_parser::Face::parse(NOTO, 0).ok()?;
    text.chars().filter(|c| !c.is_whitespace()).all(|c| f.glyph_index(c).is_some()).then_some((NOTO, 0))
}

fn font() -> Option<&'static (Vec<u8>, u32)> {
    static F: OnceLock<Option<(Vec<u8>, u32)>> = OnceLock::new();
    F.get_or_init(|| {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        let has_hebrew = |id: fontdb::ID| db.with_face_data(id, |d, i| ttf_parser::Face::parse(d, i).ok().and_then(|f| f.glyph_index('א')).is_some()).unwrap_or(false);
        for fam in ["Segoe UI", "Arial", "Tahoma", "David", "Noto Sans Hebrew", "DejaVu Sans", "Liberation Sans"] {
            let q = fontdb::Query { families: &[fontdb::Family::Name(fam)], weight: fontdb::Weight::BOLD, ..Default::default() };
            if let Some(id) = db.query(&q) {
                if has_hebrew(id) {
                    return db.with_face_data(id, |d, i| (d.to_vec(), i));
                }
            }
        }
        let any = db.faces().map(|f| f.id).find(|id| has_hebrew(*id))?;
        db.with_face_data(any, |d, i| (d.to_vec(), i))
    })
    .as_ref()
}

struct Path {
    segs: Vec<((f32, f32), (f32, f32))>,
    start: (f32, f32),
    last: (f32, f32),
}
impl ttf_parser::OutlineBuilder for Path {
    fn move_to(&mut self, x: f32, y: f32) {
        self.start = (x, y);
        self.last = (x, y);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.segs.push((self.last, (x, y)));
        self.last = (x, y);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let p0 = self.last;
        for i in 1..=8 {
            let t = i as f32 / 8.0;
            let u = 1.0 - t;
            let p = (u * u * p0.0 + 2.0 * u * t * x1 + t * t * x, u * u * p0.1 + 2.0 * u * t * y1 + t * t * y);
            self.segs.push((self.last, p));
            self.last = p;
        }
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let p0 = self.last;
        for i in 1..=10 {
            let t = i as f32 / 10.0;
            let u = 1.0 - t;
            let p = (u * u * u * p0.0 + 3.0 * u * u * t * x1 + 3.0 * u * t * t * x2 + t * t * t * x, u * u * u * p0.1 + 3.0 * u * u * t * y1 + 3.0 * u * t * t * y2 + t * t * t * y);
            self.segs.push((self.last, p));
            self.last = p;
        }
    }
    fn close(&mut self) {
        if self.last != self.start {
            self.segs.push((self.last, self.start));
        }
        self.last = self.start;
    }
}

/// The text's outline, right to left (the letters are laid from the right), in font units, with its box
fn outline(text: &str) -> Option<(Vec<((f32, f32), (f32, f32))>, (f32, f32, f32, f32))> {
    let (data, idx): (&[u8], u32) = match noto_for(text) {
        Some(f) => f,
        None => font().map(|(d, i)| (d.as_slice(), *i))?,
    };
    let face = ttf_parser::Face::parse(data, idx).ok()?;
    let mut p = Path { segs: vec![], start: (0.0, 0.0), last: (0.0, 0.0) };
    let mut x = 0.0f32;
    // Hebrew is drawn from the right: the first letter at the right end
    let chars: Vec<char> = text.chars().collect();
    for c in chars.iter().rev() {
        let g = face.glyph_index(*c)?;
        let before = p.segs.len();
        face.outline_glyph(g, &mut p);
        for s in &mut p.segs[before..] {
            s.0 .0 += x;
            s.1 .0 += x;
        }
        x += face.glyph_hor_advance(g).unwrap_or(0) as f32;
    }
    if p.segs.is_empty() {
        return None;
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for (a, b) in &p.segs {
        for q in [a, b] {
            x0 = x0.min(q.0);
            y0 = y0.min(q.1);
            x1 = x1.max(q.0);
            y1 = y1.max(q.1);
        }
    }
    Some((p.segs, (x0, y0, x1, y1)))
}

/// Coverage (0–1) of the outline in a w×h grid, by the non-zero rule, with 4×4 samples a pixel
fn raster(segs: &[((f32, f32), (f32, f32))], w: usize, h: usize) -> Vec<f32> {
    const SS: usize = 4;
    let mut cov = vec![0f32; w * h];
    for sy in 0..h * SS {
        let y = (sy as f32 + 0.5) / SS as f32;
        let mut xs: Vec<(f32, i32)> = Vec::new();
        for &((ax, ay), (bx, by)) in segs {
            if (ay <= y && by > y) || (by <= y && ay > y) {
                let t = (y - ay) / (by - ay);
                xs.push((ax + t * (bx - ax), if by > ay { 1 } else { -1 }));
            }
        }
        xs.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        let mut wind = 0;
        for i in 0..xs.len() {
            wind += xs[i].1;
            if wind != 0 && i + 1 < xs.len() {
                let (a, b) = (xs[i].0, xs[i + 1].0);
                for sx in 0..w * SS {
                    let x = (sx as f32 + 0.5) / SS as f32;
                    if x >= a && x < b {
                        cov[(sy / SS) * w + sx / SS] += 1.0 / (SS * SS) as f32;
                    }
                }
            }
        }
    }
    cov
}

/// The scale (per pixel of the tile's side) at which every day's letters fit 86% of its width and 70% of its height.
fn fit_scale() -> f32 {
    static K: OnceLock<f32> = OnceLock::new();
    *K.get_or_init(|| {
        (1..=30).filter_map(|d| outline(&super::day_label(d).chars().filter(|c| ('א'..='ת').contains(c)).collect::<String>())).map(|(_, (x0, y0, x1, y1))| (0.86 / (x1 - x0)).min(0.70 / (y1 - y0))).fold(f32::INFINITY, f32::min)
    })
}

/// RGBA pixels of the icon, size×size, for the day text (כ״ד → "כד"); None when the computer has no Hebrew font
pub fn day_icon(text: &str, size: usize) -> Option<Vec<u8>> {
    day_icon_on(text, size, TILE)
}

/// The same on a tile of another colour (to compare shades).
pub fn day_icon_on(text: &str, size: usize, tile: [u8; 3]) -> Option<Vec<u8>> {
    let letters: String = text.chars().filter(|c| ('א'..='ת').contains(c)).collect();
    let (segs, (x0, y0, x1, y1)) = outline(&letters)?;
    let s = size as f32;
    let mut px = vec![0u8; size * size * 4];
    // the tile: a square with rounded corners
    let r = s * 0.16;
    for yy in 0..size {
        for xx in 0..size {
            let (fx, fy) = (xx as f32 + 0.5, yy as f32 + 0.5);
            let cx = fx.clamp(r, s - r);
            let cy = fy.clamp(r, s - r);
            let d = ((fx - cx).powi(2) + (fy - cy).powi(2)).sqrt();
            let a = (r + 0.5 - d).clamp(0.0, 1.0);
            let i = (yy * size + xx) * 4;
            px[i..i + 3].copy_from_slice(&tile);
            px[i + 3] = (a * 255.0) as u8;
        }
    }
    // the letters, as large as the tile allows
    let (tw, th) = (x1 - x0, y1 - y0);
    // one size of letter for every day of the month: the scale that fits the widest and the tallest of the 30 days,
    // never the day's own letters, so a small letter (י) or a single one stays its true size on the same tile
    let k = s * fit_scale().min(0.86 / tw).min(0.70 / th);
    let ox = (s - tw * k) / 2.0;
    let oy = (s - th * k) / 2.0;
    let placed: Vec<_> = segs.iter().map(|&((ax, ay), (bx, by))| ((ox + (ax - x0) * k, oy + (y1 - ay) * k), (ox + (bx - x0) * k, oy + (y1 - by) * k))).collect();
    let cov = raster(&placed, size, size);
    for (i, c) in cov.iter().enumerate() {
        let c = c.clamp(0.0, 1.0);
        if c > 0.0 {
            for ch in 0..3 {
                let p = &mut px[i * 4 + ch];
                *p = (*p as f32 * (1.0 - c) + 255.0 * c) as u8;
            }
        }
    }
    Some(px)
}
