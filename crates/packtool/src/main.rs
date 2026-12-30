//! packtool – builds and inspects book packs (.okpack).
//!
//!   packtool build-otzaria <books folder> <out.okpack> [--metadata metadata.json] [--id ID] [--name NAME]
//!                          [--priority N] [--kind open|extra|private] [--version V] [--prefix WORK_PREFIX]
//!                          [--source TEXT] [--license TEXT] [--update-url URL]
//!   packtool build-otzaria-db <seforim.db> <out.okpack> [same options] [--report report.json]
//!   packtool build-folder <folder> <map.tsv | -> <out.okpack> [--id ID] [--name NAME] [--priority N] [--kind private]
//!                          [--version V] [--source TEXT] [--license TEXT] [--cache DIR] [--report report.json] [--base old.okpack]
//!                          --base: a book whose file is no longer in the folder is taken from that earlier version
//!                          (by its work id), so the files may be deleted once they are in the pack; keep the list.
//!                          a library from the user's own files (okcore::packfolder); a PDF is kept whole inside, shown page by page.
//!                          map.tsv: file<TAB>title<TAB>category a/b<TAB>order<TAB>work id<TAB>authors, and
//!                          @cat<TAB>category a/b<TAB>order for a category's place among its siblings ("-" = the folder's own tree)
//!   packtool diff <old.okpack> <new.okpack> <out.okdelta>
//!   packtool apply <old.okpack> <update.okdelta> <out.okpack>
//!   packtool manifest <pack.okpack> <base url> <out.json> [--delta file.okdelta]...
//!   packtool verify <pack.okpack>      reads every book back and checks it against the source's fingerprint
//!   packtool set <pack.okpack> <key> <value>   e.g. a private pack's update_token
//!   packtool info <pack.okpack>
//!   packtool catalog <pack.okpack>...   the packs joined as the program shows them (JSON)
//!   packtool order <pack.okpack> <order.json>   the library's own order (okcore::okorder), applied in place
//!   packtool bases <pack.okpack> <commentaries.json>   which book comments on which, by the library's own list (okcore::bases), in place; after `order`
//!   packtool text <pack.okpack> <book id>
//!   packtool about <pack.okpack> <about folder>   the library's descriptions of sources, authors and books (okcore::about), in place
//!   packtool mam <pack.okpack> <MAM-simple folder> [--intro <in/mam-ws-intro>]   the Bible's books get MAM's newest text (okcore::mam), in place
//!   packtool subset <pack.okpack> <out.okpack> (--bible | --like PATTERN) [--set key=value]...
//!                          a pack of some of the pack's books (okpack::subset), same work ids, the meta set anew:
//!                          --bible = the 39 books of the Bible (okcore::mam::BOOKS); --like = an SQL LIKE on work ids (several --like: any of them)
//!   packtool garsinan <synopses folder | dump.jsonl> <out.sqlite> [--version V] [--extra <plugin>]   the data of the tool "הכי גרסינן"

use anyhow::{anyhow, bail, Result};
use okcore::okpack::{self, OtzariaSource, PackMeta};
use std::path::PathBuf;

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

/// An SQL LIKE pattern (% and _) as a test of a string.
fn regex_of_like(p: &str) -> impl Fn(&str) -> bool {
    let parts: Vec<String> = p.split('%').map(String::from).collect();
    move |s: &str| {
        let cs: Vec<char> = s.chars().collect();
        fn m(cs: &[char], parts: &[String], first: bool) -> bool {
            let Some((head, rest)) = parts.split_first() else { return cs.is_empty() };
            let h: Vec<char> = head.chars().collect();
            let eq = |at: usize| at + h.len() <= cs.len() && h.iter().enumerate().all(|(i, c)| *c == '_' || *c == cs[at + i]);
            if first {
                return eq(0) && m(&cs[h.len()..], rest, false) && (!rest.is_empty() || cs.len() == h.len());
            }
            if rest.is_empty() {
                return cs.len() >= h.len() && eq(cs.len() - h.len());
            }
            (0..=cs.len()).any(|at| eq(at) && m(&cs[at + h.len()..], rest, false))
        }
        m(&cs, &parts, true)
    }
}

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("build-otzaria") => {
            let books = PathBuf::from(args.get(1).ok_or_else(|| anyhow!("missing the books folder"))?);
            let out = PathBuf::from(args.get(2).ok_or_else(|| anyhow!("missing the output file"))?);
            let meta = PackMeta {
                id: flag(&args, "--id").unwrap_or_else(|| "otzaria".into()),
                name: flag(&args, "--name").unwrap_or_else(|| "אוצריא".into()),
                priority: flag(&args, "--priority").and_then(|p| p.parse().ok()).unwrap_or(10),
                kind: flag(&args, "--kind").unwrap_or_else(|| "open".into()),
                version: flag(&args, "--version").unwrap_or_default(),
                update_url: flag(&args, "--update-url").unwrap_or_default(),
            };
            let src = OtzariaSource {
                books,
                metadata: flag(&args, "--metadata").map(PathBuf::from),
                work_prefix: flag(&args, "--prefix").unwrap_or_else(|| meta.id.clone()),
                source: flag(&args, "--source").unwrap_or_default(),
                license: flag(&args, "--license").unwrap_or_default(),
            };
            let t = std::time::Instant::now();
            let n = okpack::build_from_otzaria(&src, &out, meta)?;
            let size = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
            println!("{n} books, {:.1} MB, {:.1}s", size as f64 / 1e6, t.elapsed().as_secs_f64());
        }
        Some("build-otzaria-db") => {
            let db = PathBuf::from(args.get(1).ok_or_else(|| anyhow!("missing seforim.db"))?);
            let out = PathBuf::from(args.get(2).ok_or_else(|| anyhow!("missing the output file"))?);
            let meta = PackMeta {
                id: flag(&args, "--id").unwrap_or_else(|| "otzaria".into()),
                name: flag(&args, "--name").unwrap_or_else(|| "אוצריא".into()),
                priority: flag(&args, "--priority").and_then(|p| p.parse().ok()).unwrap_or(10),
                kind: flag(&args, "--kind").unwrap_or_else(|| "open".into()),
                version: flag(&args, "--version").unwrap_or_default(),
                update_url: flag(&args, "--update-url").unwrap_or_default(),
            };
            let prefix = flag(&args, "--prefix").unwrap_or_else(|| meta.id.clone());
            let t = std::time::Instant::now();
            // the books that will be locked (`lock`): nothing of them in the pack's dictionary
            let locked = match flag(&args, "--locked") {
                Some(f) => okcore::locks::names(&serde_json::from_str(&std::fs::read_to_string(f)?)?),
                None => Default::default(),
            };
            let (n, skipped) = okpack::build_from_otzaria_db(&db, &out, meta, &prefix, &flag(&args, "--source").unwrap_or_default(), &flag(&args, "--license").unwrap_or_default(), locked)?;
            let size = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
            println!("{n} books, {} left out, {:.1} MB, {:.1}s", skipped.len(), size as f64 / 1e6, t.elapsed().as_secs_f64());
            if let Some(r) = flag(&args, "--report") {
                let v: Vec<serde_json::Value> = skipped.iter().map(|(t, why)| serde_json::json!({ "title": t, "why": why })).collect();
                std::fs::write(r, serde_json::to_string_pretty(&serde_json::json!({ "books": n, "size": size, "seconds": t.elapsed().as_secs(), "left_out": v }))?)?;
            }
        }
        Some("build-folder") => {
            let dir = PathBuf::from(args.get(1).ok_or_else(|| anyhow!("missing the folder"))?);
            let map = args.get(2).ok_or_else(|| anyhow!("missing the list (map.tsv, or - for every file of the folder)"))?;
            let out = PathBuf::from(args.get(3).ok_or_else(|| anyhow!("missing the output file"))?);
            let map_ = if map == "-" { okcore::packfolder::walk(&dir)? } else { okcore::packfolder::read_map(&std::fs::read_to_string(map)?)? };
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let meta = PackMeta {
                id: flag(&args, "--id").unwrap_or_else(|| "private".into()),
                name: flag(&args, "--name").unwrap_or_else(|| "הספרייה הפרטית".into()),
                priority: flag(&args, "--priority").and_then(|p| p.parse().ok()).unwrap_or(50),
                kind: flag(&args, "--kind").unwrap_or_else(|| "private".into()),
                version: flag(&args, "--version").unwrap_or_else(|| now.to_string()),
                update_url: String::new(),
            };
            // the converted texts are kept between builds: a long PDF is read once
            let cache = flag(&args, "--cache").map(PathBuf::from).unwrap_or_else(|| {
                let mut c = out.clone().into_os_string();
                c.push(".cache");
                PathBuf::from(c)
            });
            let t = std::time::Instant::now();
            let n = map_.books.len();
            let base = flag(&args, "--base").map(PathBuf::from);
            if let Some(b) = &base {
                if !b.is_file() {
                    bail!("the earlier pack {} is not there", b.display());
                }
                if b.canonicalize().ok() == out.canonicalize().ok() {
                    bail!("the new pack must be another file than the earlier one");
                }
            }
            let rep = okcore::packfolder::build_with_base(&dir, &map_, &out, meta, &cache, &flag(&args, "--source").unwrap_or_default(), &flag(&args, "--license").unwrap_or_default(), base.as_deref())?;
            for (f, why) in &rep.left_out {
                eprintln!("LEFT OUT: {f}: {why}");
            }
            for (f, why) in &rep.no_text {
                eprintln!("NO TEXT (pages shown, not searchable): {f}: {why}");
            }
            for (f, why) in &rep.pics_out {
                eprintln!("PICTURE LEFT OUT: {f}: {why}");
            }
            let size = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
            if rep.from_base > 0 {
                println!("{} books taken from the earlier pack (their files are no longer in the folder)", rep.from_base);
            }
            println!("{} of {n} books ({} PDF kept whole, {} pictures), {} left out, {} without text, {} pictures left out, {:.1} MB, {:.1}s", rep.books, rep.files, rep.pics, rep.left_out.len(), rep.no_text.len(), rep.pics_out.len(), size as f64 / 1e6, t.elapsed().as_secs_f64());
            if let Some(r) = flag(&args, "--report") {
                let j = |v: &Vec<(String, String)>| v.iter().map(|(f, w)| serde_json::json!({ "file": f, "why": w })).collect::<Vec<_>>();
                std::fs::write(r, serde_json::to_string_pretty(&serde_json::json!({ "books": rep.books, "from_base": rep.from_base, "pdf_files": rep.files, "pictures": rep.pics, "pictures_out": j(&rep.pics_out), "size": size, "left_out": j(&rep.left_out), "no_text": j(&rep.no_text) }))?)?;
            }
        }
        Some("set") => {
            let (p, k, v) = (args.get(1), args.get(2), args.get(3));
            let (Some(p), Some(k), Some(v)) = (p, k, v) else { bail!("usage: set <pack> <key> <value>") };
            okpack::set_key(&PathBuf::from(p), k, v)?;
        }
        Some("catalog") => {
            println!("{}", serde_json::to_string(&okpack::catalog(&args[1..])?)?);
        }
        Some("order") => {
            let (Some(p), Some(r)) = (args.get(1), args.get(2)) else { bail!("usage: order <pack> <order.json>") };
            let rules: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(r)?)?;
            let rep = okcore::okorder::apply(&PathBuf::from(p), &rules)?;
            println!("{}", serde_json::to_string_pretty(&rep)?);
        }
        Some("bases") => {
            let (Some(p), Some(r)) = (args.get(1), args.get(2)) else { bail!("usage: bases <pack> <commentaries.json>") };
            let list: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(r)?)?;
            let rep = okcore::bases::apply(&PathBuf::from(p), &list)?;
            println!("{}", serde_json::to_string_pretty(&rep)?);
        }
        Some("about") => {
            let (Some(p), Some(d)) = (args.get(1), args.get(2)) else { bail!("usage: about <pack> <about folder>") };
            let rep = okcore::about::apply(&PathBuf::from(p), &PathBuf::from(d))?;
            println!("{}", serde_json::to_string_pretty(&rep)?);
        }
        // the last step of a pack's build: the books their sources allowed to Otzaria alone are locked (okcore locks.rs)
        Some("lock") => {
            let db = args.iter().position(|a| a == "--db").and_then(|i| args.get(i + 1));
            let (Some(p), Some(l), Some(db)) = (args.get(1), args.get(2), db) else { bail!("usage: lock <pack> <list.json> --db <seforim.db>") };
            let list: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(l)?)?;
            let rep = okcore::locks::lock(&PathBuf::from(p), &PathBuf::from(db), &list)?;
            println!("{}", serde_json::to_string_pretty(&rep)?);
        }
        Some("fixes") => {
            let (Some(p), Some(d)) = (args.get(1), args.get(2)) else { bail!("usage: fixes <pack> <folder of corrections>") };
            let rep = okcore::fixes::apply_dir(&PathBuf::from(p), &PathBuf::from(d))?;
            println!("{}", serde_json::to_string_pretty(&rep)?);
        }
        Some("subset") => {
            let (Some(p), Some(o)) = (args.get(1), args.get(2)) else { bail!("usage: subset <pack> <out> (--bible | --like PATTERN) [--set key=value]...") };
            // --like may be given several times: a book is kept when any of them fits its work id
            let likes: Vec<String> = args.windows(2).filter(|w| w[0] == "--like").map(|w| w[1].clone()).collect();
            let bible = args.iter().any(|a| a == "--bible");
            if likes.is_empty() && !bible {
                bail!("say which books: --bible or --like PATTERN");
            }
            let mut set = vec![];
            for (i, a) in args.iter().enumerate() {
                if a == "--set" {
                    let kv = args.get(i + 1).ok_or_else(|| anyhow!("--set needs key=value"))?;
                    let (k, v) = kv.split_once('=').ok_or_else(|| anyhow!("--set needs key=value: {kv}"))?;
                    set.push((k.to_string(), v.to_string()));
                }
            }
            let like_re: Vec<_> = likes.iter().map(|l| regex_of_like(l)).collect();
            let keep = |w: &str| {
                if bible {
                    let parts: Vec<&str> = w.split_once(':').map(|x| x.1).unwrap_or("").split('/').collect();
                    if parts.len() == 3 && parts[0] == "תנ״ך" && ["תורה", "נביאים", "כתובים"].contains(&parts[1]) && okcore::mam::BOOKS.iter().any(|b| b.0 == parts[2]) {
                        return true;
                    }
                }
                like_re.iter().any(|r| r(w))
            };
            let n = okpack::subset(&PathBuf::from(p), &PathBuf::from(o), keep, &set)?;
            println!("{{\"books\": {n}}}");
            if n == 0 {
                bail!("no book was kept");
            }
        }
        Some("mam") => {
            let (Some(p), Some(d)) = (args.get(1), args.get(2)) else { bail!("usage: mam <pack> <MAM-simple folder> [--intro <MAM-basics in/mam-ws-intro>]") };
            let mut rep = okcore::mam::apply(&PathBuf::from(p), &PathBuf::from(d))?;
            // MAM's introduction, a book of the library אשכולות (okcore mamintro.rs)
            if let Some(i) = args.iter().position(|a| a == "--intro") {
                let dir = args.get(i + 1).ok_or_else(|| anyhow!("--intro needs a folder"))?;
                let intro = okcore::mamintro::read(&PathBuf::from(dir))?.ok_or_else(|| anyhow!("no MAM introduction in {dir}"))?;
                okpack::insert_book(&PathBuf::from(p), &okcore::mamintro::book(&intro))?;
                okpack::refresh_books_hash(&PathBuf::from(p))?;
                rep["intro"] = intro.report;
            }
            println!("{}", serde_json::to_string_pretty(&rep)?);
            if rep["failed"].as_array().is_some_and(|a| !a.is_empty()) {
                bail!("some books of the Bible did not get MAM's text");
            }
            if rep["extras"]["choices_left"].as_array().is_some_and(|a| !a.is_empty()) {
                bail!("some of the editors' sheva/dagesh choices found no place (mam_sds_choices.json)");
            }
        }
        // the library אשכולות's own books (eshkolot-library/books, okcore ownbooks.rs)
        Some("books") => {
            let (Some(p), Some(d)) = (args.get(1), args.get(2)) else { bail!("usage: books <pack> <folder of books, .json>") };
            println!("{{\"books\": {}}}", okcore::ownbooks::apply(&PathBuf::from(p), &PathBuf::from(d))?);
        }
        Some("fix-make") => {
            let (Some(p), Some(w), Some(f)) = (args.get(1), args.get(2), args.get(3)) else { bail!("usage: fix-make <pack> <work id> <corrected text file> [note]") };
            let fix = okcore::fixes::make_for(p, w, &std::fs::read_to_string(f)?, args.get(4).map(String::as_str).unwrap_or(""))?;
            println!("{}", serde_json::to_string_pretty(&fix)?);
        }
        Some("fix-remove") => {
            let (Some(p), Some(w)) = (args.get(1), args.get(2)) else { bail!("usage: fix-remove <pack> <work id> [note]") };
            println!("{}", serde_json::to_string_pretty(&okcore::fixes::remove_for(p, w, args.get(3).map(String::as_str).unwrap_or(""))?)?);
        }
        Some("text-work") => {
            let (Some(p), Some(w)) = (args.get(1), args.get(2)) else { bail!("usage: text-work <pack> <work id>") };
            let (id, _) = okpack::book_by_work(p, w)?.ok_or_else(|| anyhow!("no book {w} in the pack"))?;
            println!("{}", okpack::book_text(p, id)?);
        }
        Some("verify") => {
            let p = args.get(1).ok_or_else(|| anyhow!("usage: verify <pack>"))?;
            let t = std::time::Instant::now();
            let (n, bad) = okpack::verify(p)?;
            for (title, why) in &bad {
                eprintln!("DIFFERS: {title}: {why}");
            }
            println!("{n} books checked, {} differ, {:.1}s", bad.len(), t.elapsed().as_secs_f64());
            if !bad.is_empty() {
                bail!("{} books differ from their source", bad.len());
            }
        }
        Some("diff") => {
            let a = |i: usize| args.get(i).map(PathBuf::from).ok_or_else(|| anyhow!("usage: diff <old> <new> <out>"));
            let (changed, kept) = okpack::diff(&a(1)?, &a(2)?, &a(3)?)?;
            let (pics, files, any) = okpack::delta_carries(&a(3)?)?;
            println!("{changed} books in the update, {kept} unchanged; {pics} new pictures, {files} books with a new file of their own");
            if !any {
                println!("NOTHING CHANGED: the two versions hold the same");
            }
        }
        Some("apply") => {
            let a = |i: usize| args.get(i).map(PathBuf::from).ok_or_else(|| anyhow!("usage: apply <old> <update> <out>"));
            okpack::apply_delta(&a(1)?, &a(2)?, &a(3)?)?;
            println!("{}", serde_json::to_value(okpack::version_info(&a(3)?)?)?);
        }
        Some("manifest") => {
            let pack = PathBuf::from(args.get(1).ok_or_else(|| anyhow!("missing the pack"))?);
            let base = args.get(2).ok_or_else(|| anyhow!("missing the base url"))?.trim_end_matches('/').to_string();
            let out = PathBuf::from(args.get(3).ok_or_else(|| anyhow!("missing the output file"))?);
            let file = |p: &PathBuf| -> Result<serde_json::Value> {
                let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                Ok(serde_json::json!({ "name": name, "url": format!("{base}/{name}"), "size": std::fs::metadata(p)?.len(), "sha256": okpack::sha256_file(p)? }))
            };
            let v = serde_json::to_value(okpack::version_info(&pack)?)?;
            let mut deltas = vec![];
            for (i, a) in args.iter().enumerate() {
                if a == "--delta" {
                    let d = PathBuf::from(args.get(i + 1).ok_or_else(|| anyhow!("--delta without a file"))?);
                    let dv = serde_json::to_value(okpack::version_info(&d)?)?;
                    if dv["version"] != v["version"] {
                        bail!("{} updates to version {}, not to {}", d.display(), dv["version"], v["version"]);
                    }
                    let mut e = file(&d)?;
                    e["from"] = dv["delta_from"].clone();
                    deltas.push(e);
                }
            }
            let m = serde_json::json!({
                "format": okpack::FORMAT, "id": v["id"], "name": v["name"], "kind": v["kind"], "version": v["version"],
                "books_hash": v["books_hash"], "file": file(&pack)?, "deltas": deltas,
            });
            std::fs::write(&out, serde_json::to_string_pretty(&m)?)?;
            println!("{}", out.display());
        }
        Some("info") => {
            let p = args.get(1).ok_or_else(|| anyhow!("missing the pack"))?;
            let v = okpack::open(p)?;
            let mut meta = v["meta"].clone();
            if let Some(m) = meta.as_object_mut() {
                if m.contains_key("update_token") {
                    m.insert("update_token".into(), serde_json::json!("(set)"));
                }
                // long values (the alias rules) only by their size, so the counts below stay in view
                for (_, v) in m.iter_mut() {
                    if v.as_str().map(|s| s.len() > 200).unwrap_or(false) {
                        *v = serde_json::json!(format!("({} characters)", v.as_str().unwrap().chars().count()));
                    }
                }
            }
            let pairs = okpack::link_pairs(p)?;
            let links: i64 = pairs.as_array().map(|a| a.iter().map(|x| x[3].as_i64().unwrap_or(0)).sum()).unwrap_or(0);
            let mut kinds: std::collections::BTreeMap<String, i64> = Default::default();
            for x in pairs.as_array().into_iter().flatten() {
                *kinds.entry(x[2].as_str().unwrap_or("").to_string()).or_default() += x[3].as_i64().unwrap_or(0);
            }
            println!(
                "{}",
                serde_json::to_string_pretty(&serde_json::json!({
                    "meta": meta, "categories": v["cats"].as_array().map(|a| a.len()), "books": v["books"].as_array().map(|a| a.len()),
                    "link_pairs": pairs.as_array().map(|a| a.len()), "links": links, "links_by_kind": kinds,
                    "relations": okpack::relations(p)?.as_array().map(|a| a.len()),
                }))?
            );
        }
        Some("index") => {
            // the pack's ready search index, made by the program's own indexing code
            let p = args.get(1).ok_or_else(|| anyhow!("missing the pack"))?;
            let out = args.get(2).ok_or_else(|| anyhow!("missing the output folder"))?;
            let mut r = okcore::corpus::build_pack_index(std::path::Path::new(p), std::path::Path::new(out))?;
            r["corpus_version"] = serde_json::json!(okcore::corpus::VERSION);
            // --okindex <file>: also the file the program downloads (tar + zstd of the folder)
            if let Some(i) = args.iter().position(|a| a == "--okindex") {
                let f = args.get(i + 1).ok_or_else(|| anyhow!("missing the .okindex file"))?;
                okcore::corpus::pack_index_archive(std::path::Path::new(out), std::path::Path::new(f))?;
                let size = std::fs::metadata(f)?.len();
                r["okindex"] = serde_json::json!({ "size": size, "sha256": okcore::okpack::sha256_file(std::path::Path::new(f))? });
            }
            println!("{}", serde_json::to_string(&r)?);
        }
        Some("garsinan") => {
            // the data of the tool "הכי גרסינן" (okcore::garsinan): the Friedberg synopses → one SQLite file
            let input = args.get(1).ok_or_else(|| anyhow!("missing the synopses (folder or .jsonl)"))?;
            let out = args.get(2).ok_or_else(|| anyhow!("missing the output file"))?;
            let t = std::time::Instant::now();
            // --extra <Otzaria's synopsis plugin, folder or .otzplugin>: its Tannaitic corpora too (NOT published
            // until there is permission to: the default build leaves them out)
            let extra = flag(&args, "--extra");
            let mut r = okcore::garsinan::build_with(std::path::Path::new(input), extra.as_deref().map(std::path::Path::new), std::path::Path::new(out), &flag(&args, "--version").unwrap_or_else(|| "1".into()))?;
            r["seconds"] = serde_json::json!(t.elapsed().as_secs());
            r["sha256"] = serde_json::json!(okcore::okpack::sha256_file(std::path::Path::new(out))?);
            println!("{}", serde_json::to_string(&r)?);
        }
        Some("text") => {
            let p = args.get(1).ok_or_else(|| anyhow!("missing the pack"))?;
            let id: i64 = args.get(2).and_then(|s| s.parse().ok()).ok_or_else(|| anyhow!("missing the book id"))?;
            println!("{}", okpack::book_text(p, id)?);
        }
        _ => bail!("usage: packtool build-otzaria <books> <out.okpack> [options] | build-folder <folder> <map.tsv|-> <out.okpack> [options] | diff <old> <new> <out> | apply <old> <update> <out> | manifest <pack> <base url> <out.json> [--delta f] | set <pack> <key> <value> | fixes <pack> <dir> | fix-make <pack> <work> <corrected.txt> [note] | fix-remove <pack> <work> [note] | text-work <pack> <work> | verify <pack> | info <pack> | index <pack> <out dir> | text <pack> <id>"),
    }
    Ok(())
}
