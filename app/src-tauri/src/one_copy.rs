//! Keeps a second copy of the app from opening. Two would each run a server on the same data.
//!
//! The first one holds a lock on a file, which the system lets go of however the app ends, and listens on this
//! computer only. The second one tells it to come to the front, and closes.

use std::fs::{File, OpenOptions, TryLockError};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// How long the one that is closing can take to stop its programs and its server.
const CLOSING: Duration = Duration::from_secs(8);

/// Dropping this lets another copy open.
pub struct OnlyCopy {
  _lock: File,
  listener: TcpListener,
  closing: Arc<AtomicBool>,
}

/// None when another copy is open. It has then been told to show itself.
pub fn only_copy(dir: &Path) -> std::io::Result<Option<OnlyCopy>> {
  std::fs::create_dir_all(dir)?;
  let lock = OpenOptions::new().create(true).truncate(false).write(true).open(dir.join("open.lock"))?;
  // Beside the lock, because Windows doesn't let anyone else read a locked file.
  let place = dir.join("open.port");
  let deadline = Instant::now() + CLOSING;
  loop {
    match lock.try_lock() {
      Ok(()) => break,
      Err(TryLockError::Error(e)) => return Err(e),
      Err(TryLockError::WouldBlock) => {}
    }
    // Someone who quits and opens the app again right away gets the new one, not a window that is going away.
    if knock(&place).is_some() || Instant::now() > deadline {
      return Ok(None);
    }
    std::thread::sleep(Duration::from_millis(100));
  }
  let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
  std::fs::write(place, listener.local_addr()?.port().to_string())?;
  Ok(Some(OnlyCopy { _lock: lock, listener, closing: Arc::default() }))
}

/// Asks the open copy to show itself. None when it doesn't answer.
fn knock(place: &Path) -> Option<()> {
  let port: u16 = std::fs::read_to_string(place).ok()?.trim().parse().ok()?;
  let mut stream = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), Duration::from_secs(1)).ok()?;
  stream.set_read_timeout(Some(Duration::from_secs(1))).ok()?;
  stream.write_all(b"show").ok()?;
  let mut answer = [0u8; 2];
  stream.read_exact(&mut answer).ok()?;
  (&answer == b"ok").then_some(())
}

impl OnlyCopy {
  /// Runs `show` each time someone tries to open another copy.
  pub fn listen(&self, show: impl Fn() + Send + 'static) -> std::io::Result<()> {
    let listener = self.listener.try_clone()?;
    let closing = self.closing.clone();
    std::thread::spawn(move || {
      for stream in listener.incoming() {
        let Ok(mut stream) = stream else { continue };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
        let mut said = [0u8; 4];
        // A page in a browser can reach this too, and must not be able to bring the window up.
        if stream.read_exact(&mut said).is_err() || &said != b"show" || closing.load(Ordering::Relaxed) {
          continue;
        }
        show();
        let _ = stream.write_all(b"ok");
      }
    });
    Ok(())
  }

  /// This copy is on its way out, so the next one shouldn't rely on it.
  pub fn close(&self) {
    self.closing.store(true, Ordering::Relaxed);
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn folder(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("fundaos-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
  }

  #[test]
  fn a_second_copy_shows_the_first_one_and_closes() {
    let dir = folder("second");
    let first = only_copy(&dir).unwrap().expect("the first one opens");
    let (tx, shown) = std::sync::mpsc::channel();
    first.listen(move || tx.send(()).unwrap()).unwrap();

    assert!(only_copy(&dir).unwrap().is_none());
    shown.recv_timeout(Duration::from_secs(10)).expect("the first one is shown");

    let port = std::fs::read_to_string(dir.join("open.port")).unwrap().parse::<u16>().unwrap();
    TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap().write_all(b"GET / HTTP/1.1\r\n\r\n").unwrap();
    assert!(shown.recv_timeout(Duration::from_secs(2)).is_err());
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn opening_it_again_while_it_closes_waits() {
    let dir = folder("again");
    let first = only_copy(&dir).unwrap().unwrap();
    first.listen(|| panic!("it is closing")).unwrap();
    first.close();
    let again = std::thread::spawn({
      let dir = dir.clone();
      move || only_copy(&dir).unwrap().is_some()
    });
    std::thread::sleep(Duration::from_millis(500));
    assert!(!again.is_finished());
    drop(first);
    assert!(again.join().unwrap());
    let _ = std::fs::remove_dir_all(&dir);
  }
}
