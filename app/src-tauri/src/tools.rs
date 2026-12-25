//! What is installed on this computer: which coding agents, and which skills Claude Code and the others have.
//!
//! Read-only. Installing happens in a terminal the founder can see.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::pty;

const TIMEOUT: Duration = Duration::from_secs(12);

#[derive(Debug, Default, Serialize)]
pub struct Installed {
  /// The programs that were asked for and are there.
  programs: Vec<String>,
  /// Claude Code's skills, by the id it uses ("stripe@claude-plugins-official"). None when it couldn't say.
  skills: Option<Vec<String>>,
  /// The skills in ~/.agents/skills, the folder every other agent reads.
  shared: Vec<SharedSkill>,
}

#[derive(Debug, PartialEq, Serialize)]
struct SharedSkill {
  name: String,
  /// The GitHub repository it was installed from ("anthropics/skills"). None for one that was put there by hand.
  from: Option<String>,
}

/// Runs a program to the end, but never for longer than TIMEOUT, and returns what it printed.
fn output(cmd: Command) -> Option<String> {
  let deadline = Instant::now() + TIMEOUT;
  let (mut child, printed) = run(cmd, None)?;
  let text = printed.recv_timeout(TIMEOUT).ok();
  while text.is_some() && Instant::now() < deadline {
    if let Ok(Some(status)) = child.try_wait() {
      return text.filter(|_| status.success());
    }
    std::thread::sleep(Duration::from_millis(20));
  }
  let _ = child.kill();
  let _ = child.wait();
  None
}

/// What a program printed before a line that says `end`. It doesn't wait for more: something a shell's profile left
/// running can hold on to the output for as long as it likes.
fn output_until(cmd: Command, end: &'static str) -> Option<String> {
  let (mut child, printed) = run(cmd, Some(end))?;
  let text = printed.recv_timeout(TIMEOUT).ok();
  if text.is_none() {
    let _ = child.kill();
  }
  std::thread::spawn(move || child.wait());
  text
}

/// Starts a program. What it prints arrives once, when it closes its output or prints the line `end`.
fn run(mut cmd: Command, end: Option<&'static str>) -> Option<(Child, Receiver<String>)> {
  use std::io::{BufRead, BufReader};
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
  }
  let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
  let mut lines = BufReader::new(child.stdout.take()?);
  let (tx, rx) = channel();
  std::thread::spawn(move || {
    let mut bytes = Vec::new();
    loop {
      let from = bytes.len();
      let last = !matches!(lines.read_until(b'\n', &mut bytes), Ok(1..));
      let ended = end.is_some_and(|end| bytes[from..].trim_ascii() == end.as_bytes());
      if ended || (last && end.is_none()) {
        let _ = tx.send(String::from_utf8_lossy(&bytes).into_owned());
      }
      if ended || last {
        return;
      }
    }
  });
  Some((child, rx))
}

const END: &str = "fundaos-that-was-all";

/// Where the terminal looks for programs. An app opened from the Dock doesn't get the founder's own PATH.
fn search_path() -> OsString {
  let own = pty::start_path();
  if cfg!(windows) {
    return own;
  }
  let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
  let mut cmd = Command::new(shell);
  cmd.args(["-l", "-i", "-c", &format!("env; echo {END}")]).env("PATH", &own);
  output_until(cmd, END).and_then(|text| path_in(&text)).map_or(own, OsString::from)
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

/// The skills in a home folder's .agents, and where the `skills` program wrote down that each came from.
fn shared_skills(home: &Path) -> Vec<SharedSkill> {
  let agents = home.join(".agents");
  let state = std::env::var_os("XDG_STATE_HOME").filter(|d| !d.is_empty()).map(|d| Path::new(&d).join("skills"));
  let lock: serde_json::Value = std::iter::once(agents.clone())
    .chain(state)
    .find_map(|dir| serde_json::from_str(&std::fs::read_to_string(dir.join(".skill-lock.json")).ok()?).ok())
    .unwrap_or_default();
  let Ok(entries) = std::fs::read_dir(agents.join("skills")) else { return Vec::new() };
  let mut found: Vec<_> = entries
    .flatten()
    .filter(|e| e.path().join("SKILL.md").is_file())
    .filter_map(|e| e.file_name().into_string().ok())
    .map(|name| SharedSkill { from: lock["skills"][&name]["source"].as_str().map(str::to_string), name })
    .collect();
  found.sort_by(|a, b| a.name.cmp(&b.name));
  found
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
  let shared = pty::home_dir().map(|h| shared_skills(Path::new(&h))).unwrap_or_default();
  Installed { programs, skills, shared }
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

  #[test]
  fn shared_skills_say_where_they_came_from() {
    let home = std::env::temp_dir().join(format!("fundaos-skills-{}", std::process::id()));
    let skills = home.join(".agents").join("skills");
    for name in ["pdf", "mine", "empty"] {
      std::fs::create_dir_all(skills.join(name)).unwrap();
    }
    assert!(shared_skills(&home).is_empty()); // a folder without a SKILL.md isn't a skill
    for name in ["pdf", "mine"] {
      std::fs::write(skills.join(name).join("SKILL.md"), "x").unwrap();
    }
    let lock = r#"{"version":3,"skills":{"pdf":{"source":"anthropics/skills"},"gone":{"source":"a/b"}}}"#;
    std::fs::write(home.join(".agents").join(".skill-lock.json"), lock).unwrap();
    let found = shared_skills(&home);
    std::fs::remove_dir_all(&home).unwrap();
    let skill = |name: &str, from: Option<&str>| SharedSkill { name: name.into(), from: from.map(Into::into) };
    assert_eq!(found, [skill("mine", None), skill("pdf", Some("anthropics/skills"))]);
    assert!(shared_skills(&home).is_empty());
  }

  #[test]
  fn terminals_find_what_installs_into_local_bin() {
    let path = pty::start_path();
    assert!(std::env::split_paths(&path).any(|d| d.ends_with(".local/bin")));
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

  #[cfg(unix)]
  #[test]
  fn a_profile_that_leaves_something_running_doesnt_hold_it_up() {
    let start = Instant::now();
    let mut cmd = Command::new("sh");
    cmd.args(["-c", &format!("sleep 30 & echo Welcome; echo PATH=/x; echo {END}")]);
    assert_eq!(output_until(cmd, END).and_then(|text| path_in(&text)).as_deref(), Some("/x"));
    assert!(start.elapsed() < TIMEOUT / 2);
    // One that ends without saying so says nothing.
    let mut cmd = Command::new("sh");
    cmd.args(["-c", "echo PATH=/x; exit 1"]);
    assert_eq!(output_until(cmd, END), None);
  }
}
