// The bridge between the user's AI program and the library, in a file of its own so that an update of the program
// does not close it (ai_bridge.rs). Tauri puts it into the installer by itself, as a second program of this package.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[path = "../ai_bridge.rs"]
mod ai_bridge;

fn main() {
    ai_bridge::run();
}
