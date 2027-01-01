//! What the engine keeps only to answer faster is given back when nothing used it for a while: the parsed
//! books (`bookmap`), the last search's results (`corpus`), the packs' spare connections with their page caches
//! (`okpack`). The owner's report (Dec 2026): the program left open and untouched for hours still held what the
//! last reading and searching had needed. The first request after such a rest reads again what it needs.
//!
//! One thread does it, and it never wakes for nothing: it sleeps until something is used, then until that was
//! [`AFTER`] ago, gives back, and sleeps again until the next use.

use parking_lot::{Condvar, Mutex};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed, Ordering::SeqCst};
use std::sync::{Once, OnceLock};
use std::time::{Duration, Instant};

/// how long after the last use
pub const AFTER: Duration = Duration::from_secs(10 * 60);

static AFTER_MS: AtomicU64 = AtomicU64::new(AFTER.as_millis() as u64);
/// when something kept was used last (ms since the first use)
static USED_AT: AtomicU64 = AtomicU64::new(0);
/// something was used since the last rest: the thread is waiting for it to grow old
static ARMED: AtomicBool = AtomicBool::new(false);
static STATE: Mutex<bool> = Mutex::new(false);
static WAKE: Condvar = Condvar::new();
static THREAD: Once = Once::new();
/// how many times the engine rested (the tests)
static RESTS: AtomicU64 = AtomicU64::new(0);

fn now_ms() -> u64 {
    static T0: OnceLock<Instant> = OnceLock::new();
    T0.get_or_init(Instant::now).elapsed().as_millis() as u64
}

/// Called wherever something kept for speed is made or used. Cheap: a clock reading and two atomics.
pub fn used() {
    // the time is written before the flag is read, and the thread lowers the flag before it reads the time:
    // a use at the very moment of a rest is seen by one of the two
    USED_AT.store(now_ms(), SeqCst);
    if ARMED.load(SeqCst) {
        return;
    }
    THREAD.call_once(|| {
        let _ = std::thread::Builder::new().name("rest".into()).spawn(wait_and_rest);
    });
    let mut armed = STATE.lock();
    *armed = true;
    ARMED.store(true, SeqCst);
    WAKE.notify_all();
}

fn wait_and_rest() {
    crate::platform::background_thread();
    loop {
        {
            let mut armed = STATE.lock();
            while !*armed {
                WAKE.wait(&mut armed);
            }
            loop {
                let idle = || now_ms().saturating_sub(USED_AT.load(SeqCst));
                let after = AFTER_MS.load(Relaxed);
                let i = idle();
                if i < after {
                    WAKE.wait_for(&mut armed, Duration::from_millis(after - i));
                    continue;
                }
                // a use from here on arms the next rest; one that came just before it puts this rest off
                ARMED.store(false, SeqCst);
                if idle() >= after {
                    *armed = false;
                    break;
                }
                ARMED.store(true, SeqCst);
            }
        }
        rest();
    }
}

/// Gives back everything that is kept only for speed.
pub fn rest() {
    crate::bookmap::rest();
    crate::corpus::rest();
    crate::okpack::rest();
    crate::ai::rest();
    crate::limits::rest();
    RESTS.fetch_add(1, Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_kept_for_speed_is_given_back_after_a_while_without_use() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("ספר.txt");
        std::fs::write(&p, "<h1>ספר</h1>\n<h2>פרק א</h2>\nשורה ראשונה\nשורה שנייה\n").unwrap();
        let a = serde_json::json!({ "c": { "path": p.to_string_lossy(), "title": "ספר" }, "idx": [2, 3] });
        // the wait is short here, and the thread hears of it at the next use
        AFTER_MS.store(300, Relaxed);
        let before = RESTS.load(Relaxed);
        crate::contract::run(crate::bookmap::book_lines, dir.path(), &a).unwrap();
        assert!(crate::bookmap::keeps(&p.to_string_lossy()), "a book that was read is kept");
        {
            let _armed = STATE.lock();
            WAKE.notify_all();
        }
        // left alone, it goes; and the next request reads it again
        let t0 = Instant::now();
        while RESTS.load(Relaxed) == before && t0.elapsed() < Duration::from_secs(20) {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(RESTS.load(Relaxed) > before, "the engine rested");
        // (another test may read a book meanwhile, so only this one is looked for)
        assert!(!crate::bookmap::keeps(&p.to_string_lossy()));
        let again = crate::contract::run(crate::bookmap::book_lines, dir.path(), &a).unwrap();
        assert!(again.to_string().contains("שורה שנייה"));
        AFTER_MS.store(AFTER.as_millis() as u64, Relaxed);
    }
}
