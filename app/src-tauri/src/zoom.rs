//! Zoom In, Zoom Out and Actual Size in the View menu. The page changes the size and remembers it (src/lib/zoom.ts).

use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
use tauri::{AppHandle, Emitter, Wry};

/// Each item's id, name and keys, and the step the page is told.
const ITEMS: [(&str, &str, &str, &str); 3] = [
  ("zoom-in", "Zoom In", "CmdOrCtrl+=", "in"),
  ("zoom-out", "Zoom Out", "CmdOrCtrl+-", "out"),
  ("zoom-reset", "Actual Size", "CmdOrCtrl+0", "reset"),
];

/// The step an item of the menu stands for, or none when it isn't one of these.
fn step(id: &str) -> Option<&'static str> {
  ITEMS.iter().find(|item| item.0 == id).map(|item| item.3)
}

/// Puts them on top of the View menu that macOS apps have.
pub fn add_to(app: &AppHandle, menu: &Menu<Wry>) -> tauri::Result<()> {
  for item in menu.items()? {
    let MenuItemKind::Submenu(view) = item else { continue };
    if view.text()? != "View" {
      continue;
    }
    for (at, (id, name, keys, _)) in ITEMS.iter().enumerate() {
      view.insert(&MenuItem::with_id(app, *id, *name, true, Some(*keys))?, at)?;
    }
    view.insert(&PredefinedMenuItem::separator(app)?, ITEMS.len())?;
  }
  Ok(())
}

/// Tells the page about a click on one of them.
pub fn chosen(app: &AppHandle, id: &str) {
  if let Some(step) = step(id) {
    let _ = app.emit("zoom", step);
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn each_item_says_its_step() {
    assert_eq!(step("zoom-in"), Some("in"));
    assert_eq!(step("zoom-out"), Some("out"));
    assert_eq!(step("zoom-reset"), Some("reset"));
    assert_eq!(step("quit"), None);
  }
}
