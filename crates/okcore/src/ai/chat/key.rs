//! The user's key of the AI service. It stays on this computer: in a file of its own (never in the settings, so
//! never in a backup or in an export), on Windows encrypted by the system for this user alone, sent only to the
//! service itself, and never given to the window.

use anyhow::{bail, Result};
use std::path::{Path, PathBuf};

fn file(data_dir: &Path) -> PathBuf {
    super::super::dir(data_dir).join("chat.key")
}
pub fn has(data_dir: &Path) -> bool {
    file(data_dir).exists()
}
pub fn get(data_dir: &Path) -> Option<String> {
    let b = seal::open(&std::fs::read(file(data_dir)).ok()?)?;
    String::from_utf8(b).ok().filter(|k| !k.is_empty())
}
/// A key as it is pasted → the key itself, when it can be one.
pub fn clean(key: &str) -> Result<String> {
    let k: String = key.chars().filter(|c| !c.is_whitespace() && !matches!(c, '\u{200e}' | '\u{200f}' | '\u{feff}' | '"')).collect();
    if k.len() < 10 || !k.chars().all(|c| c.is_ascii_graphic()) {
        bail!("זה אינו מפתח. מעתיקים את המפתח כולו מ־Google AI Studio ומדביקים אותו כאן.");
    }
    Ok(k)
}
/// `None` = taken out.
pub fn set(data_dir: &Path, key: Option<&str>) -> Result<()> {
    let f = file(data_dir);
    let Some(k) = key else {
        if f.exists() {
            std::fs::remove_file(f)?;
        }
        return Ok(());
    };
    std::fs::create_dir_all(super::super::dir(data_dir))?;
    let part = f.with_extension("key.part");
    std::fs::write(&part, seal::close(k.as_bytes())?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&part, std::fs::Permissions::from_mode(0o600))?;
    }
    std::fs::rename(part, f)?;
    Ok(())
}

/// Windows' own encryption for the user who is signed in (DPAPI).
#[cfg(windows)]
mod seal {
    use anyhow::Result;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};

    fn blob(b: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB { cbData: b.len() as u32, pbData: b.as_ptr() as *mut u8 }
    }
    /// SAFETY: `out` was filled by the system, which allocated its bytes for us to free.
    unsafe fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(out.pbData as *mut _)));
        v
    }
    pub fn close(b: &[u8]) -> Result<Vec<u8>> {
        let (from, mut out) = (blob(b), CRYPT_INTEGER_BLOB::default());
        // SAFETY: both blobs live through the call, and the input is only read
        unsafe {
            CryptProtectData(&from, PCWSTR::null(), None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)?;
            Ok(take(out))
        }
    }
    pub fn open(b: &[u8]) -> Option<Vec<u8>> {
        let (from, mut out) = (blob(b), CRYPT_INTEGER_BLOB::default());
        // SAFETY: as above
        unsafe {
            CryptUnprotectData(&from, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out).ok()?;
            Some(take(out))
        }
    }
}
/// Elsewhere (the development server) the file is the user's own alone.
#[cfg(not(windows))]
mod seal {
    pub fn close(b: &[u8]) -> anyhow::Result<Vec<u8>> {
        Ok(b.to_vec())
    }
    pub fn open(b: &[u8]) -> Option<Vec<u8>> {
        Some(b.to_vec())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_kept_read_back_and_taken_out() {
        let d = tempfile::tempdir().unwrap();
        assert!(!has(d.path()) && get(d.path()).is_none());
        let k = clean(" \u{200f}AQ.Abcdefgh-1234_x\r\n").unwrap();
        assert_eq!(k, "AQ.Abcdefgh-1234_x");
        set(d.path(), Some(&k)).unwrap();
        assert_eq!(get(d.path()).as_deref(), Some("AQ.Abcdefgh-1234_x"));
        // on Windows the file does not hold it as it is
        #[cfg(windows)]
        assert!(!String::from_utf8_lossy(&std::fs::read(file(d.path())).unwrap()).contains("Abcdefgh"));
        set(d.path(), None).unwrap();
        assert!(!has(d.path()));
        assert!(clean("מפתח").is_err() && clean("").is_err());
    }
}
