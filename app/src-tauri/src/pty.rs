//! Terminal sessions for the Terminal panel.
//!
//! Each session runs the user's login shell inside a pseudo-terminal and
//! streams its output to the webview over a Tauri channel.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel, sync_channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use tauri::State;
use tauri::ipc::Channel;

struct Session {
  master: Box<dyn MasterPty + Send>,
  /// What was typed. A thread of its own hands it over, because a program that isn't reading would hold up the whole app.
  input: Sender<Vec<u8>>,
  child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct Terminals {
  next_id: AtomicU32,
  sessions: Arc<Mutex<HashMap<u32, Session>>>,
}

/// How much output goes to the window at once, and how long it then gets to draw it. A program that prints
/// faster than this waits, as it would in any terminal, instead of filling up the window's memory.
const BATCH: usize = 32 * 1024;
const PAUSE: Duration = Duration::from_millis(8);
/// How long a program has to save its work when its terminal closes.
#[cfg(unix)]
const GRACE: Duration = Duration::from_millis(1500);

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

/// npm installs agents as .ps1 files, and Windows blocks those until someone sets a script policy. Where nobody
/// did, this terminal gets the one Windows Server starts with. One that was set, by the founder or by a company,
/// stays as it is. https://learn.microsoft.com/powershell/module/microsoft.powershell.core/about/about_execution_policies
#[cfg(windows)]
const ALLOW_LOCAL_SCRIPTS: &str = "try { if (-not (Get-ExecutionPolicy -List | Where-Object ExecutionPolicy -ne Undefined)) \
  { Set-ExecutionPolicy RemoteSigned -Scope Process -Force } } catch {}";

/// An app opened from the Dock has no language set, and a shell then takes every letter outside ASCII apart.
#[cfg(target_os = "macos")]
fn missing_language(set: impl Fn(&str) -> Option<String>) -> Option<&'static str> {
  let known = ["LC_ALL", "LC_CTYPE", "LANG"].iter().any(|name| set(name).is_some_and(|v| !v.is_empty()));
  (!known).then_some("en_US.UTF-8")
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
    cmd.args(["-NoLogo", "-NoExit", "-Command", ALLOW_LOCAL_SCRIPTS]);
    // PowerShell 7 leaves its own modules in here, which this PowerShell can't load. Without it, it finds its own.
    cmd.env_remove("PSModulePath");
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
    #[cfg(target_os = "macos")]
    if let Some(language) = missing_language(|name| std::env::var(name).ok()) {
      cmd.env("LANG", language);
    }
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

/// The text in `bytes`. A character that is only half there stays behind for the next read.
fn take_text(bytes: &mut Vec<u8>) -> String {
  let half = bytes.utf8_chunks().last().map_or(0, |chunk| match std::str::from_utf8(chunk.invalid()) {
    Err(e) if e.error_len().is_none() => chunk.invalid().len(),
    _ => 0,
  });
  let rest = bytes.split_off(bytes.len() - half);
  String::from_utf8_lossy(&std::mem::replace(bytes, rest)).into_owned()
}

/// Sends what the program prints to the window, in pieces it can keep up with, and then that it ended.
fn show(output: Receiver<Vec<u8>>, send: impl Fn(PtyEvent) -> bool) {
  let mut bytes = Vec::new();
  while let Ok(first) = output.recv() {
    bytes.extend(first);
    while bytes.len() < BATCH {
      let Ok(more) = output.try_recv() else { break };
      bytes.extend(more);
    }
    let text = take_text(&mut bytes);
    if text.is_empty() {
      continue;
    }
    if !send(PtyEvent::Output(text)) {
      return;
    }
    std::thread::sleep(PAUSE);
  }
  if !bytes.is_empty() {
    send(PtyEvent::Output(String::from_utf8_lossy(&bytes).into_owned()));
  }
  send(PtyEvent::Exit(None));
}

impl Terminals {
  fn open(&self, mut cmd: CommandBuilder, size: PtySize, typed: Option<&str>, send: impl Fn(PtyEvent) -> bool + Send + 'static) -> Result<u32, String> {
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "FundaOS");
    let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    let typed = typed.map(|command| typed_command(command, id)).transpose().map_err(|e| e.to_string())?;

    let pair = native_pty_system().openpty(size).map_err(|e| e.to_string())?;
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let (input, keys) = channel::<Vec<u8>>();
    if let Some(typed) = typed {
      let _ = input.send(typed.into_bytes());
    }
    self.sessions.lock().map_err(|e| e.to_string())?.insert(id, Session { master: pair.master, input, child });

    std::thread::spawn(move || {
      for bytes in keys {
        if writer.write_all(&bytes).and_then(|()| writer.flush()).is_err() {
          break;
        }
      }
    });
    let (print, output) = sync_channel::<Vec<u8>>(512);
    std::thread::spawn(move || show(output, send));
    std::thread::spawn(move || {
      let mut buf = [0u8; 8192];
      while let Ok(n @ 1..) = reader.read(&mut buf) {
        // With nobody left to show it to, it still has to be read, or Windows can't close the terminal.
        let _ = print.send(buf[..n].to_vec());
      }
    });
    // On Windows a terminal stays open after its shell has ended, until the app lets go of it.
    let sessions = self.sessions.clone();
    std::thread::spawn(move || {
      loop {
        std::thread::sleep(Duration::from_millis(150));
        let Ok(mut open) = sessions.lock() else { return };
        let Some(session) = open.get_mut(&id) else { return };
        if matches!(session.child.try_wait(), Ok(None)) {
          continue;
        }
        let ended = open.remove(&id);
        drop(open);
        drop(ended);
        return;
      }
    });
    Ok(id)
  }

  /// How many terminals have a program running in them. A shell that waits for a command doesn't count.
  pub fn working(&self) -> usize {
    let Ok(mut sessions) = self.sessions.lock() else { return 0 };
    let mut shells: Vec<&mut Session> = sessions.values_mut().filter_map(|s| matches!(s.child.try_wait(), Ok(None)).then_some(s)).collect();
    busy(&mut shells)
  }

  /// Whether a program runs in one terminal. False once it ended and its shell waits for a command.
  fn is_busy(&self, id: u32) -> bool {
    let Ok(mut sessions) = self.sessions.lock() else { return false };
    let Some(session) = sessions.get_mut(&id) else { return false };
    matches!(session.child.try_wait(), Ok(None)) && busy(&mut [session]) > 0
  }

  fn take_all(&self) -> Vec<Session> {
    self.sessions.lock().map(|mut open| open.drain().map(|(_, session)| session).collect()).unwrap_or_default()
  }

  /// For when the app quits.
  pub fn end_all(&self) {
    end(self.take_all());
  }

  /// For when the page goes away. Nothing on the new one knows about these, so nobody could see or stop them.
  pub fn end_all_soon(&self) {
    let sessions = self.take_all();
    if !sessions.is_empty() {
      std::thread::spawn(move || end(sessions));
    }
  }
}

#[cfg(unix)]
unsafe extern "C" {
  fn kill(pid: i32, signal: i32) -> i32;
}

#[cfg(unix)]
fn busy(shells: &mut [&mut Session]) -> usize {
  shells.iter().filter(|s| s.master.process_group_leader().is_some_and(|front| Some(front as u32) != s.child.process_id())).count()
}

/// Stops the shells and whatever runs in front in them, all at once. They're asked first, and stopped when they don't listen.
#[cfg(unix)]
fn end(mut sessions: Vec<Session>) {
  const HANG_UP: i32 = 1;
  const KILL: i32 = 9;
  let mut groups: Vec<i32> = Vec::new();
  for s in &mut sessions {
    // Once a shell has ended, its number can belong to something else.
    if !matches!(s.child.try_wait(), Ok(None)) {
      continue;
    }
    groups.extend(s.child.process_id().map(|id| id as i32));
    groups.extend(s.master.process_group_leader());
  }
  // 0 and 1 would mean every program of this account.
  groups.retain(|g| *g > 1);
  let signal = |group: &i32, signal: i32| unsafe { kill(-group, signal) == 0 };
  for group in &groups {
    signal(group, HANG_UP);
  }
  let deadline = std::time::Instant::now() + GRACE;
  while std::time::Instant::now() < deadline {
    for s in &mut sessions {
      let _ = s.child.try_wait();
    }
    groups.retain(|group| signal(group, 0));
    if groups.is_empty() {
      break;
    }
    std::thread::sleep(Duration::from_millis(20));
  }
  for group in &groups {
    signal(group, KILL);
  }
  for s in &mut sessions {
    let _ = s.child.wait();
  }
}

/// Windows ends everything in a terminal when the terminal closes, so the shell is all there is to stop.
#[cfg(windows)]
fn end(sessions: Vec<Session>) {
  for mut s in sessions {
    let _ = s.child.kill();
    let _ = s.child.wait();
  }
}

/// The number of each process and of the one that started it.
#[cfg(windows)]
fn processes() -> Vec<(u32, u32)> {
  use std::ffi::c_void;
  #[repr(C)]
  struct Entry {
    size: u32,
    usage: u32,
    id: u32,
    heap: usize,
    module: u32,
    threads: u32,
    parent: u32,
    priority: i32,
    flags: u32,
    file: [u16; 260],
  }
  #[link(name = "kernel32")]
  unsafe extern "system" {
    fn CreateToolhelp32Snapshot(flags: u32, process: u32) -> *mut c_void;
    fn Process32FirstW(snapshot: *mut c_void, entry: *mut Entry) -> i32;
    fn Process32NextW(snapshot: *mut c_void, entry: *mut Entry) -> i32;
    fn CloseHandle(handle: *mut c_void) -> i32;
  }
  const PROCESSES: u32 = 2;
  let mut all = Vec::new();
  unsafe {
    let snapshot = CreateToolhelp32Snapshot(PROCESSES, 0);
    if snapshot as isize == -1 {
      return all;
    }
    let mut entry: Entry = std::mem::zeroed();
    entry.size = size_of::<Entry>() as u32;
    let mut more = Process32FirstW(snapshot, &mut entry);
    while more != 0 {
      all.push((entry.id, entry.parent));
      more = Process32NextW(snapshot, &mut entry);
    }
    CloseHandle(snapshot);
  }
  all
}

#[cfg(windows)]
fn busy(shells: &mut [&mut Session]) -> usize {
  if shells.is_empty() {
    return 0;
  }
  let all = processes();
  shells.iter().filter(|s| s.child.process_id().is_some_and(|shell| all.iter().any(|(_, parent)| *parent == shell))).count()
}

// The ones marked async run beside the window, so it doesn't freeze while a program starts or stops.
#[tauri::command(async)]
pub fn pty_spawn(
  state: State<'_, Terminals>,
  cols: u16,
  rows: u16,
  cwd: Option<String>,
  command: Option<String>,
  on_event: Channel<PtyEvent>,
) -> Result<u32, String> {
  let mut cmd = shell_command();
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
  let command = command.as_deref().map(str::trim).filter(|c| !c.is_empty());
  state.open(cmd, size(cols, rows), command, move |event| on_event.send(event).is_ok())
}

fn size(cols: u16, rows: u16) -> PtySize {
  PtySize { rows: rows.max(2), cols: cols.max(2), pixel_width: 0, pixel_height: 0 }
}

// Not async: what is typed has to arrive in the order it was typed.
#[tauri::command]
pub fn pty_write(state: State<'_, Terminals>, id: u32, data: String) -> Result<(), String> {
  let sessions = state.sessions.lock().map_err(|e| e.to_string())?;
  let session = sessions.get(&id).ok_or("terminal is closed")?;
  session.input.send(data.into_bytes()).map_err(|_| "terminal is closed".to_string())
}

#[tauri::command]
pub fn pty_resize(state: State<'_, Terminals>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
  let sessions = state.sessions.lock().map_err(|e| e.to_string())?;
  let session = sessions.get(&id).ok_or("terminal is closed")?;
  session.master.resize(size(cols, rows)).map_err(|e| e.to_string())
}

/// Whether the agent in a terminal is still there. Its shell stays open after it, so an open terminal says nothing.
#[tauri::command(async)]
pub fn pty_busy(state: State<'_, Terminals>, id: u32) -> bool {
  state.is_busy(id)
}

#[tauri::command(async)]
pub fn pty_kill(state: State<'_, Terminals>, id: u32) -> Result<(), String> {
  let session = state.sessions.lock().map_err(|e| e.to_string())?.remove(&id);
  end(session.into_iter().collect());
  Ok(())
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

  /// A terminal as the app opens it, and what it shows.
  struct Shown {
    terminals: Arc<Terminals>,
    id: u32,
    events: Receiver<PtyEvent>,
    text: String,
    ended: bool,
  }

  impl Shown {
    fn open(cmd: CommandBuilder, typed: Option<&str>) -> Shown {
      let terminals = Arc::new(Terminals::default());
      let (tx, events) = channel();
      let id = terminals.open(cmd, size(80, 24), typed, move |event| tx.send(event).is_ok()).unwrap();
      Shown { terminals, id, events, text: String::new(), ended: false }
    }

    fn type_in(&self, keys: &str) {
      if let Some(session) = self.terminals.sessions.lock().unwrap().get(&self.id) {
        session.input.send(keys.as_bytes().to_vec()).unwrap();
      }
    }

    fn wait_for(&mut self, done: impl Fn(&Shown) -> bool) -> bool {
      let deadline = std::time::Instant::now() + Duration::from_secs(60);
      while !done(self) && std::time::Instant::now() < deadline {
        match self.events.recv_timeout(Duration::from_millis(100)) {
          Ok(PtyEvent::Output(text)) => {
            // Windows waits until the terminal says where the cursor is. In the app, xterm.js answers that.
            if text.contains("\u{1b}[6n") {
              self.type_in("\x1b[1;1R");
            }
            self.text.push_str(&text);
          }
          Ok(PtyEvent::Exit(_)) => self.ended = true,
          Err(_) => {}
        }
      }
      done(self)
    }

    fn shows(&mut self, text: &str) -> bool {
      self.wait_for(|s| s.text.contains(text))
    }
  }

  impl Drop for Shown {
    fn drop(&mut self) {
      self.terminals.end_all();
    }
  }

  fn typed_into_a_terminal(typed: &str, until: &str) -> String {
    let mut shown = Shown::open(shell_command(), None);
    shown.type_in(typed);
    shown.shows(until);
    std::mem::take(&mut shown.text)
  }

  /// A folder of its own for one test.
  fn folder(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("fundaos-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
  }

  fn soon(done: impl Fn() -> bool) -> bool {
    (0..100).any(|_| {
      std::thread::sleep(Duration::from_millis(100));
      done()
    })
  }

  #[test]
  fn a_character_split_between_reads_stays_whole() {
    let mut bytes = "caf\u{e9} \u{65e5}".as_bytes()[..7].to_vec();
    assert_eq!(take_text(&mut bytes), "caf\u{e9} ");
    bytes.extend(&"\u{65e5}".as_bytes()[1..]);
    assert_eq!(take_text(&mut bytes), "\u{65e5}");
    // A byte that is no text at all doesn't break the character after it.
    let mut bytes = b"\xff ok \xe6\x97".to_vec();
    assert_eq!(take_text(&mut bytes), "\u{fffd} ok ");
    bytes.extend(b"\xa5");
    assert_eq!(take_text(&mut bytes), "\u{65e5}");
    assert!(bytes.is_empty());
  }

  #[test]
  fn output_waits_for_the_window() {
    let (print, output) = sync_channel(64);
    let sent = Arc::new(Mutex::new(Vec::new()));
    let seen = sent.clone();
    let window = std::thread::spawn(move || {
      show(output, move |event| {
        seen.lock().unwrap().push(event);
        true
      })
    });
    let start = std::time::Instant::now();
    for _ in 0..1000 {
      print.send(vec![b'y'; 1024]).unwrap();
    }
    drop(print);
    window.join().unwrap();
    let sent = sent.lock().unwrap();
    let sizes: Vec<usize> = sent.iter().filter_map(|e| if let PtyEvent::Output(t) = e { Some(t.len()) } else { None }).collect();
    assert_eq!(sizes.iter().sum::<usize>(), 1000 * 1024, "nothing is lost");
    assert!(sizes.iter().all(|n| *n <= BATCH + 1024));
    assert!(start.elapsed() >= PAUSE * (sizes.len() as u32 - 1));
    assert!(matches!(sent.last(), Some(PtyEvent::Exit(_))));
  }

  #[test]
  fn a_shell_that_ends_says_so() {
    let mut shown = Shown::open(shell_command(), Some("exit"));
    assert!(shown.wait_for(|s| s.ended), "output was: {}", shown.text);
    assert!(soon(|| shown.terminals.sessions.lock().unwrap().is_empty()));
  }

  #[test]
  fn only_a_running_program_counts_as_working() {
    let mut shown = Shown::open(shell_command(), Some("echo ready-$((40+2))"));
    assert!(shown.shows("ready-42"), "output was: {}", shown.text);
    assert!(soon(|| shown.terminals.working() == 0));
    shown.type_in(if cfg!(windows) { "ping -n 100 127.0.0.1\r" } else { "sleep 100\r" });
    assert!(soon(|| shown.terminals.working() == 1));
    assert!(shown.terminals.is_busy(shown.id) && !shown.terminals.is_busy(shown.id + 1));
    shown.terminals.end_all();
    assert!(!shown.terminals.is_busy(shown.id));
    assert_eq!(shown.terminals.working(), 0);
  }

  #[test]
  fn an_agent_that_ends_or_is_not_there_leaves_only_its_shell() {
    let mut shown = Shown::open(shell_command(), Some("fundaos-no-such-agent; echo over-$((40+2))"));
    assert!(shown.shows("over-42"), "output was: {}", shown.text);
    assert!(soon(|| !shown.terminals.is_busy(shown.id)));
    assert!(!shown.terminals.sessions.lock().unwrap().is_empty(), "the shell is still open");
  }

  #[test]
  #[cfg(unix)]
  fn typing_never_waits_for_a_program_that_is_not_reading() {
    let mut shown = Shown::open(shell_command(), Some("stty raw -echo; echo raw-$((40+2)); sleep 100"));
    assert!(shown.shows("raw-42"), "output was: {}", shown.text);
    let start = std::time::Instant::now();
    shown.type_in(&"x".repeat(1_000_000));
    shown.type_in("y");
    assert!(start.elapsed() < Duration::from_secs(1));
  }

  #[test]
  #[cfg(unix)]
  fn a_program_that_ignores_being_stopped_is_stopped() {
    let dir = folder("ignores");
    let pid = dir.join("pid");
    let mut cmd = shell_command();
    cmd.cwd(&dir);
    let shown = Shown::open(cmd, Some("sh -c 'trap \"\" HUP TERM INT; echo $$ > new; mv new pid; while :; do sleep 1; done'"));
    assert!(soon(|| pid.exists()));
    let id: i32 = std::fs::read_to_string(&pid).unwrap().trim().parse().unwrap();
    assert!(unsafe { kill(id, 0) } == 0);
    let start = std::time::Instant::now();
    shown.terminals.end_all();
    assert!(start.elapsed() < GRACE + Duration::from_secs(2));
    assert!(soon(|| unsafe { kill(id, 0) } != 0), "it is still running");
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  #[cfg(unix)]
  fn a_program_gets_a_moment_to_save_its_work() {
    let dir = folder("saves");
    let mut cmd = shell_command();
    cmd.cwd(&dir);
    let shown = Shown::open(cmd, Some("sh -c 'trap \"sleep 0.5; echo done > saved; exit\" HUP; echo > ready; while :; do sleep 0.1; done'"));
    assert!(soon(|| dir.join("ready").exists()));
    shown.terminals.end_all();
    assert!(dir.join("saved").exists());
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  #[cfg(target_os = "macos")]
  fn a_shell_without_a_language_gets_one() {
    let set = |name: &'static str, value: &'static str| move |n: &str| (n == name).then(|| value.to_string());
    assert_eq!(missing_language(|_| None), Some("en_US.UTF-8"));
    assert_eq!(missing_language(set("LANG", "")), Some("en_US.UTF-8"));
    assert_eq!(missing_language(set("LC_ALL", "de_DE.UTF-8")), None);
  }

  #[test]
  #[cfg(windows)]
  fn a_program_ends_with_its_terminal() {
    let dir = folder("ends");
    let pid = dir.join("pid");
    let mut cmd = shell_command();
    cmd.cwd(&dir);
    let mut shown = Shown::open(cmd, Some("powershell.exe -NoProfile -Command \"Set-Content new $PID; Rename-Item new pid; Start-Sleep 300\""));
    // PowerShell fills in $PID here, before the second one starts, so ask Windows who the child is instead.
    assert!(shown.wait_for(|_| pid.exists()), "output was: {}", shown.text);
    let shell = shown.terminals.sessions.lock().unwrap()[&shown.id].child.process_id().unwrap();
    let child = processes().into_iter().find(|(_, parent)| *parent == shell).expect("a program in the terminal").0;
    shown.terminals.end_all();
    assert!(soon(|| !processes().iter().any(|(id, _)| *id == child)), "it is still running");
    let _ = std::fs::remove_dir_all(&dir);
  }

  /// A program the way npm installs it: name.ps1, which PowerShell picks first, and name.cmd.
  #[cfg(windows)]
  fn from_npm(name: &str) -> (std::path::PathBuf, CommandBuilder) {
    let dir = folder(name);
    std::fs::write(dir.join(format!("{name}.ps1")), "echo \"it-$(40+2)-ran\"\r\n").unwrap();
    std::fs::write(dir.join(format!("{name}.cmd")), "@echo it-cmd-ran\r\n").unwrap();
    let mut cmd = shell_command();
    let mut path = std::ffi::OsString::from(&dir);
    path.push(";");
    path.push(std::env::var_os("PATH").unwrap_or_default());
    cmd.env("PATH", path);
    (dir, cmd)
  }

  /// Whether someone set a script policy on this computer. CI clears them first, so there it is like a new one.
  #[cfg(windows)]
  fn policy_was_set() -> bool {
    let out = std::process::Command::new("powershell.exe")
      .args(["-NoProfile", "-Command", "Get-ExecutionPolicy -List | ForEach-Object { \"$($_.ExecutionPolicy)\" }"])
      .env_remove("PSModulePath")
      .env_remove("PSExecutionPolicyPreference")
      .output()
      .unwrap();
    let list = String::from_utf8_lossy(&out.stdout).into_owned();
    assert!(list.contains("Undefined"), "{list} {}", String::from_utf8_lossy(&out.stderr));
    list.split_whitespace().any(|policy| policy != "Undefined")
  }

  #[test]
  #[cfg(windows)]
  fn an_agent_from_npm_starts_on_a_new_computer() {
    let set = policy_was_set();
    let (dir, mut cmd) = from_npm("fundaosnew");
    cmd.env_remove("PSExecutionPolicyPreference");
    let mut shown = Shown::open(cmd, Some("echo \"policy-$(Get-ExecutionPolicy -Scope Process)-now\"; fundaosnew; echo \"end-$(40+2)\""));
    assert!(shown.shows("end-42"), "output was: {}", shown.text);
    let policy = if set { "policy-Undefined-now" } else { "policy-RemoteSigned-now" };
    assert!(shown.text.contains(policy), "output was: {}", shown.text);
    assert!(set || shown.text.contains("it-42-ran"), "output was: {}", shown.text);
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  #[cfg(windows)]
  fn a_policy_that_was_set_stays() {
    let (dir, mut cmd) = from_npm("fundaosset");
    cmd.env("PSExecutionPolicyPreference", "Restricted");
    let mut shown = Shown::open(cmd, Some("echo \"policy-$(Get-ExecutionPolicy -Scope Process)-now\"; fundaosset; echo \"end-$(40+2)\""));
    assert!(shown.shows("end-42"), "output was: {}", shown.text);
    assert!(shown.text.contains("policy-Restricted-now"), "output was: {}", shown.text);
    assert!(!shown.text.contains("it-42-ran"), "output was: {}", shown.text);
    let _ = std::fs::remove_dir_all(&dir);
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
