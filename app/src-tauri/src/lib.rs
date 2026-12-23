mod pty;
mod repo;
mod server;
mod tools;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_opener::init())
    .manage(pty::Terminals::default())
    .manage(server::LocalServer::default())
    .invoke_handler(tauri::generate_handler![
      pty::pty_spawn,
      pty::pty_write,
      pty::pty_resize,
      pty::pty_kill,
      repo::repo_head,
      repo::repo_changes,
      tools::tools_installed,
      server::local_server,
      server::local_server_choose,
      server::local_server_keys
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|app, event| {
      if let tauri::RunEvent::Exit = event {
        pty::kill_all(&app.state::<pty::Terminals>());
        server::stop_now(&app.state::<server::LocalServer>());
      }
    });
}
