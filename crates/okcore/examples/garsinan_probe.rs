// A quick look at the data of the tool "הכי גרסינן": `cargo run --release -p okcore --example garsinan_probe -- <data.sqlite> <corpus> <book> [sub] <label>`
use serde_json::json;
fn main() -> anyhow::Result<()> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    // the commands as the window sends them, through an engine of its own in a folder for this
    let e = okcore::engine::Engine::open(&tempfile_dir())?;
    let call = |cmd: &str, a: serde_json::Value| okcore::api::call(&e, cmd, &a);
    call("garsinan_import", json!({ "path": a[0] }))?;
    let (corpus, book) = (&a[1], &a[2]);
    let (sub, label) = if a.len() > 4 { (a[3].clone(), a[4].clone()) } else { (String::new(), a[3].clone()) };
    let f = call("garsinan_find", json!({ "corpus": corpus, "book": book, "sub": sub, "label": label }))?;
    let t = std::time::Instant::now();
    let u = call("garsinan_unit", json!({ "id": f["id"] }))?;
    eprintln!("{} ms, {} bytes", t.elapsed().as_millis(), u.to_string().len());
    let base = u["base"].as_u64().unwrap() as usize;
    let mut counts = [0usize; 7];
    for s in u["segs"].as_array().unwrap() {
        for row in s["c"].as_array().unwrap() {
            for c in row.as_array().unwrap() {
                counts[c.as_u64().unwrap() as usize] += 1;
            }
        }
    }
    println!("wits {} base {} classes {:?}", u["wits"].as_array().unwrap().len(), u["wits"][base]["n"], counts);
    let s = &u["segs"][0];
    let names: Vec<String> = u["wits"].as_array().unwrap().iter().map(|w| w["n"].as_str().unwrap().to_string()).collect();
    for (j, n) in names.iter().enumerate().take(10) {
        let line: Vec<String> = s["r"]
            .as_array()
            .unwrap()
            .iter()
            .zip(s["c"].as_array().unwrap())
            .take(40)
            .map(|(r, c)| match (r[j].as_str(), c[j].as_u64().unwrap()) {
                (None, _) => "·".into(),
                (Some(""), 0) => "".into(),
                (Some(""), k) => format!("[{k}∅]"),
                (Some(w), 0) => w.into(),
                (Some(w), k) => format!("[{k}{w}]"),
            })
            .filter(|x: &String| !x.is_empty())
            .collect();
        println!("{n}: {}", line.join(" "));
    }
    for e in s["a"].as_array().unwrap().iter().take(12) {
        println!("APP {}", e);
    }
    // a search of the whole corpus, slice by slice, when asked: OK_PROBE_Q=<words>
    if let Ok(q) = std::env::var("OK_PROBE_Q") {
        let t = std::time::Instant::now();
        let (mut from, mut n, mut calls) = (0u64, 0usize, 0);
        loop {
            let r = call("garsinan_search", json!({ "q": q, "corpus": corpus, "from": from }))?;
            calls += 1;
            for h in r["hits"].as_array().unwrap() {
                if n < 5 {
                    println!("HIT {} {} {} b={} {}", h["book"], h["label"], h["s"], h["b"], h["wits"].as_array().unwrap().len());
                }
                n += 1;
            }
            match r["next"].as_u64() {
                Some(k) => from = k,
                None => break,
            }
        }
        println!("search: {n} units, {calls} calls, {} ms", t.elapsed().as_millis());
        let r = call("garsinan_search", json!({ "q": q, "id": f["id"] }))?;
        println!("in this unit: {}", r["pos"].as_array().unwrap().len());
    }
    Ok(())
}
fn tempfile_dir() -> std::path::PathBuf {
    let d = std::env::temp_dir().join("garsinan-probe");
    let _ = std::fs::create_dir_all(&d);
    d
}
