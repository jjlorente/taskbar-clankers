//! The office window: a transparent window, just as wide as the office, that
//! lets clicks through everywhere except on the characters and buttons. By
//! default it sits at the bottom left of the primary monitor, right above the
//! taskbar; the person can drag it anywhere on any monitor.

use crate::config::Placement;
use crate::platform::{screen, Rect};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

pub const LABEL: &str = "overlay";
/// Height of the office in CSS pixels (scaled by the monitor's DPI).
pub const STRIP_HEIGHT_CSS: f64 = 96.0;
/// Width before the office says how wide it is.
const DEFAULT_WIDTH_CSS: f64 = 240.0;
const CURSOR_POLL: Duration = Duration::from_millis(33);
const LAYOUT_POLL: Duration = Duration::from_millis(1000);

/// Clickable area of a character, in CSS pixels relative to the window.
#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct HitBox {
    pub key: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// How much room the office has on its monitor, sent to the frontend.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bounds {
    pub max_width: f64,
}

#[derive(Default)]
pub struct OverlayShared {
    pub hitboxes: Mutex<Vec<HitBox>>,
    pub user_hidden: AtomicBool,
    /// Where the person put the office (`None`: default place).
    pub placement: Mutex<Option<Placement>>,
    /// Width the office needs, in CSS pixels (0 = not known yet).
    pub width_css: Mutex<f64>,
    /// Latest room available, for `get_bounds`.
    pub bounds: Mutex<Option<Bounds>>,
    /// The person is dragging the office right now.
    pub moving: AtomicBool,
    /// Re-place the window at the next tick (placement or width changed).
    pub relayout: AtomicBool,
}

struct Geometry {
    window: Rect,
    monitor: Rect,
    scale: f64,
}

/// Which character (if any) is under a point given in window CSS pixels.
pub fn hit_test(boxes: &[HitBox], x: f64, y: f64) -> Option<String> {
    boxes.iter().find(|b| x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h).map(|b| b.key.clone())
}

/// Where the office goes on a monitor. `at` is the top-left corner relative to
/// the work area (`None`: bottom left, above a bottom taskbar). It always stays
/// fully inside the work area.
pub fn office_rect(work: Rect, scale: f64, width_css: f64, at: Option<(i32, i32)>) -> Rect {
    let w = ((width_css * scale).round() as i32).clamp(1, work.width().max(1));
    let h = ((STRIP_HEIGHT_CSS * scale).round() as i32).clamp(1, work.height().max(1));
    let (x, y) = at.unwrap_or((0, work.height() - h));
    // `max` keeps the bounds ordered even for an empty work area (monitors changing).
    let left = (work.left + x).clamp(work.left, (work.right - w).max(work.left));
    let top = (work.top + y).clamp(work.top, (work.bottom - h).max(work.top));
    Rect { left, top, right: left + w, bottom: top + h }
}

fn scale_of(app: &AppHandle, monitor: &screen::Monitor) -> f64 {
    app.available_monitors()
        .ok()
        .and_then(|ms| ms.into_iter().find(|m| m.position().x == monitor.bounds.left && m.position().y == monitor.bounds.top))
        .map(|m| m.scale_factor())
        .unwrap_or(1.0)
}

fn chosen_monitor(placement: Option<&Placement>) -> Option<(screen::Monitor, Option<(i32, i32)>)> {
    if let Some(p) = placement {
        if let Some(m) = screen::monitors().into_iter().find(|m| m.name == p.monitor) {
            return Some((m, p.corner()));
        }
    }
    // Default place, or the chosen monitor is unplugged.
    screen::primary_monitor().map(|m| (m, None))
}

fn place(app: &AppHandle, win: &WebviewWindow, shared: &OverlayShared, current: &Option<Geometry>) -> Option<Geometry> {
    let placement = shared.placement.lock().ok().and_then(|p| p.clone());
    let (monitor, at) = chosen_monitor(placement.as_ref())?;
    let scale = scale_of(app, &monitor);
    let width = shared.width_css.lock().map(|w| *w).unwrap_or(0.0);
    let width = if width > 0.0 { width } else { DEFAULT_WIDTH_CSS };
    let target = office_rect(monitor.work, scale, width, at);
    let moved = current.as_ref().map(|g| g.window != target || g.scale != scale).unwrap_or(true);
    if moved {
        // Position first: landing on a monitor with another scale makes Windows
        // resize the window, and our size must win.
        let _ = win.set_position(PhysicalPosition::new(target.left, target.top));
        let _ = win.set_size(PhysicalSize::new(target.width().max(1) as u32, target.height().max(1) as u32));
    }
    let bounds = Bounds { max_width: (monitor.work.width() as f64 / scale).floor() };
    if let Ok(mut b) = shared.bounds.lock() {
        if *b != Some(bounds) {
            *b = Some(bounds);
            let _ = app.emit_to(LABEL, "bounds", bounds);
        }
    }
    Some(Geometry { window: target, monitor: monitor.bounds, scale })
}

/// The drag ended: keep the office where it was dropped, on the monitor
/// under the cursor.
fn finish_move(app: &AppHandle, win: &WebviewWindow, shared: &OverlayShared, before: Option<Rect>) {
    let hwnd = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    let rect = screen::window_rect(hwnd);
    if rect.is_some() && rect == before {
        return; // A click on the grip, not a move: keep following the taskbar.
    }
    let monitor = screen::cursor_pos().and_then(|(x, y)| screen::monitor_at(x, y));
    let (Some(rect), Some(monitor)) = (rect, monitor) else {
        crate::runtime::log("move: could not read the window or monitor");
        return;
    };
    let placement = Placement { monitor: monitor.name.clone(), x: Some(rect.left - monitor.work.left), y: Some(rect.top - monitor.work.top) };
    crate::runtime::log(&format!("move: dropped at {rect:?} on {} -> {placement:?}", monitor.name));
    crate::app::save_placement(app, Some(placement.clone()));
    if let Ok(mut p) = shared.placement.lock() {
        *p = Some(placement);
    }
}

pub fn start(app: AppHandle, shared: Arc<OverlayShared>) {
    std::thread::Builder::new()
        .name("clankers-overlay".into())
        .spawn(move || run(app, shared))
        .expect("overlay thread");
}

fn run(app: AppHandle, shared: Arc<OverlayShared>) {
    let mut geometry: Option<Geometry> = None;
    let mut shown = false;
    let mut hovered: Option<String> = None;
    let mut last_layout = Instant::now() - LAYOUT_POLL;
    loop {
        std::thread::sleep(CURSOR_POLL);
        let Some(win) = app.get_webview_window(LABEL) else { continue };

        if shared.moving.load(Ordering::Relaxed) {
            // Windows moves the window while the button is held; then we snap it.
            if screen::primary_button_down() {
                continue;
            }
            shared.moving.store(false, Ordering::Relaxed);
            finish_move(&app, &win, &shared, geometry.as_ref().map(|g| g.window));
            shared.relayout.store(true, Ordering::Relaxed);
        }
        if shared.relayout.swap(false, Ordering::Relaxed) {
            geometry = None;
            last_layout = Instant::now() - LAYOUT_POLL;
        }

        if last_layout.elapsed() >= LAYOUT_POLL {
            last_layout = Instant::now();
            geometry = place(&app, &win, &shared, &geometry).or(geometry);
            let own = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
            let fullscreen = geometry.as_ref().map(|g| screen::fullscreen_app_on(&g.monitor, own)).unwrap_or(false);
            let want = !shared.user_hidden.load(Ordering::Relaxed) && !fullscreen;
            if want != shown {
                if want {
                    let _ = win.set_ignore_cursor_events(true);
                    let _ = win.show();
                    let _ = win.set_always_on_top(true);
                } else {
                    let _ = win.hide();
                }
                shown = want;
                hovered = None;
            }
        }
        if !shown {
            continue;
        }
        let Some(g) = geometry.as_ref() else { continue };
        let now_hovered = screen::cursor_pos().filter(|&(x, y)| g.window.contains(x, y)).and_then(|(x, y)| {
            let cx = (x - g.window.left) as f64 / g.scale;
            let cy = (y - g.window.top) as f64 / g.scale;
            shared.hitboxes.lock().ok().and_then(|b| hit_test(&b, cx, cy))
        });
        if now_hovered != hovered {
            let _ = win.set_ignore_cursor_events(now_hovered.is_none());
            let _ = app.emit_to(LABEL, "hover", now_hovered.clone());
            hovered = now_hovered;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hb(key: &str, x: f64) -> HitBox {
        HitBox { key: key.into(), x, y: 40.0, w: 50.0, h: 80.0 }
    }

    #[test]
    fn an_empty_work_area_never_panics() {
        let empty = Rect { left: 100, top: 100, right: 100, bottom: 100 };
        let r = office_rect(empty, 1.0, 240.0, Some((50, 50)));
        assert_eq!((r.left, r.top), (100, 100));
    }

    #[test]
    fn hit_test_finds_character_under_cursor() {
        let boxes = vec![hb("a", 10.0), hb("b", 100.0)];
        assert_eq!(hit_test(&boxes, 30.0, 60.0).as_deref(), Some("a"));
        assert_eq!(hit_test(&boxes, 120.0, 119.0).as_deref(), Some("b"));
        assert_eq!(hit_test(&boxes, 60.0, 60.0), None, "right edge is exclusive");
        assert_eq!(hit_test(&boxes, 30.0, 10.0), None);
    }

    #[test]
    fn default_place_is_bottom_left_above_the_taskbar() {
        let work = Rect { left: 0, top: 0, right: 1920, bottom: 1032 };
        assert_eq!(office_rect(work, 1.0, 600.0, None), Rect { left: 0, top: 936, right: 600, bottom: 1032 });
        assert_eq!(office_rect(work, 1.5, 600.0, None), Rect { left: 0, top: 888, right: 900, bottom: 1032 });
    }

    #[test]
    fn stays_where_it_was_dropped_on_any_monitor() {
        // Second monitor to the left of the primary one.
        let work = Rect { left: -1920, top: 0, right: 0, bottom: 1032 };
        assert_eq!(office_rect(work, 1.0, 500.0, Some((700, 300))), Rect { left: -1220, top: 300, right: -720, bottom: 396 });
    }

    #[test]
    fn never_leaves_the_work_area() {
        let work = Rect { left: 0, top: 0, right: 1920, bottom: 1032 };
        let r = office_rect(work, 1.0, 500.0, Some((1800, 2000)));
        assert_eq!((r.right, r.bottom), (1920, 1032));
        let r = office_rect(work, 1.0, 500.0, Some((-300, -300)));
        assert_eq!((r.left, r.top), (0, 0));
        // Wider than the monitor: as wide as the monitor.
        assert_eq!(office_rect(work, 1.0, 5000.0, None).width(), 1920);
    }
}
