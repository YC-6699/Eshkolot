//! `--mcp`: the bridge the user's AI program starts (okcore's ai/mod.rs): no window and no engine, only the
//! protocol on the standard streams; each tool is asked of the running program.
//!
//! It has a file of its own beside the program's, `ai-bridge.exe` (src/bin/ai-bridge.rs): an update closes every
//! process of the file it replaces, and Claude, which never starts a server again by itself, then told the user
//! that the server was disconnected. The installer moves the bridge's file aside instead (apply-name.mjs), so a
//! running one goes on, and asks the new version from then on. The program itself still answers `--mcp`, for the
//! lists that name it.

pub const ARG_AI_HOST: &str = "--ai-host";

/// The program's name and its links' scheme, for the texts the AI reads.
pub fn names() {
    let _ = okcore::ai::APP.set(env!("OK_APP_NAME").to_string());
    let _ = okcore::ai::LINKS.set(env!("OK_LINK_SCHEME").to_string());
}

/// Speaks the protocol with the AI program that started this process, and asks the running program for each
/// tool; when none runs, it starts one with no window.
pub fn run() {
    names();
    let Some(dir) = okcore::ai::data_dir_of(env!("OK_APP_ID")) else { return };
    let start = || {
        let Ok(me) = std::env::current_exe() else { return false };
        // the program's own file, beside this one; a build that was not installed has another name for it
        let program = me.with_file_name(format!("{}{}", env!("OK_MAIN_BIN"), std::env::consts::EXE_SUFFIX));
        let program = if program.is_file() {
            program
        } else if me.file_stem().is_some_and(|n| n.to_string_lossy().starts_with("ai-bridge")) {
            // the bridge alone is left: the program was uninstalled
            return false;
        } else {
            me
        };
        let _ = std::process::Command::new(program).arg(ARG_AI_HOST).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn();
        true
    };
    let _ = okcore::ai::bridge(&dir, std::io::stdin().lock(), std::io::stdout().lock(), &start);
}
