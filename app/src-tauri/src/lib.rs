mod one_copy;
mod pty;
mod quit;
mod repo;
mod server;
mod tools;
mod window;
#[cfg(target_os = "macos")]
mod zoom;

use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, Url, Wry};

/// Whether the window can go to this address. A page from the internet must never take the app's place, because there
/// is no way back. A link dropped on the window would do that.
fn is_the_app(url: &Url, dev: Option<&Url>) -> bool {
  match url.scheme() {
    "tauri" => true,
    "about" => url.as_str() == "about:blank",
    // How the app's own files are reached on Windows.
    "http" | "https" if url.host_str() == Some("tauri.localhost") => url.port().is_none(),
    _ => dev.is_some_and(|dev| dev.origin() == url.origin()),
  }
}

/// What has to be there before the window is.
fn first() -> tauri::plugin::TauriPlugin<Wry> {
  // Tauri has plugins of its own, and one with the same name as theirs is left out without a word.
  tauri::plugin::Builder::new("fundaos")
    .setup(|app, _| {
      app.manage(OnlyCopy(open_once(app)));
      Ok(())
    })
    .on_navigation(|webview, url| {
      let dev = webview.config().build.dev_url.clone().filter(|_| tauri::is_dev());
      // Going from screen to screen is no navigation. What is left is the first load, and drawing the whole page anew.
      is_the_app(url, dev.as_ref()) && (tauri::is_dev() || quit::may_reload(webview.app_handle()))
    })
    .on_page_load(|webview, page| {
      if page.event() == PageLoadEvent::Started {
        webview.state::<pty::Terminals>().end_all_soon();
        webview.state::<quit::Quit>().start_over();
        webview.state::<quit::Reload>().0.forget();
      }
    })
    .build()
}

struct OnlyCopy(Option<one_copy::OnlyCopy>);

/// Closes this copy of the app when another is open. While developing, both can be.
fn open_once(app: &AppHandle) -> Option<one_copy::OnlyCopy> {
  if tauri::is_dev() {
    return None;
  }
  // A folder that can't be used is for the server to report. It says why in the window.
  let copy = match one_copy::only_copy(&app.path().app_data_dir().ok()?).ok()? {
    Some(copy) => copy,
    None => std::process::exit(0),
  };
  let app = app.clone();
  copy.listen(move || quit::show_window(&app)).ok()?;
  Some(copy)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default()
    .manage(pty::Terminals::default())
    .manage(server::LocalServer::default())
    .manage(quit::Quit::default())
    .manage(quit::Reload::default())
    .manage(window::Kept::default())
    .plugin(first())
    .plugin(tauri_plugin_opener::init())
    .plugin(tauri_plugin_dialog::init()) // only for repo_pick: the page has no permission to use it by itself
    .invoke_handler(tauri::generate_handler![
      pty::pty_spawn,
      pty::pty_write,
      pty::pty_resize,
      pty::pty_kill,
      pty::pty_busy,
      quit::quit_answer,
      quit::quit_held,
      quit::terminals_working,
      quit::reload_answer,
      window::window_theme,
      repo::repo_look,
      repo::repo_pick,
      repo::repo_head,
      repo::repo_changes,
      repo::repo_work,
      repo::repo_picked,
      tools::tools_installed,
      server::local_server,
      server::local_server_choose,
      server::local_server_keys,
      server::local_server_restore,
      server::local_server_folder
    ])
    .on_window_event(|window, event| match event {
      tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => window::note(window),
      tauri::WindowEvent::Focused(false) => window::save(window.app_handle()),
      tauri::WindowEvent::CloseRequested { api, .. } => {
        window::save(window.app_handle());
        if !quit::may_quit(window.app_handle()) {
          api.prevent_close();
        }
      }
      _ => {}
    })
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      window::open(app.handle())?;
      Ok(())
    });
  #[cfg(target_os = "macos")]
  let builder = builder.menu(quit::menu).on_menu_event(|app, event| {
    zoom::chosen(app, event.id().as_ref());
    if event.id() == "quit" && quit::may_quit(app) {
      app.exit(0);
    }
  });
  builder
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|app, event| {
      if let tauri::RunEvent::Exit = event {
        window::save(app);
        if let Some(copy) = &app.state::<OnlyCopy>().0 {
          copy.close();
        }
        app.state::<pty::Terminals>().end_all();
        server::stop_now(&app.state::<server::LocalServer>());
      }
    });
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn only_the_app_opens_in_the_window() {
    let url = |s: &str| Url::parse(s).unwrap();
    let dev = url("http://localhost:1420");
    for own in ["tauri://localhost/#/inbox", "http://tauri.localhost/", "about:blank"] {
      assert!(is_the_app(&url(own), None), "{own}");
    }
    assert!(is_the_app(&url("http://localhost:1420/src/main.tsx"), Some(&dev)));
    for other in [
      "https://example.com/",
      "http://localhost:1420/",
      "http://tauri.localhost.example.com/",
      "http://tauri.localhost:8080/",
      "file:///etc/passwd",
      "data:text/html,hi",
      "blob:https://example.com/1",
    ] {
      assert!(!is_the_app(&url(other), None), "{other}");
    }
    assert!(!is_the_app(&url("http://localhost:8000/"), Some(&dev)));
  }
}
