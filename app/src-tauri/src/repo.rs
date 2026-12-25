//! Reads what changed in the founder's repo, so a finished fix can feed the reply to the customer.
//!
//! Read-only: these commands never write to the repo.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use tauri_plugin_dialog::DialogExt;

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

/// One commit made since a fix started.
#[derive(Debug, PartialEq, Serialize)]
pub struct Commit {
  id: String,
  subject: String,
  /// Made here, by this repo's own git name. False for one that came with a pull.
  mine: bool,
}

#[derive(Debug, Serialize)]
pub struct Work {
  /// Newest first, the ones made here before the others. No merges: they hold nothing of their own.
  commits: Vec<Commit>,
  /// Files that aren't committed yet, new ones included.
  open: Vec<String>,
}

const COMMIT_LIMIT: usize = 20;

fn work(dir: &str, base: &str) -> Result<Work, String> {
  let base = commit_id(base)?;
  let me = git(dir, &["config", "user.email"]).unwrap_or_default().trim().to_lowercase();
  let log = git(dir, &["log", "--no-merges", "--format=%H%x1f%ce%x1f%s", "-n", "500", &format!("{base}..HEAD")])?;
  let mut commits: Vec<Commit> = lines(&log)
    .filter_map(|line| {
      let mut parts = line.splitn(3, '\u{1f}');
      let (id, by, subject) = (parts.next()?, parts.next()?, parts.next()?);
      Some(Commit { id: id.into(), subject: subject.into(), mine: !me.is_empty() && by.to_lowercase() == me })
    })
    .collect();
  commits.sort_by_key(|c| !c.mine); // stable, so each part stays newest first
  commits.truncate(COMMIT_LIMIT);
  Ok(Work { commits, open: open_files(dir)? })
}

fn open_files(dir: &str) -> Result<Vec<String>, String> {
  let mut files: Vec<String> = lines(&git(dir, &["diff", "--no-ext-diff", "--name-only", "HEAD"])?).collect();
  files.extend(lines(&git(dir, &["ls-files", "--others", "--exclude-standard", "--full-name", ":/"])?));
  files.truncate(FILE_LIMIT);
  Ok(files)
}

/// Only these commits, and with `open` what isn't committed yet. Nothing else that happened in the repo meanwhile.
fn picked(dir: &str, base: &str, ids: &[String], open: bool) -> Result<RepoChanges, String> {
  let base = commit_id(base)?;
  let since = git(dir, &["rev-list", &format!("{base}..HEAD")])?;
  let mut out = RepoChanges { commits: Vec::new(), files: Vec::new(), diff: String::new() };
  for id in ids {
    if !since.lines().any(|known| known == id) {
      return Err("One of these commits isn't in the repo any more".into());
    }
    out.commits.extend(lines(&git(dir, &["log", "-1", "--format=%s", id])?));
    out.files.extend(lines(&git(dir, &["show", "--no-ext-diff", "--name-only", "--format=", id])?));
    out.diff.push_str(&git(dir, &["show", "--no-ext-diff", "--no-textconv", "--no-color", "--format=", id])?);
  }
  if open {
    out.files.extend(open_files(dir)?);
    out.diff.push_str(&git(dir, &["diff", "--no-ext-diff", "--no-textconv", "--no-color", "HEAD"])?);
  }
  let mut told = std::collections::HashSet::new();
  out.files.retain(|f| told.insert(f.clone()));
  out.files.truncate(FILE_LIMIT);
  out.diff = cut(out.diff, DIFF_LIMIT);
  Ok(out)
}

/// It comes back from the webview, so make sure it is a commit id and not a git option.
fn commit_id(text: &str) -> Result<&str, String> {
  if text.len() < 7 || !text.chars().all(|c| c.is_ascii_hexdigit()) {
    return Err("Not a commit id".into());
  }
  Ok(text)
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
  let base = commit_id(base)?;
  let commits = lines(&git(dir, &["log", "--format=%s", "-n", "20", &format!("{base}..HEAD")])?).collect();
  let mut files: Vec<String> = lines(&git(dir, &["diff", "--no-ext-diff", "--name-only", base])?).collect();
  files.extend(lines(&git(dir, &["ls-files", "--others", "--exclude-standard", "--full-name", ":/"])?));
  files.truncate(FILE_LIMIT);
  let diff = git(dir, &["diff", "--no-ext-diff", "--no-textconv", "--no-color", base])?;
  Ok(RepoChanges { commits, files, diff: cut(diff, DIFF_LIMIT) })
}

/// What is at a path the founder typed or picked.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Kind {
  /// Nothing, or a file.
  Missing,
  /// A folder that isn't in a git repo.
  Folder,
  /// A git repo whose commits can't be read: it has none yet, git isn't installed, or git doesn't trust its owner.
  NoCommits,
  Repo,
}

#[derive(Debug, Serialize)]
pub struct Place {
  /// The whole path, so the same folder is remembered once however it was typed.
  path: String,
  kind: Kind,
  /// The folder two fixes would share: the whole repo, however it is reached.
  root: String,
}

fn look(typed: &str) -> Place {
  let dir: PathBuf = Path::new(&expand_tilde(typed.trim())).components().collect();
  // Without a full path it would be looked for wherever the app was started from.
  let kind = if !dir.is_absolute() || !dir.is_dir() {
    Kind::Missing
  } else if !dir.ancestors().any(|d| d.join(".git").exists()) {
    Kind::Folder // asking git would open Apple's installer on a Mac that doesn't have it
  } else if head(&dir.to_string_lossy()).is_err() {
    Kind::NoCommits
  } else {
    Kind::Repo
  };
  let top = dir.ancestors().find(|d| d.join(".git").exists()).unwrap_or(&dir);
  let root = top.canonicalize().unwrap_or_else(|_| top.to_path_buf()).to_string_lossy().into_owned();
  Place { path: dir.to_string_lossy().into_owned(), kind, root }
}

/// Whether a fix can start in a folder, and whether what it changes can be read afterwards.
#[tauri::command(async)]
pub fn repo_look(cwd: String) -> Place {
  look(&cwd)
}

/// Lets the founder pick a folder. None when they close the window without picking one.
#[tauri::command(async)]
pub fn repo_pick(window: tauri::WebviewWindow, start: String) -> Option<String> {
  let from = look(&start);
  let mut picker = window.dialog().file().set_parent(&window).set_title("Pick the repo to fix");
  if from.kind != Kind::Missing {
    picker = picker.set_directory(from.path);
  }
  let picked = picker.blocking_pick_folder()?.into_path().ok()?;
  Some(picked.to_string_lossy().into_owned())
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

/// The commits since then, and what isn't committed, for the founder to say which of it is the fix.
#[tauri::command(async)]
pub fn repo_work(cwd: String, base: String) -> Result<Work, String> {
  work(&expand_tilde(cwd.trim()), &base)
}

/// What the picked commits changed, and nothing else.
#[tauri::command(async)]
pub fn repo_picked(cwd: String, base: String, ids: Vec<String>, open: bool) -> Result<RepoChanges, String> {
  picked(&expand_tilde(cwd.trim()), &base, &ids, open)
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
  fn a_path_is_told_apart_from_a_folder_and_a_repo() {
    let dir = std::env::temp_dir().join(format!("fundaos-look-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let (plain, repo) = (dir.join("plain folder"), dir.join("repo"));
    let inside = repo.join("app").join("src");
    std::fs::create_dir_all(&plain).unwrap();
    std::fs::create_dir_all(&inside).unwrap();
    std::fs::write(dir.join("file"), "x").unwrap();
    let kind = |p: &Path| look(p.to_str().unwrap()).kind;

    assert_eq!(kind(&dir.join("nowhere")), Kind::Missing);
    assert_eq!(kind(&dir.join("file")), Kind::Missing);
    for typed in ["", "   ", ".", "code/app", "-C"] {
      assert_eq!(look(typed).kind, Kind::Missing, "{typed}");
    }
    assert_eq!(kind(&plain), Kind::Folder);

    let r = repo.to_str().unwrap();
    git(r, &["init", "-q"]).unwrap();
    assert_eq!(kind(&repo), Kind::NoCommits);
    git(r, &["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "start"]).unwrap();
    assert_eq!(kind(&repo), Kind::Repo);
    assert_eq!(kind(&inside), Kind::Repo);

    // However it is typed, it is the same folder.
    assert_eq!(look(&format!("  {r}/ ")).path, look(r).path);
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(look("~").path, crate::pty::home_dir().unwrap());
  }

  #[test]
  fn only_the_picked_commits_are_told() {
    let dir = std::env::temp_dir().join(format!("fundaos-pick-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let d = dir.to_str().unwrap();
    let commit = |file: &str, by: &str, msg: &str| {
      std::fs::write(dir.join(file), msg).unwrap();
      git(d, &["add", "."]).unwrap();
      git(d, &["-c", "user.name=t", "-c", &format!("user.email={by}"), "-c", "commit.gpgsign=false", "commit", "-q", "-m", msg]).unwrap();
      head(d).unwrap()
    };
    git(d, &["init", "-q"]).unwrap();
    git(d, &["config", "user.email", "me@example.com"]).unwrap();
    let base = commit("a.txt", "me@example.com", "start");
    let mine = commit("export.txt", "Me@Example.com", "Stream the export");
    commit("readme.txt", "sam@example.com", "Update README");
    std::fs::write(dir.join("draft.txt"), "not committed").unwrap();
    std::fs::write(dir.join("a.txt"), "changed").unwrap();

    let w = work(d, &base).unwrap();
    let told: Vec<_> = w.commits.iter().map(|c| (c.subject.as_str(), c.mine)).collect();
    assert_eq!(told, [("Stream the export", true), ("Update README", false)]);
    assert_eq!(w.open, ["a.txt", "draft.txt"]);

    let one = picked(d, &base, &[mine.clone()], false).unwrap();
    assert_eq!((one.commits, one.files), (vec!["Stream the export".to_string()], vec!["export.txt".to_string()]));
    assert!(one.diff.contains("+Stream the export") && !one.diff.contains("README"));
    let rest = picked(d, &base, &[], true).unwrap();
    assert!(rest.commits.is_empty() && rest.files == ["a.txt", "draft.txt"] && rest.diff.contains("+changed") && !rest.diff.contains("Stream"));
    // An older commit, one that was rewritten, or something that isn't one.
    for id in [base.clone(), "0".repeat(40), "--output=x".into()] {
      assert!(picked(d, &base, &[id], false).is_err());
    }
    let inside = dir.join("app");
    std::fs::create_dir_all(&inside).unwrap();
    assert_eq!(look(inside.to_str().unwrap()).root, look(d).root);
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn cuts_on_a_character_boundary() {
    assert_eq!(cut("aé".into(), 2), "a\n[cut]");
  }
}
