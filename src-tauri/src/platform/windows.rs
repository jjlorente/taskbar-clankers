//! Windows implementation: processes, focusing windows, screen geometry.

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn from_wide(buf: &[u16]) -> String {
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end])
}

pub mod process {
    use super::from_wide;
    use crate::model::ProcEntry;
    use std::collections::{HashMap, HashSet};
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ACCESS_DENIED, FILETIME, INVALID_HANDLE_VALUE, WAIT_TIMEOUT};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows_sys::Win32::System::Threading::{GetProcessTimes, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE};

    /// pid -> (parent pid, executable name) for every running process.
    fn process_table() -> HashMap<u32, (u32, String)> {
        let mut map = HashMap::new();
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE {
                return map;
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            if Process32FirstW(snap, &mut entry) != 0 {
                loop {
                    map.insert(entry.th32ProcessID, (entry.th32ParentProcessID, from_wide(&entry.szExeFile)));
                    if Process32NextW(snap, &mut entry) == 0 {
                        break;
                    }
                }
            }
            CloseHandle(snap);
        }
        map
    }

    fn filetime(ft: &FILETIME) -> u64 {
        ((ft.dwHighDateTime as u64) << 32) | ft.dwLowDateTime as u64
    }

    /// Creation time of a process, if it can be queried.
    pub fn created(pid: u32) -> Option<u64> {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return None;
            }
            let (mut c, mut e, mut k, mut u): (FILETIME, FILETIME, FILETIME, FILETIME) = std::mem::zeroed();
            let ok = GetProcessTimes(h, &mut c, &mut e, &mut k, &mut u) != 0;
            CloseHandle(h);
            ok.then(|| filetime(&c))
        }
    }

    /// Parents of the current process, nearest first.
    pub fn ancestors() -> Vec<ProcEntry> {
        ancestors_of(std::process::id())
    }

    pub fn ancestors_of(start: u32) -> Vec<ProcEntry> {
        let table = process_table();
        let mut out = Vec::new();
        let mut seen = HashSet::from([start]);
        let mut pid = start;
        let mut child_created = created(pid);
        for _ in 0..16 {
            let Some(&(ppid, _)) = table.get(&pid) else { break };
            if ppid == 0 || !seen.insert(ppid) {
                break;
            }
            let Some((_, name)) = table.get(&ppid) else { break };
            let parent_created = created(ppid);
            // A parent created after its child means the pid was reused: stop.
            if let (Some(p), Some(c)) = (parent_created, child_created) {
                if p > c {
                    break;
                }
            }
            out.push(ProcEntry { pid: ppid, name: name.clone(), created: parent_created.unwrap_or(0) });
            pid = ppid;
            child_created = parent_created;
        }
        out
    }

    /// Is the process still running (and the same one, when `created` is known)?
    pub fn is_alive(pid: u32, created_at: u64) -> bool {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, 0, pid);
            if h.is_null() {
                // Elevated processes refuse access but are alive.
                return GetLastError() == ERROR_ACCESS_DENIED;
            }
            let running = WaitForSingleObject(h, 0) == WAIT_TIMEOUT;
            let same = if created_at == 0 {
                true
            } else {
                let (mut c, mut e, mut k, mut u): (FILETIME, FILETIME, FILETIME, FILETIME) = std::mem::zeroed();
                GetProcessTimes(h, &mut c, &mut e, &mut k, &mut u) == 0 || filetime(&c) == created_at
            };
            CloseHandle(h);
            running && same
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn current_process_is_alive_and_has_parents() {
            let me = std::process::id();
            let c = created(me).expect("own creation time");
            assert!(is_alive(me, c));
            assert!(is_alive(me, 0));
            assert!(!is_alive(me, c + 1), "different creation time means another process");
            assert!(!ancestors().is_empty());
        }

        #[test]
        fn finished_process_is_not_alive() {
            let mut child = std::process::Command::new("cmd")
                .args(["/c", "ping -n 3 127.0.0.1 >nul"])
                .spawn()
                .unwrap();
            let pid = child.id();
            let c = created(pid).expect("child creation time");
            assert!(is_alive(pid, c));
            child.kill().unwrap();
            child.wait().unwrap();
            assert!(!is_alive(pid, c));
        }
    }
}

pub mod focus {
    use super::wide;
    use std::sync::Mutex;
    use windows_sys::Win32::Foundation::{HWND, LPARAM};
    use windows_sys::Win32::System::Console::{AttachConsole, FreeConsole, GetConsoleWindow};
    use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYEVENTF_KEYUP, VK_MENU};
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, EnumWindows, GetForegroundWindow, GetWindow, GetWindowTextLengthW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow,
        GW_OWNER, SW_RESTORE, SW_SHOWNORMAL,
    };

    /// Attaching to another console is process-wide: one at a time.
    static CONSOLE_LOCK: Mutex<()> = Mutex::new(());

    /// Window of the console a process runs in. For Windows Terminal this is a
    /// hidden pseudo-console window owned by the terminal window.
    fn console_window_of(pid: u32) -> Option<HWND> {
        let _guard = CONSOLE_LOCK.lock().ok()?;
        unsafe {
            FreeConsole();
            if AttachConsole(pid) == 0 {
                return None;
            }
            let h = GetConsoleWindow();
            FreeConsole();
            (!h.is_null()).then_some(h)
        }
    }

    struct Search {
        pid: u32,
        found: HWND,
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> i32 {
        let search = &mut *(lparam as *mut Search);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == search.pid && IsWindowVisible(hwnd) != 0 && GetWindow(hwnd, GW_OWNER).is_null() && GetWindowTextLengthW(hwnd) > 0 {
            search.found = hwnd;
            return 0;
        }
        1
    }

    /// First visible top-level window of a process.
    fn main_window_of(pid: u32) -> Option<HWND> {
        let mut search = Search { pid, found: std::ptr::null_mut() };
        unsafe {
            EnumWindows(Some(enum_proc), &mut search as *mut Search as LPARAM);
        }
        (!search.found.is_null()).then_some(search.found)
    }

    fn bring_to_front(hwnd: HWND) -> bool {
        unsafe {
            if IsIconic(hwnd) != 0 {
                ShowWindow(hwnd, SW_RESTORE);
            }
            if SetForegroundWindow(hwnd) != 0 && GetForegroundWindow() == hwnd {
                return true;
            }
            // Windows only lets the foreground process hand over focus. Join the
            // input queue of the current foreground window, then try again.
            let fg = GetForegroundWindow();
            let fg_thread = GetWindowThreadProcessId(fg, std::ptr::null_mut());
            let me = GetCurrentThreadId();
            let attached = fg_thread != 0 && fg_thread != me && AttachThreadInput(me, fg_thread, 1) != 0;
            BringWindowToTop(hwnd);
            let mut ok = SetForegroundWindow(hwnd) != 0;
            if attached {
                AttachThreadInput(me, fg_thread, 0);
            }
            if !ok || GetForegroundWindow() != hwnd {
                // Last resort: a synthetic Alt press unlocks SetForegroundWindow.
                keybd_event(VK_MENU as u8, 0, 0, 0);
                keybd_event(VK_MENU as u8, 0, KEYEVENTF_KEYUP, 0);
                ok = SetForegroundWindow(hwnd) != 0;
            }
            ok
        }
    }

    /// Bring forward the window that hosts a session: its console (or the
    /// terminal that owns it), else the first ancestor with a window.
    pub fn focus_process_tree(agent_pid: u32, ancestors: &[u32]) -> bool {
        if agent_pid != 0 {
            if let Some(console) = console_window_of(agent_pid) {
                unsafe {
                    if IsWindowVisible(console) != 0 {
                        return bring_to_front(console);
                    }
                    let owner = GetWindow(console, GW_OWNER);
                    if !owner.is_null() && IsWindowVisible(owner) != 0 {
                        return bring_to_front(owner);
                    }
                }
            }
            if let Some(w) = main_window_of(agent_pid) {
                return bring_to_front(w);
            }
        }
        for &pid in ancestors {
            if let Some(w) = main_window_of(pid) {
                return bring_to_front(w);
            }
        }
        false
    }

    fn shell_execute(file: &str, params: Option<&str>, dir: Option<&str>) -> bool {
        // Bare names are looked up in `dir` first: only absolute programs or URLs.
        if !file.contains("://") && !std::path::Path::new(file).is_absolute() {
            return false;
        }
        let op = wide("open");
        let file_w = wide(file);
        let params_w = params.map(wide);
        let dir_w = dir.map(wide);
        unsafe {
            let r = ShellExecuteW(
                std::ptr::null_mut(),
                op.as_ptr(),
                file_w.as_ptr(),
                params_w.as_ref().map_or(std::ptr::null(), |p| p.as_ptr()),
                dir_w.as_ref().map_or(std::ptr::null(), |d| d.as_ptr()),
                SW_SHOWNORMAL,
            );
            r as isize > 32
        }
    }

    pub fn open_url(url: &str) -> bool {
        let lower = url.to_ascii_lowercase();
        let allowed = ["vscode://", "vscode-insiders://", "cursor://", "windsurf://", "claude://code/"].iter().any(|p| lower.starts_with(p));
        allowed && !url.contains(['"', ' ', '\n']) && shell_execute(url, None, None)
    }

    /// Open a new terminal running `program args` in `cwd` (Windows Terminal if
    /// available, otherwise a classic console). Arguments must already be safe.
    ///
    /// Every program is run by its absolute path: the session's folder may hold
    /// a planted `cmd.exe`, `wt.exe` or `claude.cmd`, and Windows would look
    /// there first for a bare name.
    pub fn open_terminal(program: &str, args: &[String], cwd: Option<&str>) -> bool {
        let safe = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
        if !safe(program) || !args.iter().all(|a| safe(a)) {
            return false;
        }
        let Some(exe) = crate::platform::find_program(program, &std::env::var_os("PATH").unwrap_or_default()) else {
            return false;
        };
        let exe = exe.to_string_lossy().into_owned();
        // Characters that cmd.exe or Windows Terminal would read as syntax.
        if exe.contains(['"', '%', ';', '^', '&', '|', '<', '>', '!']) {
            return false;
        }
        let cmdline = std::iter::once(format!("\"{exe}\"")).chain(args.iter().cloned()).collect::<Vec<_>>().join(" ");
        let dir = cwd.filter(|d| std::path::Path::new(d).is_absolute() && std::path::Path::new(d).is_dir());
        let system = std::env::var_os("SystemRoot").map(std::path::PathBuf::from).unwrap_or_else(|| "C:\\Windows".into());
        let cmd = system.join("System32").join("cmd.exe").to_string_lossy().into_owned();
        // Windows Terminal is an app alias: a reparse point that `exists()` doesn't follow.
        let wt = std::env::var_os("LOCALAPPDATA")
            .map(|d| std::path::PathBuf::from(d).join("Microsoft").join("WindowsApps").join("wt.exe"))
            .filter(|p| std::fs::symlink_metadata(p).is_ok())
            .map(|p| p.to_string_lossy().into_owned());
        // `-d .`: start where we start it (the folder is never put on its command line).
        let in_wt = wt.is_some_and(|wt| shell_execute(&wt, Some(&format!("-d . {cmdline}")), dir));
        in_wt || shell_execute(&cmd, Some(&format!("/s /k \"{cmdline}\"")), dir)
    }
}

pub mod screen {
    use super::from_wide;
    use crate::platform::Rect;
    use windows_sys::Win32::Foundation::{POINT, RECT};
    use windows_sys::Win32::Foundation::{BOOL, LPARAM};
    use windows_sys::Win32::Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, MonitorFromPoint, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW, MONITOR_DEFAULTTONEAREST, MONITOR_DEFAULTTOPRIMARY};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetCursorPos, GetForegroundWindow, GetSystemMetrics, GetWindowRect, SM_SWAPBUTTON};

    #[derive(Debug, Clone, PartialEq)]
    pub struct Monitor {
        /// Device name, stable while the monitor stays plugged into the same port.
        pub name: String,
        pub bounds: Rect,
        pub work: Rect,
    }

    fn info(mon: HMONITOR) -> Option<Monitor> {
        if mon.is_null() {
            return None;
        }
        unsafe {
            let mut info: MONITORINFOEXW = std::mem::zeroed();
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            if GetMonitorInfoW(mon, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO) == 0 {
                return None;
            }
            let len = info.szDevice.iter().position(|&c| c == 0).unwrap_or(info.szDevice.len());
            Some(Monitor { name: from_wide(&info.szDevice[..len]), bounds: rect(&info.monitorInfo.rcMonitor), work: rect(&info.monitorInfo.rcWork) })
        }
    }

    pub fn monitors() -> Vec<Monitor> {
        unsafe extern "system" fn each(mon: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
            let out = &mut *(data as *mut Vec<Monitor>);
            if let Some(m) = info(mon) {
                out.push(m);
            }
            1
        }
        let mut out: Vec<Monitor> = Vec::new();
        unsafe {
            EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), Some(each), &mut out as *mut Vec<Monitor> as LPARAM);
        }
        out
    }

    /// The monitor under a point, or the nearest one.
    pub fn monitor_at(x: i32, y: i32) -> Option<Monitor> {
        unsafe { info(MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST)) }
    }

    /// Outer rectangle of a window, in physical screen pixels.
    pub fn window_rect(hwnd: isize) -> Option<Rect> {
        if hwnd == 0 {
            return None;
        }
        unsafe {
            let mut r: RECT = std::mem::zeroed();
            (GetWindowRect(hwnd as _, &mut r) != 0).then(|| rect(&r))
        }
    }

    /// Is the primary mouse button held down right now?
    pub fn primary_button_down() -> bool {
        unsafe {
            let key = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON } else { VK_LBUTTON };
            (GetAsyncKeyState(key as i32) as u16 & 0x8000) != 0
        }
    }

    fn rect(r: &RECT) -> Rect {
        Rect { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }

    pub fn primary_monitor() -> Option<Monitor> {
        unsafe { info(MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY)) }
    }

    pub fn cursor_pos() -> Option<(i32, i32)> {
        unsafe {
            let mut p = POINT { x: 0, y: 0 };
            (GetCursorPos(&mut p) != 0).then_some((p.x, p.y))
        }
    }

    /// Is the foreground window a full-screen app (video, game, slides) covering this monitor?
    pub fn fullscreen_app_on(monitor: &Rect, own_window: isize) -> bool {
        unsafe {
            let fg = GetForegroundWindow();
            if fg.is_null() || fg as isize == own_window {
                return false;
            }
            let mut class = [0u16; 64];
            let n = GetClassNameW(fg, class.as_mut_ptr(), class.len() as i32);
            let class = from_wide(&class[..n.max(0) as usize]);
            if matches!(class.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "XamlExplorerHostIslandWindow") {
                return false;
            }
            let mut r: RECT = std::mem::zeroed();
            if GetWindowRect(fg, &mut r) == 0 {
                return false;
            }
            r.left <= monitor.left && r.top <= monitor.top && r.right >= monitor.right && r.bottom >= monitor.bottom
        }
    }
}

/// "Start with Windows", for this user only (no administrator rights).
pub mod autostart {
    use super::wide;
    use windows_sys::Win32::System::Registry::{RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_SZ};

    const KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const NAME: &str = "Taskbar Clankers";

    fn command(exe: &str) -> String {
        format!("\"{exe}\"")
    }

    fn current() -> Option<String> {
        let (key, name) = (wide(KEY), wide(NAME));
        let mut buf = [0u16; 1024];
        let mut bytes = std::mem::size_of_val(&buf) as u32;
        let code = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut bytes)
        };
        (code == 0).then(|| super::from_wide(&buf[..(bytes as usize / 2).saturating_sub(1)]))
    }

    /// Does Windows start this very copy?
    pub fn enabled(exe: &str) -> bool {
        current().is_some_and(|c| c.eq_ignore_ascii_case(&command(exe)))
    }

    pub fn set(exe: &str, on: bool) -> bool {
        let (key, name) = (wide(KEY), wide(NAME));
        unsafe {
            if on {
                let value = wide(&command(exe));
                RegSetKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), REG_SZ, value.as_ptr().cast(), (value.len() * 2) as u32) == 0
            } else {
                RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr()) == 0
            }
        }
    }
}
