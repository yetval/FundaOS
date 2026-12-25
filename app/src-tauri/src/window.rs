//! Opens the window where the founder left it, in the theme they chose.
//!
//! Both are kept in a small file in the app's data folder. The page has the theme too, but only once it runs, and by then
//! an empty window in the wrong color has already been on screen.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::utils::config::WindowConfig;
use tauri::window::Color;
use tauri::{AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, Theme, WebviewWindowBuilder, Window};

/// How much of the window's top has to be on a screen to take hold of it and move it.
const HOLD_WIDTH: f64 = 120.0;
const HOLD_HEIGHT: f64 = 40.0;

/// Where the window is. A Mac places windows of all screens in points, the others in pixels, so the numbers are in those.
#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
struct Spot {
  x: f64,
  y: f64,
  width: f64,
  height: f64,
}

#[derive(Clone, Copy, PartialEq, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Saved {
  /// The last place it had while it was neither maximized nor full screen.
  spot: Option<Spot>,
  maximized: bool,
  light: bool,
}

/// What is known now, and what the file says.
#[derive(Default)]
pub struct Kept(Mutex<(Saved, Saved)>);

struct Screen {
  spot: Spot,
  /// The smallest the window can be on it.
  smallest: (f64, f64),
  scale: f64,
}

/// How many of the numbers above a point is.
fn unit(scale: f64) -> f64 {
  if cfg!(target_os = "macos") { 1.0 } else { scale }
}

/// How many of the numbers above a pixel is.
fn per_pixel(scale: f64) -> f64 {
  if cfg!(target_os = "macos") { 1.0 / scale } else { 1.0 }
}

/// The place to open at, or None when that isn't on a screen that is connected now. The screens in the order the system
/// has them, and which of them it is on.
fn place(saved: Spot, screens: &[Screen]) -> Option<(Spot, usize)> {
  if ![saved.x, saved.y, saved.width, saved.height].iter().all(|n| n.is_finite()) {
    return None;
  }
  let shown = |s: &Spot| (saved.x + saved.width).min(s.x + s.width) - saved.x.max(s.x);
  let (at, on) = screens
    .iter()
    .enumerate()
    .filter(|(_, s)| {
      let unit = unit(s.scale);
      shown(&s.spot) >= HOLD_WIDTH * unit && saved.y >= s.spot.y && saved.y <= s.spot.y + s.spot.height - HOLD_HEIGHT * unit
    })
    .max_by(|(_, a), (_, b)| shown(&a.spot).total_cmp(&shown(&b.spot)))?;
  let (least_width, least_height) = on.smallest;
  // Saved on a bigger screen, or by a version that allowed less.
  let width = saved.width.min(on.spot.width).max(least_width);
  let height = saved.height.min(on.spot.height).max(least_height);
  let x = moved(saved.x, saved.width, width, on.spot.x, on.spot.width);
  let y = moved(saved.y, saved.height, height, on.spot.y, on.spot.height);
  Some((Spot { x, y, width, height }, at))
}

/// Where a side of the window starts, now that it is `length` long. The part that was on the screen can be the part that
/// was cut off, so a window that got another size goes all the way onto the screen. One that keeps its size stays where the
/// founder left it, also when it hangs over the edge. When the screen has no room for all of it, it starts at the edge, so
/// its top left corner is there to take hold of.
fn moved(start: f64, before: f64, length: f64, edge: f64, room: f64) -> f64 {
  if length == before && length <= room { start } else { start.min(edge + room - length).max(edge) }
}

fn read(file: &Path) -> Saved {
  std::fs::read(file).ok().and_then(|text| serde_json::from_slice(&text).ok()).unwrap_or_default()
}

fn write(file: &Path, saved: &Saved) -> std::io::Result<()> {
  if let Some(dir) = file.parent() {
    std::fs::create_dir_all(dir)?;
  }
  // In one step, so a computer that goes off halfway leaves the older one.
  let new = file.with_extension("new");
  std::fs::write(&new, serde_json::to_vec(saved)?)?;
  std::fs::rename(new, file)
}

fn file(app: &AppHandle) -> Option<PathBuf> {
  Some(app.path().app_data_dir().ok()?.join("window.json"))
}

fn theme(light: bool) -> Theme {
  if light { Theme::Light } else { Theme::Dark }
}

/// The page's own background, --bg in src/index.css.
fn background(light: bool) -> Color {
  if light { Color(246, 245, 241, 255) } else { Color(14, 14, 13, 255) }
}

fn screen(monitor: &Monitor, config: &WindowConfig) -> Screen {
  let scale = monitor.scale_factor();
  let (pixel, unit) = (per_pixel(scale), unit(scale));
  let (at, size) = (monitor.position(), monitor.size());
  Screen {
    spot: Spot { x: at.x as f64 * pixel, y: at.y as f64 * pixel, width: size.width as f64 * pixel, height: size.height as f64 * pixel },
    smallest: (config.min_width.unwrap_or(0.0) * unit, config.min_height.unwrap_or(0.0) * unit),
    scale,
  }
}

/// Makes the window. It isn't made from tauri.conf.json by itself (`create` is off there), or it would jump to its place.
pub fn open(app: &AppHandle) -> tauri::Result<()> {
  let Some(mut config) = app.config().app.windows.first().cloned() else { return Ok(()) };
  let saved = file(app).map(|f| read(&f)).unwrap_or_default();
  let screens: Vec<Screen> = app.available_monitors().unwrap_or_default().iter().map(|m| screen(m, &config)).collect();
  let placed = saved.spot.and_then(|spot| place(spot, &screens));
  if let Some((spot, at)) = placed {
    let unit = unit(screens[at].scale);
    config.center = false;
    (config.x, config.y) = (Some(spot.x / unit), Some(spot.y / unit));
    (config.width, config.height) = (spot.width / unit, spot.height / unit);
  }
  config.maximized = saved.maximized;
  config.theme = Some(theme(saved.light));
  config.background_color = Some(background(saved.light));
  if let Ok(mut kept) = app.state::<Kept>().0.lock() {
    *kept = (saved, saved);
  }
  let window = WebviewWindowBuilder::from_config(app, &config)?.build()?;
  // Points of one screen are not the points of another there, so the exact place is given in pixels.
  if let Some((spot, _)) = placed.filter(|_| !cfg!(target_os = "macos") && !saved.maximized) {
    let _ = window.set_position(PhysicalPosition::new(spot.x, spot.y));
    let _ = window.set_size(PhysicalSize::new(spot.width, spot.height));
  }
  Ok(())
}

/// What to remember of a window that looks like this.
fn seen(before: Saved, spot: Spot, maximized: bool, full: bool, minimized: bool) -> Saved {
  if full || minimized {
    return before;
  }
  if maximized { Saved { maximized, ..before } } else { Saved { spot: Some(spot), maximized, ..before } }
}

/// The window moved or changed size.
pub fn note(window: &Window) {
  let (Ok(at), Ok(size), Ok(scale)) = (window.outer_position(), window.inner_size(), window.scale_factor()) else { return };
  let pixel = per_pixel(scale);
  let spot = Spot { x: at.x as f64 * pixel, y: at.y as f64 * pixel, width: size.width as f64 * pixel, height: size.height as f64 * pixel };
  let is = |answer: tauri::Result<bool>| answer.unwrap_or(false);
  let (maximized, full, minimized) = (is(window.is_maximized()), is(window.is_fullscreen()), is(window.is_minimized()));
  if let Ok(mut kept) = window.state::<Kept>().0.lock() {
    kept.0 = seen(kept.0, spot, maximized, full, minimized);
  }
}

/// Writes it down, when anything changed.
pub fn save(app: &AppHandle) {
  let Some(file) = file(app) else { return };
  let state = app.state::<Kept>();
  let Ok(mut kept) = state.0.lock() else { return };
  if kept.0 != kept.1 && write(&file, &kept.0).is_ok() {
    kept.1 = kept.0;
  }
}

/// The page is light or dark now, and the title bar and what is behind the page go along.
#[tauri::command]
pub fn window_theme(app: AppHandle, dark: bool) {
  if let Ok(mut kept) = app.state::<Kept>().0.lock() {
    kept.0.light = !dark;
  }
  save(&app);
  if let Some(window) = app.get_webview_window("main") {
    let _ = window.set_theme(Some(theme(!dark)));
    let _ = window.set_background_color(Some(background(!dark)));
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn at(x: f64, y: f64, width: f64, height: f64) -> Spot {
    Spot { x, y, width, height }
  }
  /// Screens where a point is one of the numbers, as on a Mac.
  fn screens(spots: &[Spot]) -> Vec<Screen> {
    spots.iter().map(|spot| Screen { spot: *spot, smallest: (1024.0, 600.0), scale: 1.0 }).collect()
  }
  const LAPTOP: Spot = Spot { x: 0.0, y: 0.0, width: 1512.0, height: 982.0 };
  const DESK: Spot = Spot { x: -2560.0, y: -300.0, width: 2560.0, height: 1440.0 };

  #[test]
  fn it_opens_where_it_was_left_on_any_connected_screen() {
    let both = screens(&[LAPTOP, DESK]);
    let left = at(100.0, 60.0, 1300.0, 800.0);
    assert_eq!(place(left, &both), Some((left, 0)));
    let desk = at(-2400.0, -200.0, 1800.0, 1200.0);
    assert_eq!(place(desk, &both), Some((desk, 1)));
    // Between the two, it is on the one that shows more of it.
    assert_eq!(place(at(-300.0, 50.0, 1300.0, 800.0), &both).map(|(_, on)| on), Some(0));
  }

  #[test]
  fn a_screen_that_is_gone_or_a_place_out_of_reach_is_not_used() {
    let one = screens(&[LAPTOP]);
    assert_eq!(place(at(-2400.0, -200.0, 1800.0, 1200.0), &one), None);
    assert_eq!(place(at(1450.0, 60.0, 1300.0, 800.0), &one), None); // only a sliver of it to take hold of
    assert_eq!(place(at(100.0, 960.0, 1300.0, 800.0), &one), None); // its top is below the edge
    assert_eq!(place(at(100.0, -30.0, 1300.0, 800.0), &one), None); // and here above it
    assert_eq!(place(at(100.0, 60.0, 1300.0, 800.0), &[]), None);
    assert_eq!(place(at(f64::NAN, 60.0, 1300.0, 800.0), &one), None);
  }

  #[test]
  fn it_is_never_smaller_than_the_minimum_or_bigger_than_the_screen() {
    let one = screens(&[LAPTOP]);
    let size = |s: Spot| place(s, &one).map(|(s, _)| (s.width, s.height)).unwrap();
    assert_eq!(size(at(0.0, 30.0, 400.0, 300.0)), (1024.0, 600.0));
    assert_eq!(size(at(0.0, 30.0, 2400.0, 1300.0)), (1512.0, 982.0));
  }

  /// How much of the window is on the screen, across and down.
  fn on_screen(w: Spot, s: Spot) -> (f64, f64) {
    ((w.x + w.width).min(s.x + s.width) - w.x.max(s.x), (w.y + w.height).min(s.y + s.height) - w.y.max(s.y))
  }

  #[test]
  fn a_window_that_has_to_shrink_is_moved_onto_the_screen() {
    let one = screens(&[LAPTOP]);
    let opens = |s: Spot| place(s, &one).unwrap().0;
    // Only the right end of it was on the laptop, and that is the end that goes.
    assert_eq!(opens(at(-1700.0, 60.0, 1900.0, 900.0)), at(0.0, 60.0, 1512.0, 900.0));
    assert_eq!(opens(at(-2200.0, 60.0, 2400.0, 900.0)), at(0.0, 60.0, 1512.0, 900.0));
    assert_eq!(opens(at(300.0, 60.0, 2400.0, 900.0)), at(0.0, 60.0, 1512.0, 900.0));
    // Taller than the screen. Its place across stays.
    assert_eq!(opens(at(100.0, 500.0, 1300.0, 1400.0)), at(100.0, 0.0, 1300.0, 982.0));
    // It has to grow, at the edge.
    assert_eq!(opens(at(1380.0, 940.0, 400.0, 300.0)), at(488.0, 382.0, 1024.0, 600.0));
    // Nothing about its size changes, so it hangs over the edge as it was left.
    let over = at(-900.0, 500.0, 1100.0, 900.0);
    assert_eq!(opens(over), over);
    // On a screen that doesn't start at zero.
    let desk = screens(&[LAPTOP, DESK]);
    assert_eq!(place(at(-3000.0, -200.0, 2700.0, 1500.0), &desk), Some((at(-2560.0, -300.0, 2560.0, 1440.0), 1)));
  }

  #[test]
  fn on_a_screen_smaller_than_the_smallest_window_its_corner_is_there_to_take_hold_of() {
    let small = at(200.0, 100.0, 800.0, 500.0);
    let one = screens(&[small]);
    for saved in [at(-900.0, 300.0, 1300.0, 900.0), at(250.0, 140.0, 1024.0, 600.0), at(850.0, 550.0, 700.0, 400.0)] {
      assert_eq!(place(saved, &one), Some((at(200.0, 100.0, 1024.0, 600.0), 0)), "{saved:?}");
    }
  }

  #[test]
  fn wherever_it_was_saved_enough_of_it_is_on_a_screen() {
    let sizes = [300.0, 1024.0, 1100.0, 1512.0, 1900.0, 2600.0, 5000.0];
    let small = at(1512.0, 100.0, 800.0, 500.0);
    for spots in [vec![LAPTOP], vec![LAPTOP, DESK], vec![LAPTOP, small]] {
      let there = screens(&spots);
      for (x, y) in (-60..60).flat_map(|x| (-20..30).map(move |y| (x as f64 * 100.0, y as f64 * 60.0))) {
        for (width, height) in sizes.iter().flat_map(|w| sizes.iter().map(move |h| (*w, *h))) {
          let Some((opens, on)) = place(at(x, y, width, height), &there) else { continue };
          let (across, down) = on_screen(opens, spots[on]);
          assert!(across >= HOLD_WIDTH && down >= HOLD_HEIGHT && opens.y >= spots[on].y, "{:?} opens at {opens:?}", (x, y, width, height));
        }
      }
    }
  }

  #[test]
  fn full_screen_and_maximized_keep_the_size_from_before() {
    let normal = at(10.0, 40.0, 1300.0, 800.0);
    let whole = at(0.0, 0.0, 1512.0, 982.0);
    let first = seen(Saved { light: true, ..Saved::default() }, normal, false, false, false);
    assert_eq!(first, Saved { spot: Some(normal), maximized: false, light: true });
    assert_eq!(seen(first, whole, false, true, false), first);
    assert_eq!(seen(first, at(-32000.0, -32000.0, 160.0, 30.0), false, false, true), first);
    let big = seen(first, whole, true, false, false);
    assert_eq!((big.spot, big.maximized), (Some(normal), true));
    assert!(!seen(big, normal, false, false, false).maximized);
  }

  #[test]
  fn it_is_read_back_as_written_and_a_broken_file_is_no_file() {
    let dir = std::env::temp_dir().join(format!("fundaos-window-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let file = dir.join("window.json");
    assert_eq!(read(&file), Saved::default());
    let saved = Saved { spot: Some(at(-20.5, 40.0, 1300.0, 800.0)), maximized: true, light: true };
    write(&file, &saved).unwrap();
    assert_eq!(read(&file), saved);
    std::fs::write(&file, "{\"spot\": 3").unwrap();
    assert_eq!(read(&file), Saved::default());
    // From a version that kept less.
    std::fs::write(&file, "{\"light\": true}").unwrap();
    assert_eq!(read(&file), Saved { light: true, ..Saved::default() });
    let _ = std::fs::remove_dir_all(&dir);
  }
}
