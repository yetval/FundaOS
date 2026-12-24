//! Terminal sessions for the Terminal panel.
//!
//! Each session runs the user's login shell inside a pseudo-terminal and
//! streams its output to the webview over a Tauri channel.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use tauri::State;
use tauri::ipc::Channel;

struct Session {
  master: Box<dyn MasterPty + Send>,
  writer: Box<dyn Write + Send>,
  child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct Terminals {
  next_id: AtomicU32,
  sessions: Mutex<HashMap<u32, Session>>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum PtyEvent {
  Output(String),
  Exit(Option<u32>),
}

/// Expands a leading `~` to the home folder, the way a shell would.
pub(crate) fn expand_tilde(path: &str) -> String {
  if path == "~" {
    return home_dir().unwrap_or_else(|| path.to_string());
  }
  if let Some(rest) = path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
    if let Some(home) = home_dir() {
      return std::path::Path::new(&home).join(rest).to_string_lossy().into_owned();
    }
  }
  path.to_string()
}

pub(crate) fn home_dir() -> Option<String> {
  std::env::var("HOME").ok().or_else(|| std::env::var("USERPROFILE").ok())
}

/// The PATH terminals start with. On Windows that is the one new windows get, so it has what was just installed.
/// `~/.local/bin` comes last: several agents install into it and leave it to the founder to add it.
pub(crate) fn start_path() -> OsString {
  let own = CommandBuilder::new("").get_env("PATH").map(OsString::from).unwrap_or_default();
  let Some(bin) = home_dir().map(|h| std::path::Path::new(&h).join(".local").join("bin")) else { return own };
  let mut dirs: Vec<_> = std::env::split_paths(&own).collect();
  if !dirs.contains(&bin) {
    dirs.push(bin);
  }
  std::env::join_paths(dirs).unwrap_or(own)
}

fn shell_command() -> CommandBuilder {
  #[cfg(windows)]
  {
    let mut cmd = CommandBuilder::new("powershell.exe");
    cmd.arg("-NoLogo");
    cmd
  }
  #[cfg(not(windows))]
  {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| {
      if cfg!(target_os = "macos") { "/bin/zsh".into() } else { "/bin/bash".into() }
    });
    let mut cmd = CommandBuilder::new(shell);
    // A login shell loads the user's profile, so tools installed there are on PATH.
    cmd.arg("-l");
    cmd
  }
}

/// A terminal that is still starting its shell keeps only the first 1,024 bytes of a typed line on macOS.
#[cfg(unix)]
const TYPED_LIMIT: usize = 500;

/// What to type so the shell runs `command`. A long one goes through a private file that deletes itself.
#[cfg(unix)]
fn typed_command(command: &str, id: u32) -> std::io::Result<String> {
  use std::os::unix::fs::OpenOptionsExt;
  if command.len() <= TYPED_LIMIT {
    return Ok(format!("{command}\r"));
  }
  let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
  let path = std::env::temp_dir().join(format!("fundaos-{}-{id}-{nanos}.sh", std::process::id()));
  let quoted = format!("'{}'", path.to_string_lossy().replace('\'', "'\\''"));
  let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path)?;
  file.write_all(format!("command rm -f {quoted}\n{command}\n").as_bytes())?;
  Ok(format!("source {quoted}\r"))
}

#[cfg(not(unix))]
fn typed_command(command: &str, _id: u32) -> std::io::Result<String> {
  Ok(format!("{command}\r"))
}

#[tauri::command]
pub fn pty_spawn(
  state: State<'_, Terminals>,
  cols: u16,
  rows: u16,
  cwd: Option<String>,
  command: Option<String>,
  on_event: Channel<PtyEvent>,
) -> Result<u32, String> {
  let pair = native_pty_system()
    .openpty(PtySize { rows: rows.max(2), cols: cols.max(2), pixel_width: 0, pixel_height: 0 })
    .map_err(|e| e.to_string())?;

  let mut cmd = shell_command();
  cmd.env("TERM", "xterm-256color");
  cmd.env("COLORTERM", "truecolor");
  cmd.env("TERM_PROGRAM", "FundaOS");
  cmd.env("PATH", start_path());
  match cwd.map(|d| expand_tilde(d.trim())).filter(|d| !d.is_empty()) {
    Some(dir) if std::path::Path::new(&dir).is_dir() => cmd.cwd(dir),
    // A folder was asked for but is not there: fail loudly instead of running in the wrong place.
    Some(dir) => return Err(format!("Folder not found: {dir}")),
    None => {
      if let Some(home) = home_dir() {
        cmd.cwd(home);
      }
    }
  }

  let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
  drop(pair.slave);
  let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
  let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;

  let id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
  if let Some(command) = command.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
    let typed = typed_command(command, id).map_err(|e| e.to_string())?;
    writer.write_all(typed.as_bytes()).and_then(|()| writer.flush()).map_err(|e| e.to_string())?;
  }
  state
    .sessions
    .lock()
    .map_err(|e| e.to_string())?
    .insert(id, Session { master: pair.master, writer, child });

  std::thread::spawn(move || {
    let mut buf = [0u8; 8192];
    let mut pending: Vec<u8> = Vec::new();
    loop {
      match reader.read(&mut buf) {
        Ok(0) | Err(_) => break,
        Ok(n) => {
          pending.extend_from_slice(&buf[..n]);
          // Only send complete UTF-8 sequences; keep a split character for the next read.
          let valid = match std::str::from_utf8(&pending) {
            Ok(_) => pending.len(),
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => pending.len(),
          };
          if valid > 0 {
            let text = String::from_utf8_lossy(&pending[..valid]).into_owned();
            pending.drain(..valid);
            if on_event.send(PtyEvent::Output(text)).is_err() {
              break;
            }
          }
        }
      }
    }
    let _ = on_event.send(PtyEvent::Exit(None));
  });

  Ok(id)
}

#[tauri::command]
pub fn pty_write(state: State<'_, Terminals>, id: u32, data: String) -> Result<(), String> {
  let mut sessions = state.sessions.lock().map_err(|e| e.to_string())?;
  let session = sessions.get_mut(&id).ok_or("terminal is closed")?;
  session.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
  session.writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(state: State<'_, Terminals>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
  let sessions = state.sessions.lock().map_err(|e| e.to_string())?;
  let session = sessions.get(&id).ok_or("terminal is closed")?;
  session
    .master
    .resize(PtySize { rows: rows.max(2), cols: cols.max(2), pixel_width: 0, pixel_height: 0 })
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_kill(state: State<'_, Terminals>, id: u32) -> Result<(), String> {
  let session = state.sessions.lock().map_err(|e| e.to_string())?.remove(&id);
  if let Some(mut session) = session {
    let _ = session.child.kill();
    let _ = session.child.wait();
  }
  Ok(())
}

pub fn kill_all(state: &Terminals) {
  if let Ok(mut sessions) = state.sessions.lock() {
    for (_, mut session) in sessions.drain() {
      let _ = session.child.kill();
    }
  }
}

#[cfg(test)]
mod tests {
  #[test]
  fn expands_tilde() {
    let home = super::home_dir().expect("home dir");
    let expected = std::path::Path::new(&home).join("code/app").to_string_lossy().into_owned();
    assert_eq!(super::expand_tilde("~/code/app"), expected);
    assert_eq!(super::expand_tilde("/abs/path"), "/abs/path");
  }

  use super::*;

  /// Types into a new terminal and returns what it shows, up to `until`.
  fn typed_into_a_terminal(typed: &str, until: &str) -> String {
    let pair = native_pty_system()
      .openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 })
      .unwrap();
    let mut child = pair.slave.spawn_command(shell_command()).unwrap();
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().unwrap();
    let mut writer = pair.master.take_writer().unwrap();
    writer.write_all(typed.as_bytes()).unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
      let mut buf = [0u8; 4096];
      while let Ok(n) = reader.read(&mut buf) {
        if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
          break;
        }
      }
    });
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
    let mut out = String::new();
    while !out.contains(until) && std::time::Instant::now() < deadline {
      let Ok(bytes) = rx.recv_timeout(std::time::Duration::from_secs(1)) else { continue };
      let text = String::from_utf8_lossy(&bytes).into_owned();
      // Windows waits until the terminal says where the cursor is. In the app, xterm.js answers that.
      if text.contains("\u{1b}[6n") {
        writer.write_all(b"\x1b[1;1R").unwrap();
      }
      out.push_str(&text);
    }
    let _ = child.kill();
    out
  }

  #[test]
  fn shell_runs_a_command_in_a_pty() {
    // The sum shows that the shell ran it, and didn't only echo what was typed.
    let out = typed_into_a_terminal("echo pty-$((40+2))\r", "pty-42");
    assert!(out.contains("pty-42"), "output was: {out}");
  }

  #[test]
  #[cfg(unix)]
  fn runs_a_command_longer_than_a_typed_line() {
    let typed = typed_command(&format!("printf %s '{}' | wc -c; echo pty-$((40+2))", "x".repeat(3000)), 0).unwrap();
    assert!(typed.len() < TYPED_LIMIT);
    let out = typed_into_a_terminal(&typed, "pty-42");
    assert!(out.contains("3000"), "output was: {out}");
    let file = typed.trim().trim_start_matches("source '").trim_end_matches('\'');
    assert!(!std::path::Path::new(file).exists());
  }

  #[test]
  #[cfg(windows)]
  fn runs_a_command_as_long_as_a_bug_report() {
    let typed = typed_command(&format!("echo \"pty-$('{}'.Length + 2)\"", "x".repeat(4000)), 0).unwrap();
    let out = typed_into_a_terminal(&typed, "pty-4002");
    assert!(out.contains("pty-4002"), "output was: {out}");
  }
}
