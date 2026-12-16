//! Placeholders for platforms that are not supported yet.

pub mod process {
    use crate::model::ProcEntry;
    pub fn ancestors() -> Vec<ProcEntry> {
        Vec::new()
    }
    pub fn is_alive(_pid: u32, _created: u64) -> bool {
        true
    }
}

pub mod focus {
    pub fn focus_process_tree(_agent_pid: u32, _ancestors: &[u32]) -> bool {
        false
    }
    pub fn open_url(_url: &str) -> bool {
        false
    }
    pub fn open_terminal(_program: &str, _args: &[String], _cwd: Option<&str>) -> bool {
        false
    }
}

pub mod screen {
    use crate::platform::Rect;
    #[derive(Debug, Clone, PartialEq)]
    pub struct Monitor {
        pub name: String,
        pub bounds: Rect,
        pub work: Rect,
    }
    pub fn primary_monitor() -> Option<Monitor> {
        None
    }
    pub fn monitors() -> Vec<Monitor> {
        Vec::new()
    }
    pub fn monitor_at(_x: i32, _y: i32) -> Option<Monitor> {
        None
    }
    pub fn window_rect(_hwnd: isize) -> Option<Rect> {
        None
    }
    pub fn primary_button_down() -> bool {
        false
    }
    pub fn cursor_pos() -> Option<(i32, i32)> {
        None
    }
    pub fn fullscreen_app_on(_monitor: &Rect, _own_window: isize) -> bool {
        false
    }
}

pub mod autostart {
    pub fn enabled(_exe: &str) -> bool {
        false
    }
    pub fn set(_exe: &str, _on: bool) -> bool {
        false
    }
}
