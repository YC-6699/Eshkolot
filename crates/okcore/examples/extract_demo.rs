fn main() {
    for a in std::env::args().skip(1) {
        let t = std::time::Instant::now();
        let e = okcore::extract::extract(std::path::Path::new(&a));
        let words = okcore::hebrew::tokenize(&e.text).len();
        println!("=== {} | {:?} | pages {} | {} chars | {} words | {:?}", std::path::Path::new(&a).file_name().unwrap().to_string_lossy(), e.status, e.pages, e.text.len(), words, t.elapsed());
        let s: String = e.text.chars().filter(|c| *c != '\u{0C}').take(420).collect();
        println!("{}\n", s);
    }
}
