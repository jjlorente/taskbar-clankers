//! Adding and removing our hooks in each AI tool's configuration.
//!
//! Rules every installer follows:
//! - Only entries carrying [`MARKER`] are ever touched; the person's own hooks stay as they are.
//! - Unreadable configuration is never overwritten.
//! - A backup of the original file is kept the first time.
//! - Files are replaced atomically.

pub mod claude_code;

use serde::Serialize;
use std::path::PathBuf;

/// Appears in every hook command we add, so we can find our own entries.
pub const MARKER: &str = "--clankers-hook";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum InstallState {
    NotInstalled,
    Installed,
    /// Some events missing, or pointing at another copy of the app.
    Outdated,
    /// The configuration file cannot be read.
    Unreadable,
}

pub trait HookInstaller: Send + Sync {
    fn config_path(&self) -> PathBuf;
    /// Is the tool set up on this computer at all?
    fn tool_present(&self) -> bool;
    fn status(&self, exe: &str) -> InstallState;
    fn install(&self, exe: &str) -> Result<(), String>;
    fn uninstall(&self) -> Result<(), String>;
}

/// Shells expand `$`, backticks and `%` even inside quotes, so a hook command
/// with them in the app's path would break or run something else.
pub fn check_exe_path(exe: &str) -> Result<(), String> {
    if exe.contains(['"', '$', '`', '%']) {
        return Err(format!("The app is in a folder whose name contains \", $, ` or %, which hooks cannot run from: {exe}. Install it somewhere else and try again."));
    }
    Ok(())
}

/// The command line a tool runs for each hook. Forward slashes work in both
/// cmd.exe and Git Bash, which tools may use to run hooks on Windows.
pub fn hook_command(exe: &str, source: &str) -> String {
    format!("\"{}\" hook {} {}", exe.replace('\\', "/"), source, MARKER)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exe_paths_with_shell_characters_are_refused() {
        assert!(check_exe_path("C:\\Program Files\\Taskbar Clankers\\app.exe").is_ok());
        for bad in ["C:\\a$b\\app.exe", "C:\\100%\\app.exe", "C:\\a`b\\app.exe"] {
            assert!(check_exe_path(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn hook_command_is_quoted_with_forward_slashes() {
        assert_eq!(
            hook_command("C:\\Program Files\\Taskbar Clankers\\app.exe", "claude-code"),
            "\"C:/Program Files/Taskbar Clankers/app.exe\" hook claude-code --clankers-hook"
        );
    }
}
