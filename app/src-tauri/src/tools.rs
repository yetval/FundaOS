//! What is installed on this computer: which coding agents, and which skills Claude Code has.
//!
//! Read-only. Installing happens in a terminal the founder can see.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;

const TIMEOUT: Duration = Duration::from_secs(12);

#[derive(Debug, Default, Serialize)]
pub struct Installed {
  /// The programs that were asked for and are there.
  programs: Vec<String>,
  /// Skills, by the id Claude Code uses ("stripe@claude-plugins-official"). None when Claude Code couldn't say.
  skills: Option<Vec<String>>,
}

/// Runs a program to the end, but never for longer than TIMEOUT, and returns what it printed.
fn output(mut cmd: Command) -> Option<String> {
  use std::io::Read;
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
  }
  let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
  let mut stdout = child.stdout.take()?;
  let (tx, rx) = std::sync::mpsc::channel();
  std::thread::spawn(move || {
    let mut bytes = Vec::new();
    let _ = stdout.read_to_end(&mut bytes);
    let _ = tx.send(bytes);
  });
  let deadline = Instant::now() + TIMEOUT;
  let bytes = rx.recv_timeout(TIMEOUT).ok();
  while bytes.is_some() && Instant::now() < deadline {
    if let Ok(Some(status)) = child.try_wait() {
      return status.success().then(|| String::from_utf8_lossy(&bytes.unwrap_or_default()).into_owned());
    }
    std::thread::sleep(Duration::from_millis(20));
  }
  let _ = child.kill();
  let _ = child.wait();
  None
}

/// Where the terminal looks for programs. An app opened from the Dock doesn't get the founder's own PATH.
fn search_path() -> OsString {
  let own = std::env::var_os("PATH").unwrap_or_default();
  if cfg!(windows) {
    return own;
  }
  let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
  let mut cmd = Command::new(shell);
  cmd.args(["-l", "-i", "-c", "env"]);
  output(cmd).and_then(|text| path_in(&text)).map_or(own, OsString::from)
}

/// The last PATH in what `env` printed. A profile can print things of its own before it.
fn path_in(env: &str) -> Option<String> {
  env.lines().rev().find_map(|l| l.strip_prefix("PATH=")).filter(|p| !p.is_empty()).map(str::to_string)
}

fn find(name: &str, path: &OsString) -> Option<PathBuf> {
  let endings: &[&str] = if cfg!(windows) { &[".cmd", ".exe"] } else { &[""] };
  std::env::split_paths(path).flat_map(|dir| endings.iter().map(move |e| dir.join(format!("{name}{e}")))).find(|p| is_program(p))
}

#[cfg(unix)]
fn is_program(path: &Path) -> bool {
  use std::os::unix::fs::PermissionsExt;
  path.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn is_program(path: &Path) -> bool {
  path.is_file()
}

/// The ids in `claude plugin list --json`.
fn skill_ids(json: &str) -> Option<Vec<String>> {
  let list: serde_json::Value = serde_json::from_str(json).ok()?;
  let ids = list.as_array()?.iter().filter_map(|p| p.get("id")?.as_str().map(str::to_string));
  Some(ids.collect())
}

#[tauri::command(async)]
pub fn tools_installed(names: Vec<String>) -> Installed {
  let path = search_path();
  // The names come from the webview, so make sure each is a plain name and not a path.
  let plain = |n: &String| !n.is_empty() && n.len() <= 40 && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
  let programs = names.into_iter().filter(plain).filter(|n| find(n, &path).is_some()).collect();
  let skills = find("claude", &path).and_then(|claude| {
    let mut cmd = Command::new(claude);
    cmd.args(["plugin", "list", "--json"]).env("PATH", &path);
    output(cmd).and_then(|text| skill_ids(&text))
  });
  Installed { programs, skills }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn the_path_is_found_after_whatever_a_profile_prints() {
    assert_eq!(path_in("Welcome!\nPATH=/old\nHOME=/x\nPATH=/a:/b\n").as_deref(), Some("/a:/b"));
    assert_eq!(path_in("HOME=/x\n"), None);
  }

  #[test]
  fn skills_are_read_by_id_and_anything_else_is_unknown() {
    let ids = skill_ids(r#"[{"id":"stripe@claude-plugins-official","enabled":true},{"version":"1"}]"#);
    assert_eq!(ids, Some(vec!["stripe@claude-plugins-official".to_string()]));
    assert_eq!(skill_ids("[]"), Some(vec![]));
    assert_eq!(skill_ids("Unknown command"), None);
  }

  #[cfg(unix)]
  #[test]
  fn programs_are_found_and_paths_are_refused() {
    let found = tools_installed(vec!["sh".into(), "surely-not-a-program".into(), "../bin/sh".into(), "/bin/sh".into()]);
    assert_eq!(found.programs, ["sh"]);
  }

  #[cfg(unix)]
  #[test]
  fn a_failing_program_says_nothing() {
    let mut cmd = Command::new("sh");
    cmd.args(["-c", "echo x; exit 3"]);
    assert_eq!(output(cmd), None);
  }
}
