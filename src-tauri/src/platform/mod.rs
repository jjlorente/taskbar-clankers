//! Operating-system specific code. Only Windows is implemented for now; the
//! other targets get harmless fallbacks so the rest of the app stays portable.

#[cfg(windows)]
mod windows;

#[cfg(windows)]
pub use self::windows::{autostart, focus, process, screen};

#[cfg(not(windows))]
mod fallback;

#[cfg(not(windows))]
pub use self::fallback::{autostart, focus, process, screen};

/// Find a program in the absolute folders of a `PATH` value, the way Windows
/// would, but never in the current or a relative folder.
pub fn find_program(name: &str, path_var: &std::ffi::OsStr) -> Option<std::path::PathBuf> {
    const EXTENSIONS: [&str; 4] = ["com", "exe", "bat", "cmd"];
    std::env::split_paths(path_var)
        .filter(|dir| dir.is_absolute())
        .find_map(|dir| EXTENSIONS.iter().map(|ext| dir.join(format!("{name}.{ext}"))).find(|p| p.is_file()))
}

/// Claim the right to be the only running office for this user. The claim
/// lasts until the process exits. Returns false if another copy holds it.
pub fn claim_single_instance() -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
        use windows_sys::Win32::System::Threading::CreateMutexW;
        let name: Vec<u16> = "Local\\TaskbarClankers.Office".encode_utf16().chain(Some(0)).collect();
        // The handle is never closed on purpose: Windows releases it at exit.
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
        !handle.is_null() && unsafe { GetLastError() } != ERROR_ALREADY_EXISTS
    }
    #[cfg(not(windows))]
    {
        true
    }
}

/// Cryptographically random bytes from the operating system.
pub fn random_bytes(buf: &mut [u8]) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG};
        unsafe { BCryptGenRandom(std::ptr::null_mut(), buf.as_mut_ptr(), buf.len() as u32, BCRYPT_USE_SYSTEM_PREFERRED_RNG) == 0 }
    }
    #[cfg(not(windows))]
    {
        use std::io::Read;
        std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(buf)).is_ok()
    }
}

/// A rectangle in physical screen pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn width(&self) -> i32 {
        self.right - self.left
    }
    pub fn height(&self) -> i32 {
        self.bottom - self.top
    }
    pub fn contains(&self, x: i32, y: i32) -> bool {
        x >= self.left && x < self.right && y >= self.top && y < self.bottom
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn programs_are_never_found_in_relative_folders() {
        let base = std::env::temp_dir().join(format!("clankers-path-{}", std::process::id()));
        let real = base.join("real");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::write(real.join("claude.cmd"), "").unwrap();
        let path = std::env::join_paths([std::path::PathBuf::from("."), std::path::PathBuf::from("relative"), real.clone()]).unwrap();
        assert_eq!(find_program("claude", &path), Some(real.join("claude.cmd")));
        assert_eq!(find_program("missing", &path), None);
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn random_bytes_are_random() {
        let (mut a, mut b) = ([0u8; 16], [0u8; 16]);
        assert!(random_bytes(&mut a) && random_bytes(&mut b));
        assert_ne!(a, b);
    }
}
