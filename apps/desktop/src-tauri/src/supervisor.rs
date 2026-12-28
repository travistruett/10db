//! Keeps the daemon sidecar running: spawn it, wait, restart with backoff, stop it on quit.

use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use crate::connection::read_runtime_info;
use crate::startup_status::{
    ExitReport, StartupStatus, describe_exit, log_tail, now_ms, read_boot_steps, updating_to,
};
use crate::window_token::{OwnDaemon, WindowToken};

/// The first restart delay after a crash; each further crash doubles it.
pub const BACKOFF_BASE: Duration = Duration::from_millis(500);
/// The longest wait between restarts.
pub const BACKOFF_MAX: Duration = Duration::from_secs(30);
/// A daemon that ran this long before exiting counts as healthy; the backoff starts over.
pub const HEALTHY_UPTIME: Duration = Duration::from_secs(60);
/// How long a daemon may take to write a `daemon.json` that names it before it counts as hung.
pub const START_DEADLINE: Duration = Duration::from_mins(10);
/// The longest start deadline, however many hung starts came before.
pub const START_DEADLINE_MAX: Duration = Duration::from_mins(80);
/// The daemon's exit code when another daemon already holds the data directory.
pub const EXIT_ALREADY_RUNNING: i32 = 2;
/// The daemon's exit code when its database's migrations disagree with the ones it ships.
/// Restarting can't fix that, so the supervisor stops.
pub const EXIT_SCHEMA_MISMATCH: i32 = 3;
/// The daemon's exit code when it refuses its configuration, such as a bad `TENDB_WORKTREE_ROOT`.
/// A restart would meet the same setting, so the supervisor stops.
pub const EXIT_REFUSED_CONFIG: i32 = 4;
/// How long Quit waits for the daemon to exit before killing it. Its own shutdown stops every live
/// session, each with up to 5 s for an interrupt and 5 s more after an abort, so this leaves room
/// for several sessions; killing earlier would orphan `claude` children and leave `daemon.json` behind.
const STOP_TIMEOUT: Duration = Duration::from_secs(30);
const POLL_INTERVAL: Duration = Duration::from_millis(200);
/// How often the daemon that holds the data directory is looked at while this shell waits for it.
const HOLDER_POLL: Duration = Duration::from_secs(1);
/// How long that holder may go without a /health answer before this shell starts its own daemon,
/// whose instance lock then decides whether the holder is replaced.
const HOLDER_SILENCE: Duration = Duration::from_secs(30);
/// How often the supervisor's own daemon is asked for /health once it serves.
const HEALTH_INTERVAL: Duration = Duration::from_secs(5);
/// How long that daemon may stay silent on /health before it is killed and replaced, when no freeze
/// kill came in the last `FREEZE_WINDOW`. Each one in the window doubles it, up to `FROZEN_AFTER_MAX`,
/// so a freeze that would end by itself gets to end, and a daemon truly wedged is still replaced.
pub const FROZEN_AFTER: Duration = Duration::from_secs(30);
/// The longest a daemon may stay silent before it is killed, however many freeze kills came before.
pub const FROZEN_AFTER_MAX: Duration = Duration::from_mins(8);
/// A freeze kill this long after the last one starts the threshold over.
pub const FREEZE_WINDOW: Duration = Duration::from_mins(10);
/// How long a killed daemon gets to exit before the supervisor moves on without collecting it.
const KILL_WAIT: Duration = Duration::from_secs(5);
/// How long one /health probe may take from connecting to the first bytes of the answer. A daemon
/// saturated by its sessions answers in seconds, not never, so a slow answer counts as an answer;
/// only the silence of `FROZEN_AFTER` gets a daemon killed.
const HEALTH_TIMEOUT: Duration = Duration::from_secs(10);
/// How many of the latest probes the kill's log line reports.
const PROBE_HISTORY: usize = 6;
/// The daemon's liveness route, the same one its instance lock probes.
const HEALTH_PATH: &str = "/health";
/// What a healthy daemon's /health reply starts with.
const HEALTH_OK: &[u8; 12] = b"HTTP/1.1 200";
const LOCK_FILE: &str = "daemon.lock";
/// Written beside `daemon.lock` just before a frozen daemon, or one stuck starting, is killed, so the
/// next daemon knows the restart was this shell's kill and not a crash. Its name and shape match
/// `FROZEN_KILL_FILE` in `apps/daemon/src/daemon/frozen-kill.ts`.
const FROZEN_KILL_FILE: &str = "daemon.frozen-kill";
const LOGS_DIR: &str = "logs";
const SIDECAR_LOG: &str = "sidecar.log";
/// Development and test settings of the daemon; a value in the shell's own environment must not
/// reach the packaged daemon (a fixed UI token, scripted sessions, a live-Claude, live-Codex or live-browser test
/// run, an addon path that only fits another layout). `TENDB_DEV_UI_ORIGIN` is not among them: it
/// is how the builder opts a loopback dev UI in to the installed app's daemon, which still asks for
/// its token.
const DEV_ONLY_VARS: [&str; 6] = [
    "TENDB_DEV_UI_TOKEN",
    "TENDB_FAKE_SCRIPTS",
    "TENDB_LIVE_BROWSER",
    "TENDB_LIVE_CLAUDE",
    "TENDB_LIVE_CODEX",
    "TENDB_SQLITE_BINDING",
];

/// Doubling restart delay, capped.
#[derive(Debug, Clone)]
pub struct Backoff {
    base: Duration,
    max: Duration,
    attempt: u32,
}

impl Backoff {
    #[must_use]
    pub const fn new(base: Duration, max: Duration) -> Self {
        Self {
            base,
            max,
            attempt: 0,
        }
    }

    /// The delay before the next restart; each call doubles the following one.
    pub fn next_delay(&mut self) -> Duration {
        let factor = 2_u32.saturating_pow(self.attempt);
        self.attempt = self.attempt.saturating_add(1);
        self.base.saturating_mul(factor).min(self.max)
    }

    pub fn reset(&mut self) {
        self.attempt = 0;
    }
}

/// The freeze kills of the last `FREEZE_WINDOW`, and the silence they allow the next daemon.
#[derive(Debug, Clone, Default)]
pub struct FreezeKills {
    last: Option<Instant>,
    count: u32,
}

impl FreezeKills {
    /// The kills that still count at `now`: none once the last is `FREEZE_WINDOW` old.
    fn counted(&self, now: Instant) -> u32 {
        match self.last {
            Some(last) if now.saturating_duration_since(last) < FREEZE_WINDOW => self.count,
            _ => 0,
        }
    }

    /// Notes a freeze kill at `now`.
    pub fn record(&mut self, now: Instant) {
        self.count = self.counted(now).saturating_add(1);
        self.last = Some(now);
    }

    /// How long a daemon started at `now` may stay silent on /health before it is killed.
    #[must_use]
    pub fn frozen_after(&self, now: Instant) -> Duration {
        let factor = 2_u32.saturating_pow(self.counted(now));
        FROZEN_AFTER.saturating_mul(factor).min(FROZEN_AFTER_MAX)
    }
}

/// Leaves the freeze-kill marker for the next daemon: written whole, then renamed into place.
fn write_frozen_marker(data_dir: &Path, pid: u32, frozen_after: Duration) -> io::Result<()> {
    let at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(io::Error::other)?
        .as_millis();
    let marker = serde_json::json!({
        "pid": pid,
        "at": u64::try_from(at).map_err(io::Error::other)?,
        "frozenAfterMs": u64::try_from(frozen_after.as_millis()).map_err(io::Error::other)?,
    });
    let path = data_dir.join(FROZEN_KILL_FILE);
    let staged = data_dir.join(format!("{FROZEN_KILL_FILE}.tmp"));
    fs::write(&staged, marker.to_string())?;
    fs::rename(&staged, &path)
}

/// Leaves the freeze-kill marker for `pid` before this shell kills it, reporting a write that failed.
fn mark_killed(data_dir: &Path, log_dir: &Path, pid: Option<u32>, after: Duration) {
    if let Some(pid) = pid
        && let Err(error) = write_frozen_marker(data_dir, pid, after)
    {
        report(
            log_dir,
            &format!("could not write the freeze-kill marker: {error}"),
        );
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExitPolicy {
    Restart,
    /// Another daemon holds the data directory: watch it, and start again once it is gone or silent.
    WaitForHolder,
    Stop,
}

/// What to do when the daemon exits with `code` (`None` when a signal killed it).
///
/// A clean exit (0) is restarted too unless the shell is quitting. The daemon exits 0 only on
/// SIGTERM, SIGINT or its stdin closing; the shell sets `quitting` before it sends its own SIGTERM,
/// and the self-update quits the window rather than signalling the daemon. A clean exit while the
/// window stays open was asked for by something else, and would leave the window with no daemon.
#[must_use]
pub const fn exit_policy(code: Option<i32>, quitting: bool) -> ExitPolicy {
    if quitting {
        return ExitPolicy::Stop;
    }
    match code {
        Some(EXIT_SCHEMA_MISMATCH | EXIT_REFUSED_CONFIG) => ExitPolicy::Stop,
        Some(EXIT_ALREADY_RUNNING) => ExitPolicy::WaitForHolder,
        _ => ExitPolicy::Restart,
    }
}

/// Whether a `ps` state column says the process holds nothing any more: a zombie (`Z` first) or one
/// that is exiting (`E`). An empty column is no answer, so it is not gone.
#[must_use]
pub fn stat_means_gone(stat: &str) -> bool {
    stat.starts_with('Z') || stat.contains('E')
}

/// True only on proof that `pid` no longer runs: `ps` printed a zombie or exiting state, or exited
/// 1 with no row (no such process). A `ps` that could not run, died or printed nothing says nothing.
#[must_use]
pub fn process_gone(pid: u32) -> bool {
    let Ok(output) = Command::new("/bin/ps")
        .args(["-o", "stat=", "-p", &pid.to_string()])
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .output()
    else {
        return false;
    };
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stat = stdout.split_whitespace().next().unwrap_or_default();
    match output.status.code() {
        Some(0) => stat_means_gone(stat),
        Some(1) => stat.is_empty(),
        _ => false,
    }
}

/// How long the daemon on loopback `port` took to answer `GET /health` with a 200, or `None` when
/// it did not answer that way within `timeout` in all.
fn health_probe(port: u16, timeout: Duration) -> Option<Duration> {
    let started = Instant::now();
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream = TcpStream::connect_timeout(&address, timeout).ok()?;
    stream.set_write_timeout(Some(timeout)).ok()?;
    let request = format!(
        "GET {HEALTH_PATH} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).ok()?;
    // A zero read timeout is an error, so the last millisecond is kept.
    let left = timeout
        .saturating_sub(started.elapsed())
        .max(Duration::from_millis(1));
    stream.set_read_timeout(Some(left)).ok()?;
    let mut status = [0_u8; HEALTH_OK.len()];
    stream.read_exact(&mut status).ok()?;
    (&status == HEALTH_OK).then(|| started.elapsed())
}

/// Whether the daemon on loopback `port` answers `GET /health` with a 200 in time.
fn health_answers(port: u16) -> bool {
    health_probe(port, HEALTH_TIMEOUT).is_some()
}

/// The latest probes, oldest first, as the kill's log line reports them: each answer's time, or
/// "no answer".
fn describe_probes(probes: &[Option<Duration>]) -> String {
    if probes.is_empty() {
        return "none".to_owned();
    }
    probes
        .iter()
        .map(|probe| {
            probe.map_or_else(
                || "no answer".to_owned(),
                |took| format!("{:.1} s", took.as_secs_f64()),
            )
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// The pid in `daemon.lock`, or `None` when the file is absent or holds no pid.
fn lock_holder(data_dir: &Path) -> Option<u32> {
    let text = fs::read_to_string(data_dir.join(LOCK_FILE)).ok()?;
    text.trim().parse().ok().filter(|pid| *pid > 0)
}

/// Blocks while another daemon holds the data directory and is healthy. Returns when a daemon of
/// this shell's own may be tried: the lock is free, its holder is gone, the holder has not answered
/// /health as the daemon `daemon.json` names for `HOLDER_SILENCE`, Try Again was pressed, or the
/// shell is quitting. It never signals the holder; the new daemon's instance lock decides whether
/// to replace it.
fn wait_for_holder(shared: &Mutex<Shared>, data_dir: &Path, log_dir: &Path) {
    report(
        log_dir,
        "another daemon holds the data directory; watching it",
    );
    let mut last_answer = Instant::now();
    loop {
        if rest(shared, HOLDER_POLL) {
            break;
        }
        if lock(shared).quitting {
            return;
        }
        let Some(holder) = lock_holder(data_dir) else {
            break;
        };
        if process_gone(holder) {
            break;
        }
        if let Some((pid, port)) = read_runtime_info(data_dir)
            && pid == holder
            && health_answers(port)
        {
            last_answer = Instant::now();
        }
        if last_answer.elapsed() >= HOLDER_SILENCE {
            break;
        }
    }
    report(log_dir, "the other daemon is gone or silent; starting one");
}

// Each flag is a separate fact the loop and the commands read under one lock, not a state machine.
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Default)]
struct Shared {
    child: Option<Child>,
    /// The write end of the daemon's stdin. Dropping it, or the shell dying, closes the pipe, which
    /// tells the daemon to shut down.
    stdin: Option<ChildStdin>,
    /// The token `child` was handed, read only with it (`Supervisor::own_daemon`).
    window_token: Option<WindowToken>,
    quitting: bool,
    /// True between deciding to spawn and storing the child, so `stop` can't miss a daemon mid-spawn.
    spawning: bool,
    /// True while the run loop is alive; it ends when the shell is quitting or the daemon can't be
    /// restarted, and `retry` starts it again.
    running: bool,
    /// When the latest daemon was spawned, in ms since the epoch: what the startup screen counts from.
    started_at_ms: Option<u64>,
    /// Daemons in a row that ended before they came up.
    failed_starts: u32,
    /// Why the daemon is not coming up, once that is certain enough to tell the builder. It stays
    /// through the restarts that follow, until a daemon serves or Try Again is pressed, so the
    /// startup screen does not fall back to Starting between failed attempts.
    exit: Option<ExitReport>,
    /// Try Again was pressed while the loop is alive: its backoff or its wait on another daemon ends
    /// at once and a daemon is started.
    wake: bool,
}

fn lock(shared: &Mutex<Shared>) -> MutexGuard<'_, Shared> {
    shared.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Runs the daemon sidecar on a background thread and restarts it when it crashes.
#[derive(Debug, Clone)]
pub struct Supervisor {
    shared: Arc<Mutex<Shared>>,
    resource_dir: PathBuf,
    data_dir: PathBuf,
    log_dir: PathBuf,
}

/// Runs the supervision loop on its own thread, and notes when it has ended.
fn spawn_run_loop(shared: &Arc<Mutex<Shared>>, resource_dir: PathBuf, data_dir: PathBuf) {
    let worker = Arc::clone(shared);
    let log_dir = data_dir.join(LOGS_DIR);
    lock(shared).running = true;
    thread::spawn(move || {
        run_loop(&worker, &resource_dir, &data_dir, &log_dir);
        lock(&worker).running = false;
    });
}

impl Supervisor {
    /// Starts the daemon from `<resource_dir>/daemon/daemon.mjs` with the bundled Node binary,
    /// appending its output to `<data_dir>/logs/sidecar.log`. `data_dir` is the daemon's data
    /// directory, where its `daemon.lock` and `daemon.json` are read.
    #[must_use]
    pub fn start(resource_dir: PathBuf, data_dir: PathBuf) -> Self {
        let shared = Arc::new(Mutex::new(Shared::default()));
        let log_dir = data_dir.join(LOGS_DIR);
        spawn_run_loop(&shared, resource_dir.clone(), data_dir.clone());
        Self {
            shared,
            resource_dir,
            data_dir,
            log_dir,
        }
    }

    /// What the window's startup screen shows of the daemon's start.
    #[must_use]
    pub fn startup_status(&self) -> StartupStatus {
        let (started_at, exit) = {
            let guard = lock(&self.shared);
            (guard.started_at_ms, guard.exit.clone())
        };
        StartupStatus {
            daemon_started_at: started_at,
            steps: started_at.map_or_else(Vec::new, |since| read_boot_steps(&self.data_dir, since)),
            exit,
            updating_to: updating_to(&self.data_dir, std::time::SystemTime::now()),
        }
    }

    /// The daemon this shell started and the token it was handed, read under one lock; `None` when none runs. A
    /// child that has exited counts as none before the loop collects it, so a dead daemon's token is never given
    /// out.
    #[must_use]
    pub fn own_daemon(&self) -> Option<OwnDaemon> {
        let mut guard = lock(&self.shared);
        let token = guard.window_token.clone()?;
        let child = guard.child.as_mut()?;
        matches!(child.try_wait(), Ok(None)).then(|| OwnDaemon {
            pid: child.id(),
            token,
        })
    }

    #[must_use]
    pub fn sidecar_log(&self) -> PathBuf {
        self.log_dir.join(SIDECAR_LOG)
    }

    /// Starts the daemon again, from the startup screen's Try Again: clears the failure report and,
    /// when the loop is alive, cuts its backoff or its wait on another daemon short; when the
    /// supervisor gave up, starts the loop again.
    pub fn retry(&self) {
        {
            let mut guard = lock(&self.shared);
            if guard.quitting {
                return;
            }
            guard.failed_starts = 0;
            guard.exit = None;
            if guard.running {
                guard.wake = true;
                return;
            }
            // Claimed here, under the same lock that checked it, so two clicks start one loop.
            guard.running = true;
        }
        spawn_run_loop(
            &self.shared,
            self.resource_dir.clone(),
            self.data_dir.clone(),
        );
    }

    /// Stops restarting, sends SIGTERM so the daemon stops its sessions cleanly, and waits for
    /// it to exit; kills it if it hasn't stopped after `STOP_TIMEOUT`.
    pub fn stop(&self) {
        let deadline = Instant::now() + STOP_TIMEOUT;
        let pid = loop {
            let mut guard = lock(&self.shared);
            guard.quitting = true;
            if !guard.spawning {
                break guard.child.as_ref().map(Child::id);
            }
            drop(guard);
            if Instant::now() >= deadline {
                return;
            }
            thread::sleep(POLL_INTERVAL);
        };
        let Some(pid) = pid else { return };
        if let Err(error) = Command::new("/bin/kill")
            .args(["-TERM", &pid.to_string()])
            .status()
        {
            report(
                &self.log_dir,
                &format!("could not signal the daemon: {error}"),
            );
        }
        while Instant::now() < deadline {
            if lock(&self.shared).child.is_none() {
                return;
            }
            thread::sleep(POLL_INTERVAL);
        }
        if let Some(child) = lock(&self.shared).child.as_mut()
            && let Err(error) = child.kill()
        {
            report(
                &self.log_dir,
                &format!("could not kill the daemon: {error}"),
            );
        }
    }
}

/// The start deadline after `hung` consecutive hung starts: doubling from `START_DEADLINE`, capped.
pub fn start_deadline(hung: u32) -> Duration {
    let doublings = 1_u32.checked_shl(hung).unwrap_or(u32::MAX);
    START_DEADLINE
        .saturating_mul(doublings)
        .min(START_DEADLINE_MAX)
}

/// How a supervised daemon ended, as `run_loop` needs it.
#[derive(Debug, Default, Clone, Copy)]
struct ChildEnd {
    code: Option<i32>,
    /// This shell killed it for staying silent on /health while serving.
    killed_as_frozen: bool,
    /// This shell killed it for not finishing its start in time.
    killed_as_start_hung: bool,
    /// It wrote a `daemon.json` naming its pid at some point: it finished starting.
    served: bool,
}

fn run_loop(shared: &Mutex<Shared>, resource_dir: &Path, data_dir: &Path, log_dir: &Path) {
    let mut backoff = Backoff::new(BACKOFF_BASE, BACKOFF_MAX);
    let mut freezes = FreezeKills::default();
    // Consecutive starts killed for hanging; a start that finished resets it.
    let mut hung_starts: u32 = 0;
    loop {
        {
            let mut guard = lock(shared);
            if guard.quitting {
                return;
            }
            guard.spawning = true;
            // A Try Again pressed before this start is answered by it.
            guard.wake = false;
        }
        let started = Instant::now();
        let frozen_after = freezes.frozen_after(started);
        let spawned = spawn_daemon(resource_dir, log_dir).and_then(hand_over_token);
        let end = {
            let mut guard = lock(shared);
            guard.spawning = false;
            match spawned {
                Ok((mut child, token)) => {
                    // Stored under the same lock that clears `spawning`: a concurrent `stop` sees the child.
                    guard.stdin = child.stdin.take();
                    guard.window_token = Some(token);
                    guard.child = Some(child);
                    guard.started_at_ms = Some(now_ms());
                    drop(guard);
                    wait_for_exit(
                        shared,
                        data_dir,
                        log_dir,
                        frozen_after,
                        start_deadline(hung_starts),
                    )
                }
                Err(error) => {
                    drop(guard);
                    report(log_dir, &format!("could not start the daemon: {error}"));
                    ChildEnd::default()
                }
            }
        };
        if end.killed_as_frozen {
            freezes.record(Instant::now());
        }
        if end.killed_as_start_hung {
            hung_starts = hung_starts.saturating_add(1);
        } else if end.served {
            hung_starts = 0;
        }
        let quitting = lock(shared).quitting;
        let policy = exit_policy(end.code, quitting);
        if !quitting {
            note_exit(shared, log_dir, &end, policy);
        }
        match policy {
            ExitPolicy::Stop => return,
            ExitPolicy::WaitForHolder => {
                // The wait is the delay: no backoff on top of it.
                wait_for_holder(shared, data_dir, log_dir);
                continue;
            }
            ExitPolicy::Restart => {}
        }
        // A start-hang kill ran long but was not healthy.
        if started.elapsed() >= HEALTHY_UPTIME && !end.killed_as_start_hung {
            backoff.reset();
        }
        if rest(shared, backoff.next_delay()) {
            backoff.reset();
        }
    }
}

/// Waits `delay`, ending early when the shell quits or Try Again is pressed. Answers whether Try
/// Again ended it, and takes that press.
fn rest(shared: &Mutex<Shared>, delay: Duration) -> bool {
    let deadline = Instant::now() + delay;
    loop {
        {
            let mut guard = lock(shared);
            if guard.wake {
                guard.wake = false;
                return true;
            }
            if guard.quitting {
                return false;
            }
        }
        let now = Instant::now();
        if now >= deadline {
            return false;
        }
        thread::sleep(POLL_INTERVAL.min(deadline - now));
    }
}

/// Records for the startup screen how a daemon that ended without the shell quitting ended. A daemon
/// that came up and later went away is no start failure. One that never came up is told to the builder
/// once it can't be restarted by the shell (or another daemon holds the data folder), or a second one in
/// a row fails, so a single crash that the restart mends never shows.
fn note_exit(shared: &Mutex<Shared>, log_dir: &Path, end: &ChildEnd, policy: ExitPolicy) {
    let mut guard = lock(shared);
    if end.served {
        guard.failed_starts = 0;
        guard.exit = None;
        return;
    }
    guard.failed_starts = guard.failed_starts.saturating_add(1);
    if policy != ExitPolicy::Restart || guard.failed_starts >= 2 {
        let reason = if end.killed_as_start_hung {
            "The daemon did not finish starting in time.".to_owned()
        } else {
            describe_exit(end.code)
        };
        guard.exit = Some(ExitReport {
            reason,
            detail: log_tail(&log_dir.join(SIDECAR_LOG)),
        });
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ChildHealth {
    /// Answering, not yet serving, or not silent for long enough to judge.
    Fine,
    /// No longer running, though its exit has not been collected: a daemon that takes minutes to
    /// tear down stays unreaped that long.
    Gone,
    /// Running, but silent on /health for its `frozen_after`.
    Frozen,
    /// Running, but no `daemon.json` has named it within its start deadline.
    StartHung,
}

/// Probes the child's /health once it serves, so a daemon that froze or is slow to die is replaced.
#[derive(Debug)]
struct HealthWatch {
    last_check: Instant,
    /// When the child last answered, or when it was first found silent. `None` until then: a daemon
    /// that is still starting has no `daemon.json` and is never judged.
    last_answer: Option<Instant>,
    /// How long the child may stay silent before it counts as frozen.
    frozen_after: Duration,
    spawned: Instant,
    /// How long after `spawned` the child may go without a `daemon.json` naming it.
    start_deadline: Duration,
    /// A `daemon.json` has named the child: from then on only the freeze watch applies.
    served: bool,
    /// The latest `PROBE_HISTORY` probes, oldest first: how long each answer took, `None` for none.
    probes: Vec<Option<Duration>>,
}

impl HealthWatch {
    fn new(frozen_after: Duration, start_deadline: Duration) -> Self {
        Self {
            last_check: Instant::now(),
            last_answer: None,
            frozen_after,
            spawned: Instant::now(),
            start_deadline,
            served: false,
            probes: Vec::new(),
        }
    }

    fn note_probe(&mut self, took: Option<Duration>) {
        if self.probes.len() == PROBE_HISTORY {
            self.probes.remove(0);
        }
        self.probes.push(took);
    }

    fn check(&mut self, pid: u32, data_dir: &Path) -> ChildHealth {
        if self.last_check.elapsed() < HEALTH_INTERVAL {
            return ChildHealth::Fine;
        }
        self.last_check = Instant::now();
        let info = read_runtime_info(data_dir).filter(|&(named, _)| named == pid);
        let Some((_, port)) = info else {
            if !self.served && self.spawned.elapsed() >= self.start_deadline && !process_gone(pid) {
                return ChildHealth::StartHung;
            }
            return ChildHealth::Fine;
        };
        self.served = true;
        let took = health_probe(port, HEALTH_TIMEOUT);
        self.note_probe(took);
        if took.is_some() {
            self.last_answer = Some(Instant::now());
            return ChildHealth::Fine;
        }
        if process_gone(pid) {
            return ChildHealth::Gone;
        }
        let silent_since = *self.last_answer.get_or_insert_with(Instant::now);
        if silent_since.elapsed() >= self.frozen_after {
            ChildHealth::Frozen
        } else {
            ChildHealth::Fine
        }
    }
}

/// Stops tracking a child that is gone or frozen, killing it first when `kill` is set, and returns
/// its exit code when it could be collected within `wait`. A child still unreaped then is handed to
/// a thread that waits for it, so the supervisor can start the next daemon now.
fn release_child(
    shared: &Mutex<Shared>,
    log_dir: &Path,
    kill: bool,
    wait: Duration,
) -> Option<i32> {
    let deadline = Instant::now() + wait;
    let mut kill = kill;
    lock(shared).window_token = None;
    loop {
        {
            let mut guard = lock(shared);
            let child = guard.child.as_mut()?;
            if kill {
                kill = false;
                if let Err(error) = child.kill() {
                    report(log_dir, &format!("could not kill the daemon: {error}"));
                }
            }
            if let Ok(Some(status)) = child.try_wait() {
                guard.child = None;
                guard.stdin = None;
                return status.code();
            }
            if Instant::now() >= deadline {
                guard.stdin = None;
                if let Some(mut child) = guard.child.take() {
                    thread::spawn(move || {
                        // Only to reap it; how it ended no longer matters.
                        let _ = child.wait();
                    });
                }
                return None;
            }
        }
        thread::sleep(POLL_INTERVAL);
    }
}

/// Polls rather than blocking in `wait`, so `stop` can take the lock to signal the child. Between
/// polls it watches the child's health: the mutex is free while a probe runs. Answers the child's exit
/// code, whether this shell killed it (as frozen or as hung in its start), and whether it served.
fn wait_for_exit(
    shared: &Mutex<Shared>,
    data_dir: &Path,
    log_dir: &Path,
    frozen_after: Duration,
    start_deadline: Duration,
) -> ChildEnd {
    let mut watch = HealthWatch::new(frozen_after, start_deadline);
    loop {
        let pid = {
            let guard = lock(shared);
            // A daemon told to stop closes its server before it exits; that silence is not a freeze.
            if guard.quitting {
                None
            } else {
                guard.child.as_ref().map(Child::id)
            }
        };
        let health = pid.map_or(ChildHealth::Fine, |pid| watch.check(pid, data_dir));
        if health != ChildHealth::Fine && !lock(shared).quitting {
            return match health {
                ChildHealth::Frozen => {
                    report(
                        log_dir,
                        &format!(
                            "the daemon stopped answering /health for {} s; killing it to start another (latest probes: {})",
                            frozen_after.as_secs(),
                            describe_probes(&watch.probes)
                        ),
                    );
                    // Before the kill, so the next daemon never starts without it.
                    mark_killed(data_dir, log_dir, pid, frozen_after);
                    ChildEnd {
                        code: release_child(shared, log_dir, true, KILL_WAIT),
                        killed_as_frozen: true,
                        served: watch.served,
                        ..ChildEnd::default()
                    }
                }
                ChildHealth::StartHung => {
                    report(
                        log_dir,
                        &format!(
                            "the daemon did not finish starting in {} min; killing it to start another",
                            start_deadline.as_secs() / 60
                        ),
                    );
                    // The marker too, before the kill: recovery may already have run, and without it every
                    // hang kill would charge the runs it found, failing them all within a few kills.
                    mark_killed(data_dir, log_dir, pid, start_deadline);
                    ChildEnd {
                        code: release_child(shared, log_dir, true, KILL_WAIT),
                        killed_as_start_hung: true,
                        ..ChildEnd::default()
                    }
                }
                ChildHealth::Gone | ChildHealth::Fine => {
                    report(log_dir, "the daemon is gone; starting another");
                    ChildEnd {
                        code: release_child(shared, log_dir, false, Duration::ZERO),
                        served: watch.served,
                        ..ChildEnd::default()
                    }
                }
            };
        }
        {
            let mut guard = lock(shared);
            let Some(child) = guard.child.as_mut() else {
                return ChildEnd {
                    served: watch.served,
                    ..ChildEnd::default()
                };
            };
            let status = child.try_wait();
            match status {
                Ok(Some(status)) => {
                    guard.child = None;
                    guard.stdin = None;
                    return ChildEnd {
                        code: status.code(),
                        served: watch.served,
                        ..ChildEnd::default()
                    };
                }
                Ok(None) => {}
                Err(error) => {
                    report(log_dir, &format!("lost track of the daemon: {error}"));
                    guard.child = None;
                    guard.stdin = None;
                    return ChildEnd {
                        served: watch.served,
                        ..ChildEnd::default()
                    };
                }
            }
        }
        thread::sleep(POLL_INTERVAL);
    }
}

/// Prints `message` and appends it to the sidecar log, where a packaged app's user can find it.
fn report(log_dir: &Path, message: &str) {
    eprintln!("10db: {message}");
    let written = fs::create_dir_all(log_dir)
        .and_then(|()| {
            OpenOptions::new()
                .create(true)
                .append(true)
                .open(log_dir.join(SIDECAR_LOG))
        })
        .and_then(|mut log| writeln!(log, "10db shell: {message}"));
    if let Err(error) = written {
        eprintln!("10db: could not write the sidecar log: {error}");
    }
}

/// The command that runs the daemon bundle `entry` with the bundled Node binary `node`.
fn daemon_command(node: &Path, entry: &Path) -> Command {
    let mut command = Command::new(node);
    command
        .arg(entry)
        // Port 0: the daemon picks a free port and announces it in daemon.json.
        .env("TENDB_PORT", "0")
        .env("TENDB_PARENT_STDIN", "1")
        .env("TENDB_WINDOW_TOKEN_STDIN", "1")
        .stdin(Stdio::piped());
    for name in DEV_ONLY_VARS {
        command.env_remove(name);
    }
    command
}

fn spawn_daemon(resource_dir: &Path, log_dir: &Path) -> io::Result<Child> {
    let exe = std::env::current_exe()?;
    let node = exe
        .parent()
        .ok_or_else(|| io::Error::other("the app executable has no parent directory"))?
        .join("tendb-node");
    let entry = resource_dir.join("daemon").join("daemon.mjs");
    fs::create_dir_all(log_dir)?;
    let log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_dir.join(SIDECAR_LOG))?;
    daemon_command(&node, &entry)
        .stdout(log.try_clone()?)
        .stderr(log)
        .spawn()
}

/// Makes the window's token for `child` and writes it as the first line of its stdin, where the daemon waits for
/// it. A child that can't be handed one is no use to any window, so it is killed and the start has failed.
fn hand_over_token(mut child: Child) -> io::Result<(Child, WindowToken)> {
    let handed = WindowToken::make().and_then(|token| {
        let stdin = child
            .stdin
            .as_mut()
            .ok_or_else(|| io::Error::other("the daemon has no stdin"))?;
        stdin.write_all(format!("{}\n", token.expose()).as_bytes())?;
        Ok(token)
    });
    match handed {
        Ok(token) => Ok((child, token)),
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            Err(io::Error::other(format!(
                "could not hand it the window's token: {error}"
            )))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn backoff_doubles_from_the_base_and_caps_at_the_max() {
        let mut backoff = Backoff::new(Duration::from_millis(500), Duration::from_secs(30));
        let delays: Vec<u128> = (0..9).map(|_| backoff.next_delay().as_millis()).collect();
        assert_eq!(
            delays,
            vec![
                500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000
            ]
        );
    }

    #[test]
    fn the_start_deadline_doubles_per_hung_start_and_caps_at_the_max() {
        let minutes: Vec<u64> = [0, 1, 2, 3, 4, 1_000, u32::MAX]
            .iter()
            .map(|&hung| start_deadline(hung).as_secs() / 60)
            .collect();
        assert_eq!(minutes, [10, 20, 40, 80, 80, 80, 80]);
    }

    #[test]
    fn backoff_never_overflows() {
        let mut backoff = Backoff::new(BACKOFF_BASE, BACKOFF_MAX);
        for _ in 0..100 {
            assert!(backoff.next_delay() <= BACKOFF_MAX);
        }
    }

    #[test]
    fn each_freeze_kill_in_the_window_doubles_the_threshold_up_to_the_max_and_a_quiet_window_starts_over()
     {
        let start = Instant::now();
        let mut freezes = FreezeKills::default();
        let mut now = start;
        let mut thresholds = vec![freezes.frozen_after(now).as_secs()];
        for _ in 0..5 {
            now += Duration::from_secs(60);
            freezes.record(now);
            thresholds.push(freezes.frozen_after(now).as_secs());
        }
        assert_eq!(thresholds, [30, 60, 120, 240, 480, 480]);
        // Ten quiet minutes after the last kill, the next daemon gets the base again.
        let quiet = now + FREEZE_WINDOW;
        assert_eq!(freezes.frozen_after(quiet), FROZEN_AFTER);
        freezes.record(quiet);
        assert_eq!(freezes.frozen_after(quiet), Duration::from_secs(60));
    }

    /// A daemon that takes `delay` to answer `/health`, on a loopback port of its own.
    fn slow_health_server(delay: Duration) -> u16 {
        let listener = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("bind");
        let port = listener.local_addr().expect("address").port();
        thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut request = [0_u8; 512];
                let _ = stream.read(&mut request);
                thread::sleep(delay);
                let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
            }
        });
        port
    }

    #[test]
    fn a_slow_health_answer_still_counts_and_reports_how_long_it_took() {
        // The probe once gave up after 2 s, which read a saturated daemon as a silent one.
        let delay = Duration::from_secs(3);
        let took = health_probe(slow_health_server(delay), HEALTH_TIMEOUT).expect("answered");
        assert!(took >= delay, "took {took:?}");
        assert!(took < HEALTH_TIMEOUT, "took {took:?}");
    }

    #[test]
    fn try_again_while_the_loop_waits_clears_the_report_and_cuts_the_wait_short() {
        // Try Again once did nothing while the loop sat in its backoff between failed starts.
        let shared = Arc::new(Mutex::new(Shared {
            running: true,
            failed_starts: 2,
            exit: Some(ExitReport {
                reason: "The daemon exited with code 1.".to_owned(),
                detail: String::new(),
            }),
            ..Shared::default()
        }));
        let data_dir = std::env::temp_dir();
        let supervisor = Supervisor {
            shared: Arc::clone(&shared),
            resource_dir: data_dir.clone(),
            log_dir: data_dir.join(LOGS_DIR),
            data_dir,
        };
        let (done, woke) = std::sync::mpsc::channel();
        let waiter = Arc::clone(&shared);
        thread::spawn(move || {
            let _ = done.send(rest(&waiter, Duration::from_secs(600)));
        });
        supervisor.retry();
        let cut_short = woke
            .recv_timeout(Duration::from_secs(10))
            .expect("the wait ended");
        assert!(cut_short);
        let guard = lock(&shared);
        assert!(guard.exit.is_none());
        assert_eq!(guard.failed_starts, 0);
        assert!(!guard.wake);
    }

    #[test]
    fn a_daemon_that_has_exited_is_no_longer_ours_before_the_loop_collects_it() {
        // `cat` stands in for the daemon: it lives until its stdin closes.
        let child = Command::new("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .expect("spawn");
        let pid = child.id();
        let (mut child, token) = hand_over_token(child).expect("handed over");
        let stdin = child.stdin.take();
        let shared = Arc::new(Mutex::new(Shared {
            child: Some(child),
            window_token: Some(token.clone()),
            ..Shared::default()
        }));
        let data_dir = std::env::temp_dir();
        let supervisor = Supervisor {
            shared: Arc::clone(&shared),
            resource_dir: data_dir.clone(),
            log_dir: data_dir.join(LOGS_DIR),
            data_dir,
        };
        assert_eq!(supervisor.own_daemon(), Some(OwnDaemon { pid, token }));
        drop(stdin);
        let deadline = Instant::now() + Duration::from_secs(10);
        while supervisor.own_daemon().is_some() {
            assert!(Instant::now() < deadline, "still ours after it exited");
            thread::sleep(Duration::from_millis(10));
        }
        assert!(lock(&shared).child.is_some(), "the loop still collects it");
    }

    #[test]
    fn reset_starts_again_from_the_base() {
        let mut backoff = Backoff::new(BACKOFF_BASE, BACKOFF_MAX);
        backoff.next_delay();
        backoff.next_delay();
        backoff.reset();
        assert_eq!(backoff.next_delay(), BACKOFF_BASE);
    }

    #[test]
    fn exit_policy_restarts_unless_quitting_or_refused() {
        // A crash (exit 1) or a signal death (kill -9: no code) is restarted.
        assert_eq!(exit_policy(Some(1), false), ExitPolicy::Restart);
        assert_eq!(exit_policy(None, false), ExitPolicy::Restart);
        // So is a clean shutdown the shell did not ask for: a SIGTERM from outside.
        assert_eq!(exit_policy(Some(0), false), ExitPolicy::Restart);
        // Another daemon owns the data directory: watch it, and start again once it is gone.
        assert_eq!(
            exit_policy(Some(EXIT_ALREADY_RUNNING), false),
            ExitPolicy::WaitForHolder
        );
        assert_eq!(
            exit_policy(Some(EXIT_ALREADY_RUNNING), true),
            ExitPolicy::Stop
        );
        // The database needs the builder: a restart would meet the same migrations.
        assert_eq!(
            exit_policy(Some(EXIT_SCHEMA_MISMATCH), false),
            ExitPolicy::Stop
        );
        // A refused setting, such as a bad TENDB_WORKTREE_ROOT, is refused again on every start.
        assert_eq!(
            exit_policy(Some(EXIT_REFUSED_CONFIG), false),
            ExitPolicy::Stop
        );
        // Quitting wins over everything.
        assert_eq!(exit_policy(Some(0), true), ExitPolicy::Stop);
        assert_eq!(exit_policy(Some(1), true), ExitPolicy::Stop);
        assert_eq!(exit_policy(None, true), ExitPolicy::Stop);
    }

    #[test]
    fn a_zombie_or_exiting_state_means_gone_and_an_unreadable_one_does_not() {
        for stat in ["Z", "Z+", "SsE", "E"] {
            assert!(stat_means_gone(stat), "{stat} is gone");
        }
        for stat in ["Ss", "R+", "T", ""] {
            assert!(!stat_means_gone(stat), "{stat:?} is not gone");
        }
    }

    #[test]
    fn the_daemon_command_watches_the_shell_and_drops_dev_settings() {
        let command = daemon_command(Path::new("/node"), Path::new("/daemon.mjs"));
        let envs: Vec<_> = command.get_envs().collect();
        let value = |name: &str| envs.iter().find(|(key, _)| *key == name).map(|(_, v)| *v);
        assert_eq!(value("TENDB_PORT"), Some(Some(std::ffi::OsStr::new("0"))));
        assert_eq!(
            value("TENDB_PARENT_STDIN"),
            Some(Some(std::ffi::OsStr::new("1")))
        );
        // The variable says a token is coming on stdin; the token itself is in no variable.
        assert_eq!(
            value("TENDB_WINDOW_TOKEN_STDIN"),
            Some(Some(std::ffi::OsStr::new("1")))
        );
        for name in [
            "TENDB_DEV_UI_TOKEN",
            "TENDB_FAKE_SCRIPTS",
            "TENDB_LIVE_BROWSER",
            "TENDB_LIVE_CLAUDE",
            "TENDB_LIVE_CODEX",
            "TENDB_SQLITE_BINDING",
        ] {
            // `Some(None)` is an explicit removal from the inherited environment.
            assert_eq!(value(name), Some(None), "{name} must be removed");
        }
        // The builder's opt-in to a live dev UI over the factory's daemon is inherited untouched;
        // the daemon itself accepts only a loopback http origin.
        assert_eq!(value("TENDB_DEV_UI_ORIGIN"), None);
    }
}
