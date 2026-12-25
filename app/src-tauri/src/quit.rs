//! Asks before quitting while something still runs in a terminal, because quitting stops it, or while a reply the
//! founder sent waits out its time to undo, because then it wouldn't go out. Drawing the page anew, which the system's
//! own menu offers, stops what runs too. A reply is kept through that, and goes out after it.
//!
//! The question is shown by the page (src/lib/quit.ts). Asking twice quits, so a page that doesn't answer can't
//! keep the app open.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::pty::Terminals;

#[derive(Default)]
pub struct Quit {
  asked: AtomicBool,
  /// Who the replies that haven't gone out yet are for.
  held: Mutex<Vec<String>>,
}

/// What quitting would stop.
#[derive(Clone, Serialize)]
struct Question {
  working: usize,
  held: Vec<String>,
}

impl Quit {
  /// What to ask before quitting with this many programs running. None when nothing would be lost, or it was asked already.
  fn asks(&self, working: usize) -> Option<Question> {
    let held = self.held.lock().map(|h| h.clone()).unwrap_or_default();
    ((working > 0 || !held.is_empty()) && !self.asked.swap(true, Ordering::Relaxed)).then_some(Question { working, held })
  }

  fn hold(&self, names: Vec<String>) {
    if let Ok(mut held) = self.held.lock() {
      *held = names;
    }
  }

  /// The page is gone. The next one says again what it holds.
  pub fn start_over(&self) {
    self.forget();
    self.hold(Vec::new());
  }

  /// The question is no longer on screen.
  pub fn forget(&self) {
    self.asked.store(false, Ordering::Relaxed);
  }
}

/// True when the app can close now. Otherwise the page shows the question.
pub fn may_quit(app: &AppHandle) -> bool {
  let working = app.state::<Terminals>().working();
  let Some(question) = app.state::<Quit>().asks(working) else { return true };
  if app.emit("quit-asked", question).is_err() {
    return true;
  }
  show_window(app);
  false
}

/// The same, for the page being drawn anew.
#[derive(Default)]
pub struct Reload(pub Quit);

/// True when the page can be drawn anew now. Otherwise the page shows the question.
pub fn may_reload(app: &AppHandle) -> bool {
  let working = app.state::<Terminals>().working();
  if app.state::<Reload>().0.asks(working).is_none() {
    return true;
  }
  // The window is in the middle of asking, so the page hears of it right after.
  let app = app.clone();
  std::thread::spawn(move || app.emit("reload-asked", working));
  false
}

/// For what the founder starts in the app that ends with a new page, such as opening another company. It asks first.
#[tauri::command]
pub fn terminals_working(terminals: tauri::State<'_, Terminals>) -> usize {
  terminals.working()
}

/// With `reload`, the next new page isn't asked about.
#[tauri::command]
pub fn reload_answer(app: AppHandle, reload: bool) {
  app.state::<Reload>().0.asked.store(reload, Ordering::Relaxed);
}

/// Brings the window to the front.
pub fn show_window(app: &AppHandle) {
  if let Some(window) = app.get_webview_window("main") {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
  }
}

/// The page says whose replies wait, each time that changes. Asking it while quitting could come too late.
#[tauri::command]
pub fn quit_held(app: AppHandle, names: Vec<String>) {
  app.state::<Quit>().hold(names);
}

#[tauri::command]
pub fn quit_answer(app: AppHandle, quit: bool) {
  app.state::<Quit>().forget();
  if quit {
    app.exit(0);
  }
}

/// The usual menu, but its Quit asks first. The one macOS provides ends the app at once.
#[cfg(target_os = "macos")]
pub fn menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
  use tauri::menu::{Menu, MenuItem};
  let menu = Menu::default(app)?;
  let first = menu.items()?.into_iter().next();
  if let Some(own) = first.as_ref().and_then(|item| item.as_submenu()) {
    if let Some(last) = own.items()?.len().checked_sub(1) {
      own.remove_at(last)?;
    }
    let name = &app.package_info().name;
    own.append(&MenuItem::with_id(app, "quit", format!("Quit {name}"), true, Some("CmdOrCtrl+Q"))?)?;
  }
  crate::zoom::add_to(app, &menu)?;
  Ok(menu)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn asks_once_and_only_when_something_runs() {
    let quit = Quit::default();
    assert!(quit.asks(0).is_none());
    assert!(quit.asks(2).is_some());
    // Closing again means it, also when the page never showed the question.
    assert!(quit.asks(2).is_none());
    quit.forget();
    assert!(quit.asks(1).is_some());
  }

  #[test]
  fn a_reply_that_waits_is_asked_about_until_it_is_gone() {
    let quit = Quit::default();
    quit.hold(vec!["Priya".into()]);
    let question = serde_json::to_value(quit.asks(0).unwrap()).unwrap();
    assert_eq!(question, serde_json::json!({ "working": 0, "held": ["Priya"] }));
    assert!(quit.asks(0).is_none());
    quit.forget();
    quit.hold(Vec::new());
    assert!(quit.asks(0).is_none());
    quit.hold(vec!["Priya".into()]);
    quit.start_over(); // the page was loaded again
    assert!(quit.asks(0).is_none());
  }

  #[test]
  fn a_reload_that_was_agreed_to_is_not_asked_about_again_until_the_page_is_new() {
    let Reload(reload) = Reload::default();
    reload.asked.store(true, Ordering::Relaxed); // what reload_answer does
    assert!(reload.asks(1).is_none() && reload.asks(1).is_none());
    reload.forget(); // the new page has started
    assert!(reload.asks(1).is_some());
  }
}
