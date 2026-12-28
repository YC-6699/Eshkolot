fn main() {
    // the program's name comes from app.json at the top of the repository
    println!("cargo:rerun-if-changed=../app.json");
    let app: serde_json::Value = serde_json::from_str(&std::fs::read_to_string("../app.json").expect("app.json")).expect("app.json is not valid JSON");
    println!("cargo:rustc-env=OK_APP_NAME={}", app["name"].as_str().expect("app.json: name"));
    println!("cargo:rustc-env=OK_APP_NAME_EN={}", app["nameEn"].as_str().expect("app.json: nameEn"));
    // the scheme of the links to a book (main.rs → register_links, 87-book-links.ts)
    println!("cargo:rustc-env=OK_LINK_SCHEME={}", app["linkScheme"].as_str().unwrap_or("eshkolot").to_ascii_lowercase());
    // the program's lasting id, which names its data folder: the bridge of an AI program finds the folder by it
    // with no window and no framework (main.rs → ai_bridge)
    println!("cargo:rerun-if-changed=tauri.conf.json");
    let conf: serde_json::Value = serde_json::from_str(&std::fs::read_to_string("tauri.conf.json").expect("tauri.conf.json")).expect("tauri.conf.json is not valid JSON");
    println!("cargo:rustc-env=OK_APP_ID={}", conf["identifier"].as_str().expect("tauri.conf.json: identifier"));
    // the installed program's file, which the bridge starts when no program runs (ai_bridge.rs)
    println!("cargo:rustc-env=OK_MAIN_BIN={}", conf["mainBinaryName"].as_str().expect("tauri.conf.json: mainBinaryName"));
    // the extension of the library files the user sees: a double click on one opens the program with it (main.rs)
    println!("cargo:rustc-env=OK_PACK_EXT={}", app["packExt"].as_str().unwrap_or("eshkolot").trim_start_matches('.').to_ascii_lowercase());
    // PDFium, the PDF viewer's engine, goes into the installer from src-tauri/pdfium (scripts/get-pdfium.mjs brings
    // it). Where the program is built for users it must be there; elsewhere the program is built without it and
    // shows PDFs with pdf.js.
    println!("cargo:rerun-if-changed=pdfium");
    println!("cargo:rerun-if-env-changed=OK_PDFIUM_REQUIRED");
    std::fs::create_dir_all("pdfium").expect("src-tauri/pdfium");
    let lib = if cfg!(windows) {
        "pdfium.dll"
    } else if cfg!(target_os = "macos") {
        "libpdfium.dylib"
    } else {
        "libpdfium.so"
    };
    if std::env::var_os("OK_PDFIUM_REQUIRED").is_some() && !std::path::Path::new("pdfium").join(lib).is_file() {
        panic!("src-tauri/pdfium/{lib} is missing: run node scripts/get-pdfium.mjs");
    }
    tauri_build::build()
}
