//! The wire to the dictation helper, the small app that holds the microphone so that 10db, and with
//! it what an agent runs, never does (`dictation-helper/`). Opened through Launch Services it counts
//! as itself; it connects to a socket made for this one recording and, once it has checked that this
//! process is 10db, records and sends back one JSON event per line.

use std::fs::DirBuilder;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::fs::DirBuilderExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// How long a helper has, from being opened, to say it can record.
const READY_WITHIN: Duration = Duration::from_secs(5);
/// The most of one line that is read, and the most characters of what was heard.
const LONGEST_LINE: u64 = 256 * 1024;
const MOST_HEARD: usize = 100_000;

/// What a recording tells the window, as the helper sends it. `done` and `failed` are the last.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum DictationEvent {
    Preparing { what: Preparing },
    Listening,
    Level { value: f64 },
    Words { text: String },
    Done { text: String },
    Failed { code: Failure },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Preparing {
    Permission,
    Download,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Failure {
    Denied,
    NoMicrophone,
    Engine,
    /// The shell's own: the helper's socket ended early or said something unreadable.
    Helper,
}

impl DictationEvent {
    pub fn is_last(&self) -> bool {
        matches!(self, Self::Done { .. } | Self::Failed { .. })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Answer {
    Ready,
    Unsupported,
}

/// Why there is no helper to record with.
#[derive(Debug)]
pub enum Unavailable {
    /// It says this Mac can't, refused, or is not there: asking again would change nothing.
    Settled,
    /// It was too slow or could not be opened this time.
    ThisTime,
}

impl From<io::Error> for Unavailable {
    fn from(error: io::Error) -> Self {
        eprintln!("10db: the dictation helper did not start: {error}");
        Self::ThisTime
    }
}

/// A helper that has said it can record.
pub struct Helper {
    pub socket: UnixStream,
    pub events: BufReader<UnixStream>,
}

/// Opens the helper and speaks up to its answer. Blocks for at most `READY_WITHIN`; a helper that
/// comes later finds its socket closed and exits.
pub fn open(helper: &Path) -> Result<Helper, Unavailable> {
    if !helper.is_dir() {
        return Err(Unavailable::Settled);
    }
    let deadline = Instant::now() + READY_WITHIN;
    let socket = accept(helper, deadline)?;
    greet(socket, deadline)
}

/// The helper's connection to a socket in a folder of this user's alone, both gone once it is made.
fn accept(helper: &Path, deadline: Instant) -> Result<UnixStream, Unavailable> {
    static MADE: AtomicU32 = AtomicU32::new(0);
    // A socket's path must stay under 104 bytes, so both names are short.
    let folder: PathBuf = std::env::temp_dir().join(format!(
        "10db-{}-{}",
        std::process::id(),
        MADE.fetch_add(1, Ordering::Relaxed)
    ));
    // One left by an earlier run that had this pid.
    let _ = std::fs::remove_dir_all(&folder);
    DirBuilder::new().mode(0o700).create(&folder)?;
    let path = folder.join("s");
    let connection = listen_and_launch(helper, &path, deadline);
    let _ = std::fs::remove_dir_all(&folder);
    connection
}

fn listen_and_launch(
    helper: &Path,
    path: &Path,
    deadline: Instant,
) -> Result<UnixStream, Unavailable> {
    let listener = UnixListener::bind(path)?;
    listener.set_nonblocking(true)?;
    // `open` makes the helper its own app to macOS, rather than a part of 10db.
    let opened = Command::new("/usr/bin/open")
        .args(["-n", "-g", "-j", "-a"])
        .arg(helper)
        .arg("--args")
        .arg(path)
        .stdin(Stdio::null())
        .status()?;
    if !opened.success() {
        eprintln!("10db: could not open the dictation helper: open ended with {opened}");
        return Err(Unavailable::ThisTime);
    }
    loop {
        match listener.accept() {
            Ok((socket, _)) => {
                socket.set_nonblocking(false)?;
                return Ok(socket);
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                if Instant::now() >= deadline {
                    return Err(Unavailable::ThisTime);
                }
                thread::sleep(Duration::from_millis(10));
            }
            Err(error) => return Err(error.into()),
        }
    }
}

/// `H`, the helper's challenge sent back, then its answer. The helper checks who this is between
/// them, and closes without a word when it will not serve.
fn greet(mut socket: UnixStream, deadline: Instant) -> Result<Helper, Unavailable> {
    let mut events = BufReader::new(socket.try_clone()?);
    let mut challenge = [0; 32];
    let answer = (|| {
        socket.write_all(b"H")?;
        within(&socket, deadline)?;
        events.read_exact(&mut challenge)?;
        socket.write_all(&challenge)?;
        within(&socket, deadline)?;
        read_line(&mut events)
    })();
    let answer = answer.map_err(|error| match error.kind() {
        io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut => Unavailable::ThisTime,
        _ => Unavailable::Settled,
    })?;
    match serde_json::from_str::<Answer>(&answer) {
        Ok(Answer::Ready) => {
            socket.set_read_timeout(None)?;
            Ok(Helper { socket, events })
        }
        Ok(Answer::Unsupported) | Err(_) => Err(Unavailable::Settled),
    }
}

/// Gives the next read what is left until the deadline.
fn within(socket: &UnixStream, deadline: Instant) -> io::Result<()> {
    let left = deadline.saturating_duration_since(Instant::now());
    if left.is_zero() {
        return Err(io::ErrorKind::TimedOut.into());
    }
    socket.set_read_timeout(Some(left))
}

/// One whole line. The socket ending first, or a line too long, is an error.
fn read_line(reader: &mut impl BufRead) -> io::Result<String> {
    let mut line = String::new();
    reader.take(LONGEST_LINE).read_line(&mut line)?;
    if line.ends_with('\n') {
        Ok(line)
    } else {
        Err(io::ErrorKind::UnexpectedEof.into())
    }
}

/// The next event, or `None` when the socket ends or what comes is not one.
pub fn read_event(reader: &mut impl BufRead) -> Option<DictationEvent> {
    let event = serde_json::from_str(&read_line(reader).ok()?).ok()?;
    match &event {
        DictationEvent::Words { text } | DictationEvent::Done { text }
            if text.chars().count() > MOST_HEARD =>
        {
            None
        }
        _ => Some(event),
    }
}
