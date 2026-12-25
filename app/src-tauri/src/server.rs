//! The FundaOS server that comes with the app and runs on the founder's own computer.
//!
//! The app starts it, reads the port and access token it prints, and stops it on exit. Its data,
//! keys and log live in the app's data folder.

use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, MutexGuard, mpsc};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

/// The first start after a download can be slow, because the system checks every file.
const START_TIMEOUT: Duration = Duration::from_secs(90);
/// This many crashes in this time, and starting it again won't help.
const CRASHES: usize = 3;
const CRASHES_WITHIN: Duration = Duration::from_secs(120);
/// How many older logs are kept: server.log.1 is the last one.
const LOGS: usize = 3;
const KEYS: [&str; 7] = [
  "ANTHROPIC_API_KEY",
  "STRIPE_API_KEY",
  "MERCURY_API_TOKEN",
  "GITHUB_TOKEN",
  "GMAIL_ADDRESS",
  "GMAIL_APP_PASSWORD",
  "CALENDAR_ICS_URL",
];

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
  /// A made-up company. Sends nothing.
  Demo,
  Company,
}

/// Who signed in. Each account keeps its company in a folder of its own.
#[derive(Clone, PartialEq, Debug, Serialize, Deserialize)]
pub struct Account {
  id: String,
  email: String,
  name: String,
}

#[derive(Default, Serialize, Deserialize)]
struct Choice {
  mode: Option<Mode>,
  #[serde(default)]
  account: Option<Account>,
}

#[derive(Deserialize)]
struct Ready {
  port: u16,
  token: String,
}

/// The first line of a server that can't open its database (api/app/local.py).
#[derive(Deserialize)]
struct Closed {
  problem: String,
  why: String,
}

/// Why there is no server, for the window to say and to offer a way on.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Problem {
  /// "damaged": the database can't be read. "crashing": it keeps stopping. Empty for anything else.
  kind: String,
  message: String,
  /// When the newest copy of the database was made, in milliseconds since 1970. None when there is none.
  copy: Option<u64>,
}

impl From<String> for Problem {
  fn from(message: String) -> Self {
    Problem { message, ..Default::default() }
  }
}

impl From<&str> for Problem {
  fn from(message: &str) -> Self {
    message.to_string().into()
  }
}

struct Running {
  child: Child,
  mode: Mode,
  account: Option<Account>,
  ready: Ready,
}

#[derive(Default)]
struct Held {
  running: Option<Running>,
  /// When it stopped by itself.
  crashes: Vec<Instant>,
  /// Why it isn't started again until the founder asks for it.
  stuck: Option<Problem>,
}

#[derive(Default)]
pub struct LocalServer(Mutex<Held>);

#[derive(Serialize)]
pub struct Info {
  /// False in a build that doesn't include the server.
  available: bool,
  mode: Option<Mode>,
  url: Option<String>,
  token: Option<String>,
  /// Names of the keys that are set. The keys themselves never go back to the window.
  keys: Vec<String>,
  account: Option<Account>,
  /// FundaOS is registered with Google in this copy, so signing in can work.
  google: bool,
}

fn lock(server: &LocalServer) -> MutexGuard<'_, Held> {
  server.0.lock().unwrap_or_else(|e| e.into_inner())
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
  let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("server");
  fs::create_dir_all(&dir).map_err(|e| format!("Can't create {}: {e}", dir.display()))?;
  Ok(dir)
}

/// Whose company opens. A look at the sample company doesn't sign anyone out: only going back to the first screen does,
/// where no mode is chosen.
fn whose(mode: Option<Mode>, asked: Option<Account>, saved: Option<Account>) -> Option<Account> {
  mode.and(asked.or(saved))
}

/// Where one company's data is: the account's own folder, or the shared one for the sample company and for a founder
/// without an account. The id comes from the window, so it may only be a name and never a path.
fn home(dir: &Path, mode: Mode, account: Option<&Account>) -> Result<PathBuf, String> {
  let Some(account) = account.filter(|_| mode == Mode::Company) else { return Ok(dir.into()) };
  if account.id.is_empty() || account.id.len() > 64 || !account.id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()) {
    return Err("That isn't an account FundaOS made.".into());
  }
  let home = dir.join("accounts").join(&account.id);
  fs::create_dir_all(&home).map_err(|e| format!("Can't create {}: {e}", home.display()))?;
  Ok(home)
}

fn command(app: &AppHandle) -> Option<Command> {
  let name = if cfg!(windows) { "fundaos-server.exe" } else { "fundaos-server" };
  if let Ok(path) = app.path().resource_dir().map(|d| d.join("server").join(name)) {
    if path.exists() {
      return Some(Command::new(path));
    }
  }
  // While developing, use the code in api/ directly.
  if cfg!(debug_assertions) {
    let api = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../api");
    let python = api.join(if cfg!(windows) { ".venv/Scripts/python.exe" } else { ".venv/bin/python" });
    if python.exists() {
      let mut cmd = Command::new(python);
      cmd.args(["-m", "app.local"]).current_dir(api);
      return Some(cmd);
    }
  }
  None
}

/// What a log says went wrong: the last line that names an error, without the parts only a programmer reads.
fn reason(log: &Path) -> Option<String> {
  let text = fs::read(log).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
  let line = text.lines().rev().find(|l| {
    let name = l.split(':').next().unwrap_or_default();
    !name.is_empty() && !name.contains(' ') && ["Error", "Exception", "Interrupt"].iter().any(|end| name.ends_with(end))
  })?;
  let line = line.trim();
  // "sqlalchemy.exc.OperationalError: ..." starts where the name does.
  let name = line.split(':').next().unwrap_or_default();
  let short = &line[name.rfind('.').map_or(0, |dot| dot + 1)..];
  Some(short.chars().take(300).collect())
}

fn log_of(dir: &Path) -> PathBuf {
  dir.join("server.log")
}

/// A new log. What the last server said stays beside it, because that is where a crash is explained.
fn fresh_log(dir: &Path) -> std::io::Result<fs::File> {
  let log = log_of(dir);
  let older = |n: usize| dir.join(format!("server.log.{n}"));
  if fs::metadata(&log).is_ok_and(|m| m.len() > 0) {
    for n in (1..LOGS).rev() {
      let _ = fs::rename(older(n), older(n + 1));
    }
    let _ = fs::rename(&log, older(1));
  }
  let _ = fs::remove_file(&log);
  let mut options = fs::OpenOptions::new();
  // To the end, also after the server shortened it.
  options.append(true).create(true);
  #[cfg(unix)]
  {
    use std::os::unix::fs::OpenOptionsExt;
    options.mode(0o600);
  }
  options.open(log)
}

/// The copies of a company's database that the server made (api/app/backup.py), the newest first.
fn copies(dir: &Path) -> Vec<PathBuf> {
  let Ok(entries) = fs::read_dir(dir.join("backups")) else { return Vec::new() };
  let copy = |name: &str| name.starts_with("company-") && name.ends_with(".db");
  let mut found: Vec<PathBuf> = entries.flatten().filter(|e| e.file_name().to_str().is_some_and(copy)).map(|e| e.path()).collect();
  found.sort();
  found.reverse();
  found
}

fn millis(at: std::time::SystemTime) -> u64 {
  at.duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn newest_copy(dir: &Path) -> Option<u64> {
  copies(dir).first()?.metadata().ok()?.modified().ok().map(millis)
}

/// Puts the newest copy in place of the database. What was there is set aside and never deleted here.
fn restore(dir: &Path) -> Result<(), String> {
  let copy = copies(dir).into_iter().next().ok_or("There is no earlier copy on this computer.")?;
  let now = dir.join("company.db");
  let ready = dir.join("company.new");
  let _ = fs::remove_file(&ready);
  fs::copy(&copy, &ready).map_err(|e| format!("Can't read the copy: {e}"))?;
  let aside = dir.join("backups").join(format!("damaged-{}.db", millis(std::time::SystemTime::now())));
  let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
  for part in ["", "-wal", "-shm", "-journal"] {
    let with = |path: &Path| PathBuf::from(format!("{}{part}", path.display()));
    let (from, to) = (with(&now), with(&aside));
    if !from.exists() {
      continue;
    }
    if let Err(e) = fs::rename(&from, &to) {
      for (from, to) in moved {
        let _ = fs::rename(to, from);
      }
      return Err(format!("Can't set the damaged file aside, so nothing was changed: {e}"));
    }
    moved.push((from, to));
  }
  fs::rename(&ready, &now).map_err(|e| {
    for (from, to) in &moved {
      let _ = fs::rename(to, from);
    }
    format!("Can't put the copy in place, so nothing was changed: {e}")
  })
}

/// Where the data is, and how the server is started. Apart from the window, so tests can start one of their own.
struct Place<'a> {
  base: PathBuf,
  command: &'a dyn Fn() -> Option<Command>,
}

fn start(at: &Place, mode: Mode, account: Option<Account>) -> Result<Running, Problem> {
  match start_once(at, mode, account.clone()) {
    // Nothing in the sample company is anyone's, so a damaged one starts over.
    Err(problem) if mode == Mode::Demo && problem.kind == "damaged" => {
      forget_demo(&at.base)?;
      start_once(at, mode, account)
    }
    other => other,
  }
}

fn start_once(at: &Place, mode: Mode, account: Option<Account>) -> Result<Running, Problem> {
  let dir = &home(&at.base, mode, account.as_ref())?;
  let mut cmd = (at.command)().ok_or("This build of FundaOS doesn't include the server.")?;
  if let Some(who) = account.as_ref().filter(|_| mode == Mode::Company) {
    let text = serde_json::to_string(who).map_err(|e| e.to_string())?;
    write_private(&dir.join("account.json"), &text).map_err(|e| format!("Can't save your account: {e}"))?;
  }
  let log = log_of(dir);
  let log_file = fresh_log(dir).map_err(|e| format!("Can't write {}: {e}", log.display()))?;
  cmd
    .arg("--data-dir")
    .arg(dir)
    .args(["--mode", if mode == Mode::Demo { "demo" } else { "company" }])
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(log_file);
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
  }
  let mut child = cmd.spawn().map_err(|e| format!("The server on this computer couldn't start: {e}"))?;
  let stdout = child.stdout.take().ok_or("The server has no output")?;
  let (tx, rx) = mpsc::channel();
  std::thread::spawn(move || {
    let mut line = String::new();
    let _ = BufReader::new(stdout).read_line(&mut line);
    let _ = tx.send(line);
  });
  let line = rx.recv_timeout(START_TIMEOUT);
  if let Ok(Ok(ready)) = line.as_ref().map(|l| serde_json::from_str::<Ready>(l)) {
    return Ok(Running { child, mode, account, ready });
  }
  let _ = child.kill();
  let _ = child.wait();
  let copy = newest_copy(dir).filter(|_| mode == Mode::Company);
  if let Ok(Ok(closed)) = line.as_ref().map(|l| serde_json::from_str::<Closed>(l)) {
    let damaged = closed.problem == "damaged";
    let message = if damaged { "The file with your company's data is damaged" } else { "The file with your company's data can't be opened" };
    return Err(Problem { kind: if damaged { closed.problem } else { String::new() }, message: format!("{message} ({}).", closed.why), copy });
  }
  let why = if line.is_err() { "It took too long.".to_string() } else { reason(&log).unwrap_or_else(|| "It didn't say why.".into()) };
  Err(format!("The server on this computer couldn't start. {why}\nFull log: {}", log.display()).into())
}

fn stop(running: Option<Running>) {
  let Some(mut running) = running else { return };
  drop(running.child.stdin.take()); // it shuts down when this closes
  let deadline = Instant::now() + Duration::from_secs(3);
  while Instant::now() < deadline {
    if !matches!(running.child.try_wait(), Ok(None)) {
      return;
    }
    std::thread::sleep(Duration::from_millis(30));
  }
  let _ = running.child.kill();
  let _ = running.child.wait();
}

/// For when the app quits. If a start is still under way, the server notices the app is gone by itself.
pub fn stop_now(server: &LocalServer) {
  if let Ok(mut guard) = server.0.try_lock() {
    stop(guard.running.take());
  }
}

fn saved_choice(dir: &Path) -> Choice {
  fs::read_to_string(dir.join("choice.json")).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

fn save_choice(dir: &Path, mode: Option<Mode>, account: Option<Account>) -> Result<(), String> {
  let text = serde_json::to_string(&Choice { mode, account }).map_err(|e| e.to_string())?;
  write_private(&dir.join("choice.json"), &text).map_err(|e| format!("Can't save your choice: {e}"))
}

/// The keys file, however an editor saved it. The server reads it the same way (api/app/local.py). One that is there and
/// can't be read is an error: taken for empty, saving one key would throw away the others.
fn read_keys(path: &Path) -> std::io::Result<String> {
  let bytes = match fs::read(path) {
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(String::new()),
    read => read?,
  };
  let wide = |from: fn([u8; 2]) -> u16| String::from_utf16_lossy(&bytes[2..].chunks_exact(2).map(|c| from([c[0], c[1]])).collect::<Vec<_>>());
  Ok(match bytes.as_slice() {
    [0xff, 0xfe, ..] => wide(u16::from_le_bytes),
    [0xfe, 0xff, ..] => wide(u16::from_be_bytes),
    [0xef, 0xbb, 0xbf, rest @ ..] => String::from_utf8_lossy(rest).into_owned(),
    _ => match std::str::from_utf8(&bytes) {
      Ok(text) => text.into(),
      Err(_) => bytes.iter().map(|b| char::from(*b)).collect(), // Latin-1
    },
  })
}

fn key_name(line: &str) -> Option<&str> {
  let (name, value) = line.split_once('=')?;
  (!value.trim().is_empty() && !name.trim_start().starts_with('#')).then(|| name.trim())
}

fn keys_set(dir: &Path) -> Vec<String> {
  let text = read_keys(&dir.join("keys.env")).unwrap_or_default();
  let set: Vec<&str> = text.lines().filter_map(key_name).collect();
  KEYS.iter().filter(|k| set.contains(k)).map(|k| k.to_string()).collect()
}

fn names_google(text: &str) -> bool {
  let set: Vec<&str> = text.lines().filter_map(key_name).collect();
  set.contains(&"GOOGLE_CLIENT_ID") && set.contains(&"GOOGLE_CLIENT_SECRET")
}

/// Whether the founder's keys file or the installer has it (see app/scripts/build-server.mjs).
fn google_ready(app: &AppHandle, dir: &Path) -> bool {
  let packed = app.path().resource_dir().map(|d| d.join("server/_internal/app/clients.env"));
  [Ok(dir.join("keys.env")), packed].into_iter().flatten().any(|path| read_keys(&path).is_ok_and(|text| names_google(&text)))
}

/// The keys file with `values` changed. An empty value removes the key. Other lines stay as they are.
fn with_keys(text: &str, values: &BTreeMap<String, String>) -> Result<String, String> {
  let mut lines: Vec<String> = text.lines().filter(|l| !key_name(l).is_some_and(|n| values.contains_key(n))).map(String::from).collect();
  for (name, value) in values {
    if !KEYS.contains(&name.as_str()) {
      return Err(format!("{name} is not a key FundaOS uses"));
    }
    // Google shows app passwords in groups of four letters, with spaces between.
    let value: String = if name == "GMAIL_APP_PASSWORD" { value.split_whitespace().collect() } else { value.trim().into() };
    if !value.chars().all(|c| c.is_ascii_graphic() && !matches!(c, '"' | '\'' | '`' | '\\' | '#')) {
      return Err("That doesn't look like a key. Copy it again, without spaces or quotes.".into());
    }
    if !value.is_empty() {
      lines.push(format!("{name}={value}"));
    }
  }
  Ok(lines.iter().map(|l| format!("{l}\n")).collect())
}

/// Writes a file only this account can read, and replaces the old one in one step.
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
  let temp = path.with_extension("new");
  let _ = fs::remove_file(&temp);
  let mut options = fs::OpenOptions::new();
  options.write(true).create_new(true);
  #[cfg(unix)]
  {
    use std::os::unix::fs::OpenOptionsExt;
    options.mode(0o600);
  }
  let mut file = options.open(&temp)?;
  file.write_all(text.as_bytes())?;
  file.sync_all()?;
  fs::rename(temp, path)
}

fn info(app: &AppHandle, running: Option<&Running>) -> Result<Info, String> {
  let dir = data_dir(app)?;
  let saved = saved_choice(&dir);
  let mode = running.map(|r| r.mode).or(saved.mode);
  let account = running.map_or(saved.account, |r| r.account.clone()).filter(|_| mode == Some(Mode::Company));
  Ok(Info {
    available: command(app).is_some(),
    mode,
    url: running.map(|r| format!("http://127.0.0.1:{}", r.ready.port)),
    token: running.map(|r| r.ready.token.clone()),
    keys: keys_set(&mode.map_or(Ok(dir.clone()), |m| home(&dir, m, account.as_ref()))?),
    account,
    google: google_ready(app, &dir),
  })
}

/// Notes a server that stopped by itself. After a few times in a row, starting it again won't help.
fn crashed(held: &mut Held, dir: &Path, now: Instant) {
  let Some(mut gone) = held.running.take() else { return };
  let how = gone.child.try_wait().ok().flatten();
  held.crashes.retain(|at| now.duration_since(*at) < CRASHES_WITHIN);
  held.crashes.push(now);
  if held.crashes.len() >= CRASHES {
    held.stuck = Some(crashing(dir, how));
  }
}

fn crashing(dir: &Path, how: Option<std::process::ExitStatus>) -> Problem {
  let log = log_of(dir);
  let why = reason(&log).unwrap_or_else(|| how.map_or("It didn't say why.".into(), |how| format!("It didn't say why ({how}).")));
  Problem { kind: "crashing".into(), message: format!("{why}\nFull log: {}", log.display()), copy: None }
}

/// With `run`, starts the one chosen before, unless it's already running.
fn look(held: &mut Held, at: &Place, run: bool, again: bool) -> Result<(), Problem> {
  if again {
    (held.crashes, held.stuck) = Default::default();
  }
  if held.running.as_mut().is_some_and(|r| matches!(r.child.try_wait(), Ok(None))) {
    return Ok(());
  }
  if let Some((mode, account)) = held.running.as_ref().map(|r| (r.mode, r.account.clone())) {
    crashed(held, &home(&at.base, mode, account.as_ref())?, Instant::now());
  }
  let Choice { mode, account } = saved_choice(&at.base);
  let (true, true, Some(mode)) = (run, (at.command)().is_some(), mode) else { return Ok(()) };
  // The page asks again and again. The answer stays the same until the founder presses "Try again".
  if let Some(stuck) = &held.stuck {
    return Err(stuck.clone());
  }
  held.running = Some(start(at, mode, account).inspect_err(|problem| held.stuck = Some(problem.clone()))?);
  Ok(())
}

fn choose(held: &mut Held, at: &Place, mode: Option<Mode>, fresh: bool, account: Option<Account>, remember: bool) -> Result<(), Problem> {
  let account = whose(mode, account, saved_choice(&at.base).account);
  (held.crashes, held.stuck) = Default::default();
  stop(held.running.take());
  if fresh && mode == Some(Mode::Demo) {
    forget_demo(&at.base)?;
  }
  if let Some(mode) = mode {
    home(&at.base, mode, account.as_ref())?; // a wrong account is refused before it is remembered
  }
  if remember {
    save_choice(&at.base, mode, account.clone())?;
  }
  if let Some(mode) = mode {
    held.running = Some(start(at, mode, account)?);
  }
  Ok(())
}

fn change_keys(held: &mut Held, at: &Place, values: &BTreeMap<String, String>) -> Result<(), Problem> {
  let open = held.running.as_ref().map(|r| (r.mode, r.account.clone()));
  let dir = open.as_ref().map_or(Ok(at.base.clone()), |(mode, account)| home(&at.base, *mode, account.as_ref()))?;
  save_keys(&dir.join("keys.env"), values)?;
  if let Some((mode, account)) = open {
    stop(held.running.take());
    held.running = Some(start(at, mode, account)?);
  }
  Ok(())
}

fn open_copy(held: &mut Held, at: &Place) -> Result<(), Problem> {
  let Choice { mode, account } = saved_choice(&at.base);
  if mode != Some(Mode::Company) {
    return Err("Only your own company has earlier copies.".into());
  }
  stop(held.running.take());
  (held.crashes, held.stuck) = Default::default();
  restore(&home(&at.base, Mode::Company, account.as_ref())?)?;
  held.running = Some(start(at, Mode::Company, account)?);
  Ok(())
}

fn forget_demo(dir: &Path) -> Result<(), String> {
  for name in ["demo.db", "demo.db-journal", "demo.db-wal", "demo.db-shm"] {
    match fs::remove_file(dir.join(name)) {
      Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("Can't reset the sample company: {e}")),
      _ => {}
    }
  }
  Ok(())
}

fn save_keys(path: &Path, values: &BTreeMap<String, String>) -> Result<(), String> {
  let now = read_keys(path).map_err(|e| format!("Can't read the keys you have now, so nothing was changed: {e}"))?;
  write_private(path, &with_keys(&now, values)?).map_err(|e| format!("Can't save your keys: {e}"))
}

/// Does something with the server, and tells the window how things are after it.
fn then_tell(app: &AppHandle, server: &LocalServer, work: impl FnOnce(&mut Held, &Place) -> Result<(), Problem>) -> Result<Info, Problem> {
  let mut held = lock(server);
  work(&mut held, &Place { base: data_dir(app)?, command: &|| command(app) })?;
  Ok(info(app, held.running.as_ref())?)
}

/// Tells the window about the server. With `start`, also starts the one chosen before, unless it's already running.
/// `again` is the founder asking for another try after it stopped too often.
#[tauri::command(async)]
pub fn local_server(app: AppHandle, server: State<'_, LocalServer>, start: bool, again: Option<bool>) -> Result<Info, Problem> {
  then_tell(&app, &server, |held, at| look(held, at, start, again == Some(true)))
}

/// Switches to the sample company, the founder's own, or (with no mode) to a server somewhere else.
/// `account` opens the company of who signed in. `fresh` starts the sample company over, and never touches a real one.
/// With `remember` off, the next start doesn't know about it: a sign-in needs a server before there is an account.
#[tauri::command(async)]
pub fn local_server_choose(
  app: AppHandle,
  server: State<'_, LocalServer>,
  mode: Option<Mode>,
  fresh: bool,
  account: Option<Account>,
  remember: Option<bool>,
) -> Result<Info, Problem> {
  then_tell(&app, &server, |held, at| choose(held, at, mode, fresh, account, remember != Some(false)))
}

/// Saves keys and restarts the server, so it uses them.
#[tauri::command(async)]
pub fn local_server_keys(app: AppHandle, server: State<'_, LocalServer>, values: BTreeMap<String, String>) -> Result<Info, Problem> {
  then_tell(&app, &server, |held, at| change_keys(held, at, &values))
}

/// Opens the newest copy of the founder's database, after the one in use turned out to be damaged.
#[tauri::command(async)]
pub fn local_server_restore(app: AppHandle, server: State<'_, LocalServer>) -> Result<Info, Problem> {
  then_tell(&app, &server, open_copy)
}

/// Shows the folder with the founder's data in Finder or Explorer.
#[tauri::command(async)]
pub fn local_server_folder(app: AppHandle) -> Result<(), String> {
  use tauri_plugin_opener::OpenerExt;
  let base = data_dir(&app)?;
  let Choice { mode, account } = saved_choice(&base);
  let dir = home(&base, mode.unwrap_or(Mode::Company), account.as_ref())?;
  app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| format!("Can't open {}: {e}", dir.display()))
}

#[cfg(test)]
mod tests {
  use super::*;

  fn values(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
  }

  fn account(id: &str) -> Account {
    Account { id: id.into(), email: "ada@b.co".into(), name: "Ada".into() }
  }

  #[test]
  fn each_account_has_its_own_folder_and_no_other() {
    let dir = std::env::temp_dir().join(format!("fundaos-accounts-{}", std::process::id()));
    let mine = home(&dir, Mode::Company, Some(&account("a1b2"))).unwrap();
    assert_eq!(mine, dir.join("accounts").join("a1b2"));
    assert!(mine.is_dir());
    assert_eq!(home(&dir, Mode::Company, None).unwrap(), dir);
    assert_eq!(home(&dir, Mode::Demo, Some(&account("a1b2"))).unwrap(), dir);
    for bad in ["", "..", "a/b", "a\\b", "../../x", "A1", "c:", &"a".repeat(65)] {
      assert!(home(&dir, Mode::Company, Some(&account(bad))).is_err(), "{bad}");
    }
    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn looking_at_the_sample_company_keeps_the_account() {
    let ada = || Some(account("a1"));
    assert_eq!(whose(Some(Mode::Demo), None, ada()), ada());
    assert_eq!(whose(Some(Mode::Company), None, ada()), ada());
    assert_eq!(whose(Some(Mode::Company), Some(account("b2")), ada()), Some(account("b2")));
    assert_eq!(whose(None, None, ada()), None);
    assert_eq!(whose(Some(Mode::Company), None, None), None);
  }

  #[test]
  fn a_choice_from_before_accounts_still_opens() {
    let dir = std::env::temp_dir().join(format!("fundaos-choice-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("choice.json"), r#"{"mode":"company"}"#).unwrap();
    let before = saved_choice(&dir);
    assert!(before.mode == Some(Mode::Company) && before.account.is_none());
    save_choice(&dir, Some(Mode::Company), Some(account("a1"))).unwrap();
    assert_eq!(saved_choice(&dir).account, Some(account("a1")));
    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn google_needs_both_halves() {
    assert!(names_google("GOOGLE_CLIENT_ID=a\nGOOGLE_CLIENT_SECRET=b\n"));
    assert!(!names_google("GOOGLE_CLIENT_ID=a\nGOOGLE_CLIENT_SECRET=\n"));
    assert!(!names_google("# GOOGLE_CLIENT_ID=a\nGOOGLE_CLIENT_SECRET=b\n"));
  }

  #[test]
  fn keys_are_replaced_and_other_lines_stay() {
    let before = "# mine\nNANGO_HOST=http://x\nSTRIPE_API_KEY=old\nGITHUB_TOKEN=g\n";
    let after = with_keys(before, &values(&[("STRIPE_API_KEY", " rk_new "), ("GITHUB_TOKEN", "")])).unwrap();
    assert_eq!(after, "# mine\nNANGO_HOST=http://x\nSTRIPE_API_KEY=rk_new\n");
  }

  #[test]
  fn a_key_cannot_add_lines_or_other_settings() {
    assert!(with_keys("", &values(&[("STRIPE_API_KEY", "a\nDEMO_MODE=true")])).is_err());
    assert!(with_keys("", &values(&[("STRIPE_API_KEY", "a b")])).is_err());
    assert!(with_keys("", &values(&[("DATABASE_URL", "x")])).is_err());
    assert!(with_keys("", &values(&[("GMAIL_ADDRESS", "a@b.co\nDEMO_MODE=true")])).is_err());
  }

  #[test]
  fn google_values_are_saved_as_they_are_used() {
    let url = "https://calendar.google.com/calendar/ical/ada%40b.co/private-a=b/basic.ics";
    let pasted = values(&[("GMAIL_APP_PASSWORD", " abcd efgh\u{a0}ijkl mnop\n"), ("CALENDAR_ICS_URL", url)]);
    let text = with_keys("", &pasted).unwrap();
    assert_eq!(text, format!("CALENDAR_ICS_URL={url}\nGMAIL_APP_PASSWORD=abcdefghijklmnop\n"));
    assert_eq!(text.lines().filter_map(key_name).collect::<Vec<_>>(), ["CALENDAR_ICS_URL", "GMAIL_APP_PASSWORD"]);
  }

  #[cfg(unix)]
  #[test]
  fn only_this_account_can_read_the_keys() {
    use std::os::unix::fs::PermissionsExt;
    let path = std::env::temp_dir().join(format!("fundaos-keys-{}.env", std::process::id()));
    fs::write(&path, "old").unwrap();
    write_private(&path, "new").unwrap();
    assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    assert_eq!(fs::read_to_string(&path).unwrap(), "new");
    fs::remove_file(path).unwrap();
  }

  #[test]
  fn the_reason_is_the_line_that_names_an_error() {
    let dir = folder("reason");
    let log = log_of(&dir);
    let long = "Traceback (most recent call last):\n  File \"x.py\", line 3\nsqlalchemy.exc.OperationalError: (sqlite3.OperationalError) disk is full\n[SQL: PRAGMA x]\n(Background on this error at: https://sqlalche.me/e/21/4xp6)\nERROR:    Application startup failed. Exiting.\n";
    fs::write(&log, long).unwrap();
    assert_eq!(reason(&log).unwrap(), "OperationalError: (sqlite3.OperationalError) disk is full");
    fs::write(&log, "INFO:     Started server process [1]\nERROR:    Application startup failed. Exiting.\n").unwrap();
    assert_eq!(reason(&log), None);
    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn older_logs_are_kept_and_only_a_few() {
    let dir = folder("logs");
    for n in 0..6 {
      write!(fresh_log(&dir).unwrap(), "run {n}").unwrap();
    }
    let read = |name: &str| fs::read_to_string(dir.join(name)).ok();
    assert_eq!(read("server.log").unwrap(), "run 5");
    assert_eq!([read("server.log.1"), read("server.log.2"), read("server.log.3")].map(Option::unwrap), ["run 4", "run 3", "run 2"]);
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 4);
    drop(fresh_log(&dir).unwrap());
    drop(fresh_log(&dir).unwrap()); // one that said nothing doesn't push out one that did
    assert_eq!(read("server.log.1").unwrap(), "run 5");
    #[cfg(unix)]
    {
      use std::os::unix::fs::PermissionsExt;
      assert_eq!(fs::metadata(log_of(&dir)).unwrap().permissions().mode() & 0o777, 0o600);
    }
    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn saving_a_key_never_loses_the_others() {
    let dir = folder("keys");
    let path = dir.join("keys.env");
    let utf16 = |text: &str| [0xff, 0xfe].into_iter().chain(text.encode_utf16().flat_map(u16::to_le_bytes)).collect::<Vec<u8>>();
    for before in [b"# caf\xe9\nSTRIPE_API_KEY=rk_mine\n".to_vec(), "# caf\u{e9}\nSTRIPE_API_KEY=rk_mine\n".into(), b"\xef\xbb\xbf# caf\xc3\xa9\r\nSTRIPE_API_KEY=rk_mine\r\n".to_vec(), utf16("# caf\u{e9}\r\nSTRIPE_API_KEY=rk_mine\r\n")] {
      fs::write(&path, before).unwrap();
      assert_eq!(keys_set(&dir), ["STRIPE_API_KEY"]);
      save_keys(&path, &values(&[("GITHUB_TOKEN", "ghp_new")])).unwrap();
      assert_eq!(fs::read_to_string(&path).unwrap(), "# caf\u{e9}\nSTRIPE_API_KEY=rk_mine\nGITHUB_TOKEN=ghp_new\n");
    }
    // One that can't be read at all is left alone.
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    assert!(save_keys(&path, &values(&[("GITHUB_TOKEN", "x")])).unwrap_err().contains("nothing was changed"));
    assert!(path.is_dir());
    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn a_copy_takes_the_place_of_a_damaged_file_and_nothing_is_lost() {
    let dir = folder("restore");
    let write = |name: &str, text: &str| fs::write(dir.join(name), text).unwrap();
    write("company.db", "damaged");
    assert!(restore(&dir).unwrap_err().contains("no earlier copy"));
    assert_eq!(fs::read_to_string(dir.join("company.db")).unwrap(), "damaged");

    fs::create_dir(dir.join("backups")).unwrap();
    write("company.db-wal", "unsaved");
    write("backups/company-20261223T080000.db", "older");
    write("backups/company-20261224T080000.db", "good");
    write("backups/copying.new", "half");
    assert!(newest_copy(&dir).is_some());
    restore(&dir).unwrap();
    assert_eq!(fs::read_to_string(dir.join("company.db")).unwrap(), "good");
    assert!(!dir.join("company.db-wal").exists(), "it belongs to the damaged file");
    assert_eq!(copies(&dir).len(), 2);
    let aside: Vec<_> = fs::read_dir(dir.join("backups")).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("damaged-")).map(|e| fs::read_to_string(e.path()).unwrap()).collect();
    assert!(aside.len() == 2 && aside.contains(&"damaged".into()) && aside.contains(&"unsaved".into()));
    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn the_choice_is_written_in_one_step() {
    let dir = folder("choice-file");
    save_choice(&dir, Some(Mode::Company), Some(account("a1"))).unwrap();
    // What a crash halfway leaves is beside it, and not in it.
    fs::write(dir.join("choice.new"), "{\"mode\":").unwrap();
    assert_eq!(saved_choice(&dir).account, Some(account("a1")));
    save_choice(&dir, None, None).unwrap();
    assert!(saved_choice(&dir).mode.is_none() && !dir.join("choice.new").exists());
    let _ = fs::remove_dir_all(&dir);
  }

  fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("fundaos-server-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
  }

  /// A stand-in for the server that does what the file "does" in its data folder says.
  #[cfg(unix)]
  mod with_a_server {
    use super::*;

    const FAKE: &str = r#"#!/bin/sh
echo "start $4 $(cat "$2/keys.env" 2>/dev/null | wc -l | tr -d ' ')" >> "$2/starts"
case "$(cat "$2/does" 2>/dev/null)" in
  crash) echo '{"port":1,"token":"t"}'; echo "app.main.BoomError: it broke" >&2; exit 3 ;;
  quiet) exit 3 ;;
  *) if grep -q damaged "$2/$4.db" 2>/dev/null; then echo '{"problem":"damaged","why":"file is not a database"}'; exit 1; fi
     echo '{"port":4242,"token":"secret"}'; cat > /dev/null; echo stopped >> "$2/starts" ;;
esac
"#;

    struct Desk {
      base: PathBuf,
      held: Held,
    }

    impl Desk {
      fn new(name: &str) -> Desk {
        let base = folder(name);
        fs::write(base.join("fake.sh"), FAKE).unwrap();
        Desk { base, held: Held::default() }
      }

      fn run(&mut self, work: impl FnOnce(&mut Held, &Place) -> Result<(), Problem>) -> Result<(), Problem> {
        let fake = self.base.join("fake.sh");
        let command = || {
          let mut cmd = Command::new("/bin/sh");
          cmd.arg(&fake);
          Some(cmd)
        };
        work(&mut self.held, &Place { base: self.base.clone(), command: &command })
      }

      fn write(&self, name: &str, text: &str) {
        fs::write(self.base.join(name), text).unwrap();
      }

      fn starts(&self) -> Vec<String> {
        fs::read_to_string(self.base.join("starts")).unwrap_or_default().lines().map(String::from).collect()
      }

      fn wait_until_it_ends(&mut self) {
        let _ = self.held.running.as_mut().unwrap().child.wait();
      }
    }

    impl Drop for Desk {
      fn drop(&mut self) {
        stop(self.held.running.take());
        let _ = fs::remove_dir_all(&self.base);
      }
    }

    #[test]
    fn it_starts_what_was_chosen_and_stops_when_asked() {
      let mut desk = Desk::new("start");
      desk.run(|held, at| look(held, at, true, false)).unwrap();
      assert!(desk.held.running.is_none(), "nothing was chosen yet");
      desk.run(|held, at| choose(held, at, Some(Mode::Demo), false, None, true)).unwrap();
      let ready = &desk.held.running.as_ref().unwrap().ready;
      assert_eq!((ready.port, ready.token.as_str()), (4242, "secret"));
      desk.run(|held, at| look(held, at, true, false)).unwrap();
      assert_eq!(desk.starts(), ["start demo 0"], "one that runs isn't started again");

      stop(desk.held.running.take());
      assert_eq!(desk.starts().last().unwrap(), "stopped", "it got to finish");
      desk.run(|held, at| look(held, at, false, false)).unwrap();
      assert!(desk.held.running.is_none());
      desk.run(|held, at| look(held, at, true, false)).unwrap();
      assert!(desk.held.running.is_some());
    }

    #[test]
    fn choosing_switches_servers_and_remembers_it() {
      let mut desk = Desk::new("choose");
      desk.run(|held, at| choose(held, at, Some(Mode::Company), false, Some(account("a1")), true)).unwrap();
      let own = desk.base.join("accounts/a1");
      assert!(own.join("starts").exists() && own.join("account.json").exists() && own.join("server.log").exists());
      // Only to sign in with, so the next start doesn't know about it.
      desk.run(|held, at| choose(held, at, Some(Mode::Demo), false, None, false)).unwrap();
      assert!(saved_choice(&desk.base).mode == Some(Mode::Company));
      // Starting the sample over leaves the company alone.
      for name in ["demo.db", "demo.db-wal", "company.db"] {
        desk.write(name, "x");
      }
      desk.run(|held, at| choose(held, at, Some(Mode::Demo), true, None, true)).unwrap();
      assert!(!desk.base.join("demo.db").exists() && !desk.base.join("demo.db-wal").exists() && desk.base.join("company.db").exists());
      assert_eq!(saved_choice(&desk.base).account, Some(account("a1")));
      assert!(desk.run(|held, at| choose(held, at, Some(Mode::Company), false, Some(account("../x")), true)).is_err());
      assert!(saved_choice(&desk.base).mode == Some(Mode::Demo), "a wrong account isn't remembered");
      desk.run(|held, at| choose(held, at, None, false, None, true)).unwrap();
      assert!(desk.held.running.is_none() && saved_choice(&desk.base).mode.is_none());
    }

    #[test]
    fn saving_keys_starts_it_again_with_them() {
      let mut desk = Desk::new("save-keys");
      desk.run(|held, at| choose(held, at, Some(Mode::Company), false, None, true)).unwrap();
      desk.run(|held, at| change_keys(held, at, &values(&[("STRIPE_API_KEY", "rk_1")]))).unwrap();
      assert_eq!(desk.starts(), ["start company 0", "stopped", "start company 1"]);
      assert!(desk.run(|held, at| change_keys(held, at, &values(&[("NOT_A_KEY", "x")]))).is_err());
      assert_eq!(desk.starts().len(), 3, "a wrong key doesn't stop it");
    }

    #[test]
    fn one_that_keeps_stopping_is_left_alone_until_the_founder_asks() {
      let mut desk = Desk::new("crash");
      desk.write("does", "crash");
      desk.run(|held, at| choose(held, at, Some(Mode::Company), false, None, true)).unwrap();
      let mut last = Ok(());
      for _ in 0..6 {
        if desk.held.running.is_some() {
          desk.wait_until_it_ends();
        }
        last = desk.run(|held, at| look(held, at, true, false));
      }
      let problem = last.unwrap_err();
      assert_eq!(problem.kind, "crashing");
      assert!(problem.message.starts_with("BoomError: it broke"), "{}", problem.message);
      assert_eq!(desk.starts().len(), CRASHES);
      assert!(fs::read_to_string(desk.base.join("server.log.1")).unwrap().contains("BoomError"));
      desk.write("does", "");
      desk.run(|held, at| look(held, at, true, true)).unwrap();
      assert!(desk.held.running.is_some() && desk.held.crashes.is_empty());
    }

    #[test]
    fn a_crash_now_and_then_is_only_started_again() {
      let mut desk = Desk::new("now-and-then");
      desk.write("does", "crash");
      desk.run(|held, at| choose(held, at, Some(Mode::Company), false, None, true)).unwrap();
      for _ in 0..4 {
        desk.wait_until_it_ends();
        desk.run(|held, at| look(held, at, true, false)).unwrap();
        for at in &mut desk.held.crashes {
          *at -= CRASHES_WITHIN / 2;
        }
      }
    }

    #[test]
    fn a_damaged_database_can_be_exchanged_for_its_copy() {
      let mut desk = Desk::new("damaged");
      desk.write("company.db", "damaged");
      let start = |held: &mut Held, at: &Place| look(held, at, true, false);
      save_choice(&desk.base, Some(Mode::Company), None).unwrap();
      let problem = desk.run(start).unwrap_err();
      assert_eq!((problem.kind.as_str(), problem.copy), ("damaged", None));
      assert_eq!(problem.message, "The file with your company's data is damaged (file is not a database).");
      assert_eq!(desk.run(start).unwrap_err(), problem);
      assert_eq!(desk.starts().len(), 1, "asking again gives the same answer, without starting it");
      assert!(desk.run(open_copy).is_err());

      fs::create_dir(desk.base.join("backups")).unwrap();
      desk.write("backups/company-20261224T080000.db", "good");
      assert!(desk.run(|held, at| look(held, at, true, true)).unwrap_err().copy.is_some());
      desk.run(open_copy).unwrap();
      assert!(desk.held.running.is_some());
      assert_eq!(fs::read_to_string(desk.base.join("company.db")).unwrap(), "good");
    }

    #[test]
    fn a_damaged_sample_company_starts_over() {
      let mut desk = Desk::new("damaged-demo");
      desk.write("demo.db", "damaged");
      desk.write("company.db", "damaged too");
      desk.run(|held, at| choose(held, at, Some(Mode::Demo), false, None, true)).unwrap();
      assert!(desk.held.running.is_some() && !desk.base.join("demo.db").exists());
      assert_eq!(fs::read_to_string(desk.base.join("company.db")).unwrap(), "damaged too");
    }

    #[test]
    fn one_that_says_nothing_is_an_error_with_a_place_to_look() {
      let mut desk = Desk::new("quiet");
      desk.write("does", "quiet");
      let problem = desk.run(|held, at| choose(held, at, Some(Mode::Demo), false, None, true)).unwrap_err();
      assert!(problem.kind.is_empty() && problem.message.contains("It didn't say why") && problem.message.contains("server.log"));
    }
  }
}
