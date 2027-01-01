// The feedback window ("כתבו לנו") sends to the address named in app.json (`feedbackUrl`, the site's
// server, which alone holds the key of the feedback repository). No key is built into the program.
fn main() {
    println!("cargo:rerun-if-changed=../../app.json");
    let app: serde_json::Value = std::fs::read_to_string("../../app.json").ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    println!("cargo:rustc-env=OK_APP_NAME={}", app["name"].as_str().unwrap_or(""));
    println!("cargo:rustc-env=OK_FEEDBACK_URL={}", app["feedbackUrl"].as_str().unwrap_or(""));
    // the program's name and its files' extension, as the instructions for an AI tell them (mine/easy.rs)
    println!("cargo:rustc-env=OK_APP_NAME={}", app["name"].as_str().unwrap_or(""));
    println!("cargo:rustc-env=OK_PACK_EXT={}", app["packExt"].as_str().unwrap_or("eshkolot").trim_start_matches('.').to_ascii_lowercase());
    // renamed repositories: "old=new;old=new"
    let moves = app["repoMoves"].as_object().map(|m| m.iter().filter_map(|(k, v)| v.as_str().map(|v| format!("{k}={v}"))).collect::<Vec<_>>().join(";")).unwrap_or_default();
    println!("cargo:rustc-env=OK_REPO_MOVES={moves}");
    // the open libraries' list and manifests, and the other addresses they are asked of (packget.rs, `get_json`)
    let list = app["packsIndex"].as_str().unwrap_or("");
    println!("cargo:rustc-env=OK_PACKS_BASE={}", list.rsplit_once('/').map(|(d, _)| format!("{d}/")).unwrap_or_default());
    println!("cargo:rustc-env=OK_PACKS_MIRRORS={}", serde_json::to_string(&app["packsMirrors"]).unwrap_or_default());
    // the Temple models and where each one's newest version is announced (the tool "מודל בית המקדש", mikdash.rs)
    println!("cargo:rustc-env=OK_MIKDASH_MODELS={}", serde_json::to_string(&app["mikdashModels"]).unwrap_or_default());
    // where the newest version of the readings' data is announced (the tool "הכי גרסינן", garsinan.rs)
    println!("cargo:rustc-env=OK_GARSINAN_MANIFEST={}", app["garsinanManifest"].as_str().unwrap_or(""));
}
