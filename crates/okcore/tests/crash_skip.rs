//! The program is closed while it reads a file (as when a file uses up all the memory):
//! the next start must skip that file, read all the others, and say what happened.

use okcore::engine::{Root, Settings};
use okcore::Engine;
use std::time::{Duration, Instant};

fn wait_idle(e: &Engine) {
    let t = Instant::now();
    std::thread::sleep(Duration::from_millis(300));
    while e.progress().running && t.elapsed() < Duration::from_secs(30) {
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[test]
fn a_file_that_closed_the_program_is_skipped() {
    let t = tempfile::tempdir().unwrap();
    let lib = t.path().join("lib");
    std::fs::create_dir(&lib).unwrap();
    for i in 0..5 {
        std::fs::write(lib.join(format!("ספר {i}.txt")), format!("בראשית ברא אלהים {i}")).unwrap();
    }
    let bad = lib.join("רע.txt");
    std::fs::write(&bad, "קובץ שגרם לקריסה").unwrap();
    let bad_s = bad.to_string_lossy().to_string();
    let data = t.path().join("data");

    // first run: the program "dies" while reading the bad file
    {
        let e = Engine::open(&data).unwrap();
        e.save_settings(Settings { roots: vec![Root { path: lib.to_string_lossy().into(), name: "lib".into() }], ..serde_json::from_str("{}").unwrap() }).unwrap();
        wait_idle(&e);
        e.shutdown();
    }
    std::fs::write(data.join("running.marker"), "1").unwrap();
    std::fs::write(data.join("activity-index.txt"), &bad_s).unwrap();
    // forget that the bad file was read, so the scan would want it again
    {
        let c = rusqlite::Connection::open(data.join("state.db")).unwrap();
        c.execute("DELETE FROM files WHERE path = ?1", [&bad_s]).unwrap();
    }

    // second run. (In the program the first run's process is gone; here its indexing thread may still be ending,
    // and it holds the index's lock until it has: the open waits for it.)
    let t0 = Instant::now();
    let e = loop {
        match Engine::open(&data) {
            Ok(e) => break e,
            Err(err) if format!("{err:#}").contains("LockBusy") && t0.elapsed() < Duration::from_secs(20) => std::thread::sleep(Duration::from_millis(50)),
            Err(err) => panic!("{err:#}"),
        }
    };
    let rep = e.guard.take_report();
    assert_eq!(rep["items"][0]["item"], bad_s.as_str(), "{rep}");
    let info = e.file_info(&bad_s).unwrap();
    assert_eq!(info["status"], okcore::engine::CRASH_STATUS);
    e.start_scan();
    wait_idle(&e);
    // still skipped (unchanged), the others are searchable
    assert_eq!(e.file_info(&bad_s).unwrap()["status"], okcore::engine::CRASH_STATUS);
    assert_eq!(e.file_info(&lib.join("ספר 3.txt").to_string_lossy()).unwrap()["status"], "ok");
    // the report is given once
    assert!(e.guard.take_report().is_null());
    e.shutdown();
    assert!(!data.join("running.marker").exists());
}

#[test]
fn several_files_together_are_read_again_one_by_one() {
    let t = tempfile::tempdir().unwrap();
    let lib = t.path().join("lib");
    std::fs::create_dir(&lib).unwrap();
    let a = lib.join("א.txt");
    let b = lib.join("ב.txt");
    std::fs::write(&a, "טקסט א").unwrap();
    std::fs::write(&b, "טקסט ב").unwrap();
    let data = t.path().join("data");
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(data.join("running.marker"), "1").unwrap();
    std::fs::write(data.join("activity-index.txt"), format!("{}\n{}", a.display(), b.display())).unwrap();
    let e = Engine::open(&data).unwrap();
    e.save_settings(Settings { roots: vec![Root { path: lib.to_string_lossy().into(), name: "lib".into() }], ..serde_json::from_str("{}").unwrap() }).unwrap();
    wait_idle(&e);
    // neither is blamed: both are read (alone) and indexed normally
    assert_eq!(e.file_info(&a.to_string_lossy()).unwrap()["status"], "ok");
    assert_eq!(e.file_info(&b.to_string_lossy()).unwrap()["status"], "ok");
    e.shutdown();
}

#[test]
fn a_file_the_window_was_reading_is_blocked() {
    let t = tempfile::tempdir().unwrap();
    let data = t.path().join("data");
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(data.join("running.marker"), "1 0").unwrap();
    std::fs::write(data.join("activity-ipc.txt"), "call otz_summary\tC:\\Otzaria\nread\tC:\\big.json").unwrap();
    let e = Engine::open(&data).unwrap();
    let bad = okcore::api::call(&e, "bad_files", &serde_json::json!({})).unwrap();
    assert_eq!(bad, serde_json::json!(["C:\\big.json"]));
    let rep = okcore::api::call(&e, "last_crash", &serde_json::json!({})).unwrap();
    assert_eq!(rep["items"].as_array().unwrap().len(), 2);
    // a heavy request is noted while it runs, and removed after
    let _ = okcore::api::call(&e, "text", &serde_json::json!({ "path": t.path().join("none.pdf").to_string_lossy() }));
    assert_eq!(std::fs::read_to_string(data.join("activity-ipc.txt")).unwrap(), "");
    // one read never takes more than MAX_READ
    let big = t.path().join("big.bin");
    let f = std::fs::File::create(&big).unwrap();
    f.set_len(okcore::fsx::MAX_READ + 10).unwrap();
    assert!(okcore::fsx::read_range(&big.to_string_lossy(), 0, None).is_err());
    assert_eq!(okcore::fsx::read_range(&big.to_string_lossy(), 0, Some(100)).unwrap().len(), 100);
    e.shutdown();
}
