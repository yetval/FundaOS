//! Reads what changed in the founder's repo, so a finished fix can feed the reply to the customer.
//!
//! Read-only: these commands never write to the repo.

use std::process::Command;

use serde::Serialize;

use crate::pty::expand_tilde;

/// Enough for a focused bug fix; anything longer is cut.
const DIFF_LIMIT: usize = 12_000;
const FILE_LIMIT: usize = 200;

#[derive(Debug, Serialize)]
pub struct RepoChanges {
  /// Subjects of commits made since the fix started, newest first.
  commits: Vec<String>,
  /// Changed, added and removed files, including new files git does not track yet.
  files: Vec<String>,
  diff: String,
}

fn git(dir: &str, args: &[&str]) -> Result<String, String> {
  let mut cmd = Command::new("git");
  cmd.args(["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "-C", dir]).args(args);
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
  }
  let out = cmd.output().map_err(|e| format!("Couldn't run git: {e}"))?;
  if !out.status.success() {
    return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
  }
  Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn lines(text: &str) -> impl Iterator<Item = String> + '_ {
  text.lines().filter(|l| !l.is_empty()).map(str::to_string)
}

fn cut(mut text: String, limit: usize) -> String {
  if text.len() > limit {
    let end = (0..=limit).rev().find(|i| text.is_char_boundary(*i)).unwrap_or(0);
    text.truncate(end);
    text.push_str("\n[cut]");
  }
  text
}

fn head(dir: &str) -> Result<String, String> {
  Ok(git(dir, &["rev-parse", "--verify", "HEAD"])?.trim().to_string())
}

fn changes(dir: &str, base: &str) -> Result<RepoChanges, String> {
  // The base comes back from the webview, so make sure it is a commit id and not a git option.
  if base.len() < 7 || !base.chars().all(|c| c.is_ascii_hexdigit()) {
    return Err("Not a commit id".into());
  }
  let commits = lines(&git(dir, &["log", "--format=%s", "-n", "20", &format!("{base}..HEAD")])?).collect();
  let mut files: Vec<String> = lines(&git(dir, &["diff", "--no-ext-diff", "--name-only", base])?).collect();
  files.extend(lines(&git(dir, &["ls-files", "--others", "--exclude-standard", "--full-name", ":/"])?));
  files.truncate(FILE_LIMIT);
  let diff = git(dir, &["diff", "--no-ext-diff", "--no-textconv", "--no-color", base])?;
  Ok(RepoChanges { commits, files, diff: cut(diff, DIFF_LIMIT) })
}

/// The commit a fix starts from.
#[tauri::command(async)]
pub fn repo_head(cwd: String) -> Result<String, String> {
  head(&expand_tilde(cwd.trim()))
}

/// Everything that changed since that commit, whether or not it has been committed.
#[tauri::command(async)]
pub fn repo_changes(cwd: String, base: String) -> Result<RepoChanges, String> {
  changes(&expand_tilde(cwd.trim()), &base)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn reports_committed_uncommitted_and_new_files() {
    let dir = std::env::temp_dir().join(format!("fundaos-repo-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let d = dir.to_str().unwrap();
    let commit = |msg: &str| {
      git(d, &["add", "."]).unwrap();
      git(d, &["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", msg]).unwrap();
    };
    git(d, &["init", "-q"]).unwrap();
    std::fs::write(dir.join("a.txt"), "one\n").unwrap();
    std::fs::write(dir.join("b.txt"), "one\n").unwrap();
    commit("start");
    let base = head(d).unwrap();
    assert!(changes(d, &base).unwrap().files.is_empty());

    std::fs::write(dir.join("a.txt"), "two\n").unwrap();
    commit("Fix a");
    std::fs::write(dir.join("b.txt"), "three\n").unwrap();
    std::fs::write(dir.join("c.txt"), "new\n").unwrap();

    let c = changes(d, &base).unwrap();
    assert_eq!(c.commits, ["Fix a"]);
    assert_eq!(c.files, ["a.txt", "b.txt", "c.txt"]);
    assert!(c.diff.contains("+two") && c.diff.contains("+three"));
    assert!(changes(d, "--output=x").is_err());
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn cuts_on_a_character_boundary() {
    assert_eq!(cut("aé".into(), 2), "a\n[cut]");
  }
}
