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

struct Running {
  child: Child,
  mode: Mode,
  account: Option<Account>,
  ready: Ready,
}

#[derive(Default)]
pub struct LocalServer(Mutex<Option<Running>>);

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

fn lock(server: &LocalServer) -> MutexGuard<'_, Option<Running>> {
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

fn last_lines(log: &Path) -> String {
  let text = fs::read(log).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
  let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
  lines[lines.len().saturating_sub(3)..].join("\n")
}

fn start(app: &AppHandle, mode: Mode, account: Option<Account>) -> Result<Running, String> {
  let dir = home(&data_dir(app)?, mode, account.as_ref())?;
  if let Some(who) = account.as_ref().filter(|_| mode == Mode::Company) {
    let text = serde_json::to_string(who).map_err(|e| e.to_string())?;
    write_private(&dir.join("account.json"), &text).map_err(|e| format!("Can't save your account: {e}"))?;
  }
  let log = dir.join("server.log");
  let log_file = fs::File::create(&log).map_err(|e| format!("Can't write {}: {e}", log.display()))?;
  let mut cmd = command(app).ok_or("This build of FundaOS doesn't include the server.")?;
  cmd
    .arg("--data-dir")
    .arg(&dir)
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
  match line.as_ref().map(|l| serde_json::from_str::<Ready>(l)) {
    Ok(Ok(ready)) => Ok(Running { child, mode, account, ready }),
    other => {
      let _ = child.kill();
      let _ = child.wait();
      let why = if other.is_err() { "It took too long.".to_string() } else { last_lines(&log) };
      Err(format!("The server on this computer couldn't start. {why}\nFull log: {}", log.display()))
    }
  }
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
    stop(guard.take());
  }
}

fn saved_choice(dir: &Path) -> Choice {
  fs::read_to_string(dir.join("choice.json")).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

fn save_choice(dir: &Path, mode: Option<Mode>, account: Option<Account>) -> Result<(), String> {
  let text = serde_json::to_string(&Choice { mode, account }).map_err(|e| e.to_string())?;
  fs::write(dir.join("choice.json"), text).map_err(|e| format!("Can't save your choice: {e}"))
}

fn key_name(line: &str) -> Option<&str> {
  let (name, value) = line.split_once('=')?;
  (!value.trim().is_empty() && !name.trim_start().starts_with('#')).then(|| name.trim())
}

fn keys_set(dir: &Path) -> Vec<String> {
  let text = fs::read_to_string(dir.join("keys.env")).unwrap_or_default();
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
  [Ok(dir.join("keys.env")), packed].into_iter().flatten().any(|path| fs::read_to_string(path).is_ok_and(|text| names_google(&text)))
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

/// Tells the window about the server. With `start`, also starts the one chosen before, unless it's already running.
#[tauri::command(async)]
pub fn local_server(app: AppHandle, server: State<'_, LocalServer>, start: bool) -> Result<Info, String> {
  let mut guard = lock(&server);
  let alive = guard.as_mut().is_some_and(|r| matches!(r.child.try_wait(), Ok(None)));
  if !alive {
    *guard = None;
    if start && command(&app).is_some() {
      let Choice { mode, account } = saved_choice(&data_dir(&app)?);
      if let Some(mode) = mode {
        *guard = Some(self::start(&app, mode, account)?);
      }
    }
  }
  info(&app, guard.as_ref())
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
) -> Result<Info, String> {
  let mut guard = lock(&server);
  let dir = data_dir(&app)?;
  let account = whose(mode, account, saved_choice(&dir).account);
  stop(guard.take());
  if fresh && mode == Some(Mode::Demo) {
    for name in ["demo.db", "demo.db-journal", "demo.db-wal", "demo.db-shm"] {
      match fs::remove_file(dir.join(name)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("Can't reset the sample company: {e}")),
        _ => {}
      }
    }
  }
  if let Some(mode) = mode {
    home(&dir, mode, account.as_ref())?; // a wrong account is refused before it is remembered
  }
  if remember != Some(false) {
    save_choice(&dir, mode, account.clone())?;
  }
  if let Some(mode) = mode {
    *guard = Some(start(&app, mode, account)?);
  }
  info(&app, guard.as_ref())
}

/// Saves keys and restarts the server, so it uses them.
#[tauri::command(async)]
pub fn local_server_keys(app: AppHandle, server: State<'_, LocalServer>, values: BTreeMap<String, String>) -> Result<Info, String> {
  let mut guard = lock(&server);
  let open = guard.as_ref().map(|r| (r.mode, r.account.clone()));
  let base = data_dir(&app)?;
  let dir = open.as_ref().map_or(Ok(base.clone()), |(mode, account)| home(&base, *mode, account.as_ref()))?;
  let path = dir.join("keys.env");
  let text = with_keys(&fs::read_to_string(&path).unwrap_or_default(), &values)?;
  write_private(&path, &text).map_err(|e| format!("Can't save your keys: {e}"))?;
  if let Some((mode, account)) = open {
    stop(guard.take());
    *guard = Some(start(&app, mode, account)?);
  }
  info(&app, guard.as_ref())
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
}
