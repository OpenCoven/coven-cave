// PTY backend for the bottom terminal pane in CovenCave.
//
// Mirrors the design that ships in BunsDev/comux/native/macos/comux-tauri:
// each terminal session is keyed by a stable id (so the JS layer can have
// multiple terminals, eg. one per tab), a HashMap holds the master ends,
// and a background thread pumps bytes from the slave's read side back to
// the webview via `app.emit("pty:data", ...)`.
//
// Surfaced as tauri::commands:
//   pty_start(StartOptions)
//   pty_write(thread_id, bytes)
//   pty_resize(thread_id, cols, rows)
//   pty_stop(thread_id)
//   pty_list() -> Vec<String>
//
// Events emitted to the frontend:
//   pty:data { thread_id, bytes }
//   pty:exit { thread_id, code }

use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::sync::mpsc;
use std::sync::{Arc, LazyLock};
use std::thread;
use std::time::{Duration, Instant};

use log::{debug, info, warn};
use parking_lot::Mutex;
use portable_pty::{native_pty_system, Child, CommandBuilder, ExitStatus, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Url, Webview};

struct PtySession {
    /// Declare the job before the ConPTY master so any ordinary session drop
    /// kills clients before ClosePseudoConsole runs. Older Windows releases
    /// can otherwise block ClosePseudoConsole while clients remain attached.
    #[cfg(target_os = "windows")]
    process_job: crate::windows_process_job::ProcessJob,
    #[allow(dead_code)]
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    /// Bounded ring of recent output. Terminal views remount on tab switches
    /// (the PTY deliberately outlives them); replaying this on reattach
    /// restores the screen instead of presenting a blank-but-alive shell.
    scrollback: Arc<Mutex<Vec<u8>>>,
}

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
struct PtySessionKey {
    window_label: String,
    window_generation: u64,
    thread_id: String,
}

impl PtySessionKey {
    fn new(window_label: &str, window_generation: u64, thread_id: &str) -> Self {
        Self {
            window_label: window_label.to_string(),
            window_generation,
            thread_id: thread_id.to_string(),
        }
    }
}

/// Cap on replayed output per session (~enough to repaint a busy screen).
const SCROLLBACK_LIMIT_BYTES: usize = 256 * 1024;

/// A diagnostic must never turn into a general-purpose PTY drain. The command
/// is fixed and tiny, so this is generous for shell startup noise while still
/// making a hostile or wedged PTY finite.
const PTY_DIAGNOSE_MAX_OUTPUT_BYTES: usize = 64 * 1024;
const PTY_DIAGNOSE_TIMEOUT: Duration = Duration::from_secs(5);
const PTY_DIAGNOSE_KILL_GRACE: Duration = Duration::from_millis(500);
const PTY_DIAGNOSE_POLL_INTERVAL: Duration = Duration::from_millis(20);

static SESSIONS: LazyLock<Mutex<HashMap<PtySessionKey, PtySession>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static STARTING_SESSIONS: LazyLock<Mutex<HashSet<PtySessionKey>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));
static TRUSTED_MAIN_ORIGINS: LazyLock<Mutex<HashSet<String>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));
static PTY_WINDOW_LIFECYCLE: LazyLock<PtyWindowLifecycle> =
    LazyLock::new(PtyWindowLifecycle::default);

#[derive(Default)]
struct PtyWindowLifecycle(Mutex<()>);

impl PtyWindowLifecycle {
    fn commit_if_current<T>(
        &self,
        is_current: impl FnOnce() -> bool,
        commit: impl FnOnce() -> T,
    ) -> Option<T> {
        let _lifecycle = self.0.lock();
        is_current().then(commit)
    }

    fn retire<T>(&self, retire: impl FnOnce() -> T) -> T {
        let _lifecycle = self.0.lock();
        retire()
    }
}

/// Terminate every owned PTY process tree without dropping ConPTY masters on
/// the Windows UI thread. ClosePseudoConsole could block indefinitely before
/// Windows 11 24H2 while clients or output pipes remained attached; process
/// exit will reclaim the retained handles after the bounded job termination.
#[cfg(target_os = "windows")]
pub fn terminate_all_owned_processes() {
    if let Some(sessions) = SESSIONS.try_lock() {
        for (key, session) in sessions.iter() {
            if let Err(error) = session.process_job.terminate() {
                warn!(
                    "pty shutdown[{}/{}]: could not terminate process job: {}",
                    key.window_label, key.thread_id, error
                );
            }
        }
    }
}

pub fn retire_window_sessions(window_label: &str, window_generation: u64) {
    let retired = PTY_WINDOW_LIFECYCLE.retire(|| {
        let mut sessions = SESSIONS.lock();
        let keys = sessions
            .keys()
            .filter(|key| {
                key.window_label == window_label && key.window_generation == window_generation
            })
            .cloned()
            .collect::<Vec<_>>();
        keys.into_iter()
            .filter_map(|key| sessions.remove(&key).map(|session| (key, session)))
            .collect::<Vec<_>>()
    });
    for (key, _session) in &retired {
        info!(
            "retiring PTY for destroyed window generation {}/{}/{}",
            key.window_label, key.window_generation, key.thread_id
        );
        #[cfg(target_os = "windows")]
        if let Err(error) = _session.process_job.terminate() {
            warn!(
                "pty teardown[{}/{}]: could not terminate process job: {}",
                key.window_label, key.thread_id, error
            );
        }
    }
    #[cfg(target_os = "windows")]
    if !retired.is_empty() {
        thread::spawn(move || drop(retired));
    }
    #[cfg(not(target_os = "windows"))]
    drop(retired);
}

const DEFAULT_PTY_COLS: u16 = 120;
const DEFAULT_PTY_ROWS: u16 = 40;

fn url_origin(url: &Url) -> Option<String> {
    let host = url.host_str()?;
    let port = url.port_or_known_default()?;
    Some(format!("{}://{}:{}", url.scheme(), host, port))
}

pub fn trust_main_origin(url: &Url) {
    let mut trusted = TRUSTED_MAIN_ORIGINS.lock();
    trusted.clear();
    if let Some(origin) = url_origin(url) {
        info!("trusting main webview origin for PTY IPC: {}", origin);
        trusted.insert(origin);
    } else {
        warn!("not trusting main webview origin for PTY IPC: {}", url);
    }
}

/// The port Cave's own interface is served from, once it is known.
pub(super) fn trusted_main_port() -> Option<u16> {
    TRUSTED_MAIN_ORIGINS
        .lock()
        .iter()
        .find_map(|origin| origin.rsplit(':').next()?.parse().ok())
}

pub(super) fn ensure_trusted_main_caller(
    webview: &Webview,
    capability: &str,
) -> Result<(String, u64), String> {
    let Some(window_generation) = crate::main_window::registered_main_window_generation(
        webview.app_handle(),
        webview.label(),
    ) else {
        warn!(
            "denied {} IPC from non-main webview: {}",
            capability,
            webview.label()
        );
        return Err(format!(
            "{capability} commands are only available to the main app webview"
        ));
    };

    let url = webview
        .url()
        .map_err(|e| format!("could not resolve caller URL: {e}"))?;
    let origin =
        url_origin(&url).ok_or_else(|| format!("untrusted {capability} caller URL: {url}"))?;
    if TRUSTED_MAIN_ORIGINS.lock().contains(&origin) {
        Ok((webview.label().to_string(), window_generation))
    } else {
        warn!(
            "denied {} IPC from untrusted main webview origin: {}",
            capability, origin
        );
        Err(format!(
            "{capability} commands are not available to this origin"
        ))
    }
}

fn ensure_trusted_pty_caller(webview: &Webview) -> Result<(String, u64), String> {
    ensure_trusted_main_caller(webview, "PTY")
}

/// RAII guard: makes sure a thread_id we reserved in STARTING_SESSIONS
/// is always removed even if start fails partway through.
struct PendingPtyStart {
    key: PtySessionKey,
}

impl PendingPtyStart {
    fn reserve(key: PtySessionKey) -> Result<Self, String> {
        let sessions = SESSIONS.lock();
        let mut starting = STARTING_SESSIONS.lock();
        if sessions.contains_key(&key) || starting.contains(&key) {
            return Err(format!("pty '{}' already running", key.thread_id));
        }
        starting.insert(key.clone());
        Ok(Self { key })
    }
}

impl Drop for PendingPtyStart {
    fn drop(&mut self) {
        STARTING_SESSIONS.lock().remove(&self.key);
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StartOptions {
    pub thread_id: String,
    pub project_root: Option<String>,
    pub cols: Option<u16>,
    pub rows: Option<u16>,
}

#[derive(Debug, Serialize, Clone)]
pub struct PtyDataEvent {
    pub thread_id: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Serialize, Clone)]
pub struct PtyExitEvent {
    pub thread_id: String,
    pub code: Option<i32>,
}

#[tauri::command]
pub async fn pty_start(
    app: AppHandle,
    webview: Webview,
    options: StartOptions,
) -> Result<(), String> {
    // Authenticate against the caller's current main-WebView URL before any
    // blocking work is dispatched. The worker receives no Webview handle or
    // authority-bearing renderer state.
    let (owner_label, owner_generation) = ensure_trusted_pty_caller(&webview)?;

    // Tauri dispatches synchronous commands inline from WebView2's
    // WebResourceRequested callback on Windows. ConPTY creation and process
    // startup can block there, freezing the native message pump along with the
    // renderer. A panic in that call stack is worse: it would cross the COM
    // callback's non-unwinding ABI and abort the entire process.
    //
    // Keep all fallible/blocking PTY startup work on the runtime's dedicated
    // blocking pool. Awaiting the JoinHandle also turns a worker panic into a
    // normal command error instead of letting it escape through WebView2.
    run_pty_start_worker(move || pty_start_blocking(app, owner_label, owner_generation, options))
        .await
}

async fn run_pty_start_worker<F, T>(start: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(start)
        .await
        .map_err(|error| format!("PTY startup worker failed: {error}"))?
}

fn pty_start_blocking(
    app: AppHandle,
    owner_label: String,
    owner_generation: u64,
    options: StartOptions,
) -> Result<(), String> {
    let thread_id = options.thread_id.clone();
    info!(
        "pty_start: thread_id={} project_root={:?} cols={:?} rows={:?}",
        thread_id, options.project_root, options.cols, options.rows
    );
    let session_key = PtySessionKey::new(&owner_label, owner_generation, &thread_id);
    let pending = PendingPtyStart::reserve(session_key.clone())?;

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(pty_size_from_options(&options))
        .map_err(|e| e.to_string())?;

    // Do not accept renderer-supplied command/args/env. PTY permissions are
    // available to the main webview, so keeping process authority native-side
    // prevents injected renderer JS from turning pty_start into an arbitrary
    // process launcher. The terminal still opens the platform default shell.
    let command = default_shell();
    let args = default_shell_args();
    info!("pty_start[{}]: spawning {} {:?}", thread_id, command, args);
    #[cfg(target_os = "windows")]
    let (mut cmd, process_job, launch_gate) = {
        let process_job = crate::windows_process_job::ProcessJob::new()
            .map_err(|error| format!("could not create PTY process job: {error}"))?;
        let launch_gate = crate::windows_process_job::ProcessLaunchGate::new()
            .map_err(|error| format!("could not create PTY launch gate: {error}"))?;
        let launcher = launch_gate
            .launcher(&command, &args)
            .map_err(|error| format!("could not prepare PTY launch gate: {error}"))?;
        (
            CommandBuilder::from_argv(launcher.into_argv()),
            process_job,
            launch_gate,
        )
    };
    #[cfg(not(target_os = "windows"))]
    let mut cmd = CommandBuilder::new(&command);
    #[cfg(not(target_os = "windows"))]
    cmd.args(&args);
    if let Some(root) = validated_cwd(options.project_root.as_deref())? {
        info!("pty_start[{}]: cwd={}", thread_id, root);
        cmd.cwd(&root);
    }
    // Sensible defaults so xterm.js renders unicode + truecolor; when launched
    // from Finder, launchd hands us a stripped PATH so we backfill with the
    // common locations needed for git, gh, node, brew tools, etc.
    cmd.env("PATH", augmented_path());
    cmd.env("COVENCAVE", "1");
    // TERM/COLORTERM/LANG are Unix-only; skip on Windows to avoid confusing
    // cmd.exe / PowerShell which don't interpret these variables.
    #[cfg(not(target_os = "windows"))]
    {
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        if std::env::var("LANG").is_err() {
            cmd.env("LANG", "en_US.UTF-8");
        }
        if std::env::var("LC_ALL").is_err() {
            cmd.env("LC_ALL", "en_US.UTF-8");
        }
    }
    // Drop nesting-tripwires inherited from the Tauri parent.
    cmd.env_remove("TMUX");
    cmd.env_remove("npm_config_prefix");
    cmd.env_remove("NPM_CONFIG_PREFIX");
    cmd.env_remove("PREFIX");

    let mut child = match pair.slave.spawn_command(cmd) {
        Ok(c) => {
            info!(
                "pty_start[{}]: child spawned, pid={:?}",
                thread_id,
                c.process_id()
            );
            c
        }
        Err(e) => {
            warn!("pty_start[{}]: spawn failed: {}", thread_id, e);
            return Err(e.to_string());
        }
    };
    #[cfg(target_os = "windows")]
    {
        let pid = match child.process_id() {
            Some(pid) => pid,
            None => {
                let _ = child.kill();
                return Err("PTY child did not expose a process id".to_string());
            }
        };
        if let Err(error) = process_job.assign_pid(pid) {
            let _ = child.kill();
            return Err(format!("could not assign PTY to process job: {error}"));
        }
        if let Err(error) = launch_gate.release() {
            let _ = process_job.terminate();
            let _ = child.kill();
            return Err(format!("could not release PTY launch gate: {error}"));
        }
    }
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let scrollback = Arc::new(Mutex::new(Vec::new()));
    let mut session = Some(PtySession {
        #[cfg(target_os = "windows")]
        process_job,
        master: pair.master,
        writer: Arc::new(Mutex::new(writer)),
        scrollback: scrollback.clone(),
    });
    let committed = PTY_WINDOW_LIFECYCLE
        .commit_if_current(
            || {
                crate::main_window::registered_main_window_generation(&app, &owner_label)
                    == Some(owner_generation)
            },
            || {
                SESSIONS.lock().insert(
                    session_key.clone(),
                    session.take().expect("PTY session exists"),
                );
            },
        )
        .is_some();
    if !committed {
        let _uncommitted = session.take().expect("uncommitted PTY session exists");
        #[cfg(target_os = "windows")]
        let _ = _uncommitted.process_job.terminate();
        let _ = child.kill();
        return Err("main window closed while PTY startup was in progress".to_string());
    }
    // PTY committed to SESSIONS; pending guard can release without rolling back.
    drop(pending);

    // Reader thread — forwards bytes to the webview as pty:data events.
    let tid_read = thread_id.clone();
    let owner_read = owner_label.clone();
    let app_read = app.clone();
    let ring = scrollback;
    thread::spawn(move || {
        info!("pty_start[{}]: reader thread started", tid_read);
        let mut buf = [0u8; 8192];
        let mut total = 0usize;
        loop {
            match reader.read(&mut buf) {
                Ok(0) => {
                    info!("pty_start[{}]: reader EOF after {} bytes", tid_read, total);
                    break;
                }
                Err(e) => {
                    warn!(
                        "pty_start[{}]: reader error after {} bytes: {}",
                        tid_read, total, e
                    );
                    break;
                }
                Ok(n) => {
                    total = total.saturating_add(n);
                    {
                        let mut buffer = ring.lock();
                        buffer.extend_from_slice(&buf[..n]);
                        let len = buffer.len();
                        if len > SCROLLBACK_LIMIT_BYTES {
                            buffer.drain(0..len - SCROLLBACK_LIMIT_BYTES);
                        }
                    }
                    debug!(
                        "pty_start[{}]: emit pty:data {} bytes (total {})",
                        tid_read, n, total
                    );
                    if let Some(owner) = app_read.get_webview_window(&owner_read) {
                        let _ = owner.emit(
                            "pty:data",
                            PtyDataEvent {
                                thread_id: tid_read.clone(),
                                bytes: buf[..n].to_vec(),
                            },
                        );
                    }
                }
            }
        }
    });

    // Waiter thread — emits pty:exit when the child terminates and removes
    // the session from the registry.
    let tid_wait = thread_id;
    let owner_wait = owner_label;
    let key_wait = session_key;
    let app_wait = app;
    thread::spawn(move || {
        let code = child
            .wait()
            .ok()
            .and_then(|status| status.exit_code().try_into().ok());
        warn!("pty_start[{}]: child exited code={:?}", tid_wait, code);
        SESSIONS.lock().remove(&key_wait);
        if let Some(owner) = app_wait.get_webview_window(&owner_wait) {
            let _ = owner.emit(
                "pty:exit",
                PtyExitEvent {
                    thread_id: tid_wait.clone(),
                    code,
                },
            );
        }
    });

    Ok(())
}

#[tauri::command]
pub fn pty_write(webview: Webview, thread_id: String, bytes: Vec<u8>) -> Result<(), String> {
    let (owner_label, owner_generation) = ensure_trusted_pty_caller(&webview)?;
    let key = PtySessionKey::new(&owner_label, owner_generation, &thread_id);
    debug!("pty_write[{}]: {} bytes", thread_id, bytes.len());
    let writer = {
        let sessions = SESSIONS.lock();
        sessions
            .get(&key)
            .map(|s| s.writer.clone())
            .ok_or_else(|| {
                warn!("pty_write[{}]: session not found", thread_id);
                format!("pty '{}' not found", thread_id)
            })?
    };
    let mut w = writer.lock();
    w.write_all(&bytes).map_err(|e| e.to_string())?;
    w.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(webview: Webview, thread_id: String, cols: u16, rows: u16) -> Result<(), String> {
    let (owner_label, owner_generation) = ensure_trusted_pty_caller(&webview)?;
    let key = PtySessionKey::new(&owner_label, owner_generation, &thread_id);
    let sessions = SESSIONS.lock();
    let session = sessions
        .get(&key)
        .ok_or_else(|| format!("pty '{}' not found", thread_id))?;
    session
        .master
        .resize(pty_size(cols, rows))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_stop(webview: Webview, thread_id: String) -> Result<(), String> {
    let (owner_label, owner_generation) = ensure_trusted_pty_caller(&webview)?;
    // Dropping the PtySession drops the master, which closes the slave's
    // controlling tty; the child receives SIGHUP and exits. The waiter
    // thread cleans up SESSIONS and emits pty:exit.
    let session = SESSIONS.lock().remove(&PtySessionKey::new(
        &owner_label,
        owner_generation,
        &thread_id,
    ));
    #[cfg(target_os = "windows")]
    if let Some(session) = session {
        let _ = session.process_job.terminate();
        // Keep ClosePseudoConsole off the IPC/UI dispatcher even after clients
        // have been killed. This is bounded from the caller's perspective.
        thread::spawn(move || drop(session));
    }
    #[cfg(not(target_os = "windows"))]
    drop(session);
    Ok(())
}

#[tauri::command]
pub fn pty_list(webview: Webview) -> Result<Vec<String>, String> {
    let (owner_label, owner_generation) = ensure_trusted_pty_caller(&webview)?;
    Ok(SESSIONS
        .lock()
        .keys()
        .filter(|key| key.window_label == owner_label && key.window_generation == owner_generation)
        .map(|key| key.thread_id.clone())
        .collect())
}

/// Recent output for a running session, replayed by a terminal view that
/// reattaches after a remount. Empty when the session is unknown.
#[tauri::command]
pub fn pty_snapshot(webview: Webview, thread_id: String) -> Result<Vec<u8>, String> {
    let (owner_label, owner_generation) = ensure_trusted_pty_caller(&webview)?;
    let sessions = SESSIONS.lock();
    Ok(sessions
        .get(&PtySessionKey::new(
            &owner_label,
            owner_generation,
            &thread_id,
        ))
        .map(|session| session.scrollback.lock().clone())
        .unwrap_or_default())
}

/// Diagnostic: spawn a one-shot known-good PTY (`/bin/echo hello && exit`),
/// read all output synchronously, and return what came back. Lets us prove
/// the PTY plumbing works end-to-end without depending on the React layer
/// or on any user shell config.
#[tauri::command]
pub async fn pty_diagnose(webview: Webview) -> Result<DiagnoseReport, String> {
    ensure_trusted_pty_caller(&webview)?;
    run_pty_start_worker(run_pty_diagnose).await
}

#[derive(Debug, PartialEq, Eq)]
enum PtyDiagnosticRead {
    Complete(Vec<u8>),
    LimitExceeded,
    TimedOut,
    Failed(String),
}

fn read_pty_output_loop(
    mut reader: impl Read,
    limit: usize,
    deadline: Instant,
) -> PtyDiagnosticRead {
    let mut output = Vec::with_capacity(limit.min(256));
    let mut buffer = [0_u8; 8192];
    loop {
        if output.len() == limit {
            return PtyDiagnosticRead::LimitExceeded;
        }
        if Instant::now() >= deadline {
            return PtyDiagnosticRead::TimedOut;
        }
        let want = buffer.len().min(limit - output.len());
        match reader.read(&mut buffer[..want]) {
            Ok(0) => return PtyDiagnosticRead::Complete(output),
            Ok(read) => output.extend_from_slice(&buffer[..read]),
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            // Some PTY implementations expose a non-blocking reader. Do not
            // spin if there is currently no output; the outer deadline remains
            // the authority for a reader that keeps making no progress.
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                thread::sleep(
                    PTY_DIAGNOSE_POLL_INTERVAL
                        .min(deadline.saturating_duration_since(Instant::now())),
                );
            }
            Err(error) => return PtyDiagnosticRead::Failed(error.to_string()),
        }
    }
}

/// Read PTY output without allowing a platform reader to pin the async
/// runtime's blocking pool. ConPTY can keep a read blocked while a descendant
/// still owns the slave, so the read itself runs on a disposable helper thread;
/// the command worker returns at the deadline and then terminates the process
/// tree. A helper that is already blocked is deliberately detached rather than
/// joined on the timeout path.
fn read_pty_output_bounded(
    reader: Box<dyn Read + Send>,
    limit: usize,
    deadline: Instant,
) -> PtyDiagnosticRead {
    let (sender, receiver) = mpsc::sync_channel(1);
    let reader_thread = match thread::Builder::new()
        .name("coven-pty-diagnostic-reader".to_string())
        .spawn(move || {
            let outcome = read_pty_output_loop(reader, limit, deadline);
            let _ = sender.send(outcome);
        }) {
        Ok(handle) => handle,
        Err(error) => return PtyDiagnosticRead::Failed(error.to_string()),
    };

    let remaining = deadline.saturating_duration_since(Instant::now());
    match receiver.recv_timeout(remaining) {
        Ok(outcome) => {
            let _ = reader_thread.join();
            outcome
        }
        Err(mpsc::RecvTimeoutError::Timeout) => {
            // The reader may be in a platform call that cannot be interrupted
            // by dropping its handle. Do not join it here: the caller's bound
            // is more important than reclaiming an already-abandoned helper.
            drop(reader_thread);
            PtyDiagnosticRead::TimedOut
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            let _ = reader_thread.join();
            PtyDiagnosticRead::Failed("diagnostic reader stopped unexpectedly".to_string())
        }
    }
}

fn wait_pty_child_bounded(
    child: &mut dyn Child,
    deadline: Instant,
) -> Result<Option<ExitStatus>, String> {
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(Some(status)),
            Ok(None) if Instant::now() >= deadline => return Ok(None),
            Ok(None) => thread::sleep(
                PTY_DIAGNOSE_POLL_INTERVAL.min(deadline.saturating_duration_since(Instant::now())),
            ),
            Err(error) => return Err(error.to_string()),
        }
    }
}

#[cfg(target_os = "windows")]
fn terminate_pty_diagnostic_child(
    child: &mut dyn Child,
    process_job: &crate::windows_process_job::ProcessJob,
) {
    let _ = process_job.terminate();
    let _ = child.kill();
}

#[cfg(not(target_os = "windows"))]
fn terminate_pty_diagnostic_child(child: &mut dyn Child) {
    let _ = child.kill();
}

fn reap_pty_diagnostic_child(child: &mut dyn Child) {
    let deadline = Instant::now() + PTY_DIAGNOSE_KILL_GRACE;
    let _ = wait_pty_child_bounded(child, deadline);
}

fn run_pty_diagnose() -> Result<DiagnoseReport, String> {
    info!("pty_diagnose: starting");
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: 24,
            cols: 80,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("openpty: {e}"))?;

    #[cfg(target_os = "windows")]
    let (mut cmd, process_job, launch_gate) = {
        let process_job = crate::windows_process_job::ProcessJob::new()
            .map_err(|error| format!("create diagnostic process job: {error}"))?;
        let launch_gate = crate::windows_process_job::ProcessLaunchGate::new()
            .map_err(|error| format!("create diagnostic launch gate: {error}"))?;
        let launcher = launch_gate
            .launcher("cmd.exe", ["/C", "echo coven-cave-pty-ok"])
            .map_err(|error| format!("prepare diagnostic launch gate: {error}"))?;
        (
            CommandBuilder::from_argv(launcher.into_argv()),
            process_job,
            launch_gate,
        )
    };

    #[cfg(not(target_os = "windows"))]
    let mut cmd = {
        let mut c = CommandBuilder::new("/bin/sh");
        c.args(["-c", "echo coven-cave-pty-ok"]);
        c
    };
    cmd.env("PATH", augmented_path());
    #[cfg(not(target_os = "windows"))]
    cmd.env("TERM", "xterm-256color");

    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("spawn: {e}"))?;
    #[cfg(target_os = "windows")]
    {
        let pid = match child.process_id() {
            Some(pid) => pid,
            None => {
                let _ = child.kill();
                return Err("diagnostic child did not expose a process id".to_string());
            }
        };
        if let Err(error) = process_job.assign_pid(pid) {
            let _ = child.kill();
            return Err(format!("assign diagnostic process job: {error}"));
        }
        if let Err(error) = launch_gate.release() {
            let _ = process_job.terminate();
            let _ = child.kill();
            return Err(format!("release diagnostic launch gate: {error}"));
        }
    }
    let pid = child.process_id();
    let reader = match pair.master.try_clone_reader() {
        Ok(reader) => reader,
        Err(error) => {
            #[cfg(target_os = "windows")]
            terminate_pty_diagnostic_child(child.as_mut(), &process_job);
            #[cfg(not(target_os = "windows"))]
            terminate_pty_diagnostic_child(child.as_mut());
            reap_pty_diagnostic_child(child.as_mut());
            return Err(format!("reader: {error}"));
        }
    };
    drop(pair.master);
    drop(pair.slave);

    let deadline = Instant::now() + PTY_DIAGNOSE_TIMEOUT;
    let buf = match read_pty_output_bounded(reader, PTY_DIAGNOSE_MAX_OUTPUT_BYTES, deadline) {
        PtyDiagnosticRead::Complete(output) => output,
        PtyDiagnosticRead::LimitExceeded => {
            #[cfg(target_os = "windows")]
            terminate_pty_diagnostic_child(child.as_mut(), &process_job);
            #[cfg(not(target_os = "windows"))]
            terminate_pty_diagnostic_child(child.as_mut());
            reap_pty_diagnostic_child(child.as_mut());
            return Err(format!(
                "diagnostic PTY output exceeded {PTY_DIAGNOSE_MAX_OUTPUT_BYTES} bytes"
            ));
        }
        PtyDiagnosticRead::TimedOut => {
            #[cfg(target_os = "windows")]
            terminate_pty_diagnostic_child(child.as_mut(), &process_job);
            #[cfg(not(target_os = "windows"))]
            terminate_pty_diagnostic_child(child.as_mut());
            reap_pty_diagnostic_child(child.as_mut());
            return Err(format!(
                "diagnostic PTY read timed out after {}s",
                PTY_DIAGNOSE_TIMEOUT.as_secs()
            ));
        }
        PtyDiagnosticRead::Failed(error) => {
            #[cfg(target_os = "windows")]
            terminate_pty_diagnostic_child(child.as_mut(), &process_job);
            #[cfg(not(target_os = "windows"))]
            terminate_pty_diagnostic_child(child.as_mut());
            reap_pty_diagnostic_child(child.as_mut());
            return Err(format!("diagnostic PTY read failed: {error}"));
        }
    };
    let exit = match wait_pty_child_bounded(child.as_mut(), deadline) {
        Ok(Some(status)) => status.exit_code().try_into().ok(),
        Ok(None) => {
            #[cfg(target_os = "windows")]
            terminate_pty_diagnostic_child(child.as_mut(), &process_job);
            #[cfg(not(target_os = "windows"))]
            terminate_pty_diagnostic_child(child.as_mut());
            reap_pty_diagnostic_child(child.as_mut());
            return Err(format!(
                "diagnostic PTY child did not exit within {}s",
                PTY_DIAGNOSE_TIMEOUT.as_secs()
            ));
        }
        Err(error) => {
            #[cfg(target_os = "windows")]
            terminate_pty_diagnostic_child(child.as_mut(), &process_job);
            #[cfg(not(target_os = "windows"))]
            terminate_pty_diagnostic_child(child.as_mut());
            reap_pty_diagnostic_child(child.as_mut());
            return Err(format!("diagnostic PTY wait failed: {error}"));
        }
    };

    let output = String::from_utf8_lossy(&buf).to_string();
    info!(
        "pty_diagnose: pid={:?} exit={:?} bytes={} output={:?}",
        pid,
        exit,
        buf.len(),
        output
    );
    Ok(DiagnoseReport {
        pid,
        exit,
        bytes: buf.len(),
        output,
    })
}

#[derive(Debug, Serialize)]
pub struct DiagnoseReport {
    pub pid: Option<u32>,
    pub exit: Option<i32>,
    pub bytes: usize,
    pub output: String,
}

/// Validate and normalize the optional working directory supplied by the UI.
///
/// The renderer may choose which known project root a terminal opens in, but it
/// must not be able to smuggle command-line authority through cwd edge cases.
/// Invalid or non-directory values are rejected before process spawn.
fn validated_cwd(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(raw) = raw else {
        return Ok(None);
    };

    let normalized = normalize_cwd(raw);
    let path = std::path::Path::new(&normalized);
    let metadata = std::fs::metadata(path)
        .map_err(|e| format!("invalid project_root '{}': {}", normalized, e))?;
    if !metadata.is_dir() {
        return Err(format!(
            "invalid project_root '{}': not a directory",
            normalized
        ));
    }

    Ok(Some(normalized))
}

/// Normalize a working directory path so portable-pty / Node's lstat
/// doesn't trip on edge cases.
///
/// - Windows bare drive letter "C:" → "C:\" (lstat("C:") returns EISDIR)
/// - Windows drive letter with forward slashes "C:/foo" → "C:\foo"
/// - Everything else: returned as-is.
fn normalize_cwd(raw: &str) -> String {
    #[cfg(target_os = "windows")]
    {
        // "C:" or "c:" with nothing after → append backslash
        if raw.len() == 2 && raw.as_bytes()[1] == b':' {
            return format!("{}\\", raw);
        }
        // Replace forward slashes with backslashes on Windows
        return raw.replace('/', "\\");
    }
    #[cfg(not(target_os = "windows"))]
    raw.to_string()
}

fn pty_size_from_options(options: &StartOptions) -> PtySize {
    pty_size(
        options.cols.unwrap_or(DEFAULT_PTY_COLS),
        options.rows.unwrap_or(DEFAULT_PTY_ROWS),
    )
}

fn pty_size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: if rows == 0 { DEFAULT_PTY_ROWS } else { rows },
        cols: if cols == 0 { DEFAULT_PTY_COLS } else { cols },
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// Default shell for the current platform.
fn default_shell() -> String {
    #[cfg(target_os = "windows")]
    {
        // Prefer PowerShell when available; fall back to cmd.exe.
        let ps_paths = [
            "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
            "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
        ];
        for p in ps_paths.iter() {
            if std::path::Path::new(p).exists() {
                return p.to_string();
            }
        }
        "cmd.exe".to_string()
    }
    #[cfg(target_os = "macos")]
    {
        "/bin/zsh".to_string()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string())
    }
}

/// Default args for the default shell.
fn default_shell_args() -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        // PowerShell: -NoLogo for clean startup; cmd.exe takes no login flag.
        let shell = default_shell();
        if shell.ends_with("pwsh.exe") || shell.ends_with("powershell.exe") {
            return vec!["-NoLogo".to_string()];
        }
        vec![]
    }
    #[cfg(not(target_os = "windows"))]
    vec!["-l".to_string()]
}

fn augmented_path() -> String {
    let inherited = std::env::var("PATH").unwrap_or_default();

    #[cfg(target_os = "windows")]
    {
        // On Windows, augment with common tool locations not always on PATH.
        let home = std::env::var("USERPROFILE").unwrap_or_default();
        let pf = std::env::var("ProgramFiles").unwrap_or_else(|_| "C:\\Program Files".into());
        let extras = [
            format!("{}\\nodejs", pf),
            format!("{}\\Git\\cmd", pf),
            format!("{}\\Git\\bin", pf),
            format!("{}\\PowerShell\\7", pf),
            format!("{}\\.cargo\\bin", home),
            format!("{}\\.volta\\bin", home),
            format!("{}\\.bun\\bin", home),
        ];
        let sep = ';';
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        let mut out = String::new();
        for part in inherited
            .split(sep)
            .chain(extras.iter().map(|s| s.as_str()))
        {
            if part.is_empty() || !seen.insert(part.to_string()) {
                continue;
            }
            if !out.is_empty() {
                out.push(sep);
            }
            out.push_str(part);
        }
        return out;
    }

    #[cfg(not(target_os = "windows"))]
    {
        let extras = [
            "/opt/homebrew/bin",
            "/opt/homebrew/sbin",
            "/usr/local/bin",
            "/usr/local/sbin",
            "/usr/bin",
            "/bin",
            "/usr/sbin",
            "/sbin",
        ];
        let mut seen: HashSet<&str> = HashSet::new();
        let mut out = String::new();
        for part in inherited.split(':').chain(extras.iter().copied()) {
            if part.is_empty() || !seen.insert(part) {
                continue;
            }
            if !out.is_empty() {
                out.push(':');
            }
            out.push_str(part);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc;
    use std::time::Duration;

    #[test]
    fn window_retirement_cannot_miss_a_concurrent_session_commit() {
        let lifecycle = Arc::new(PtyWindowLifecycle::default());
        let current = Arc::new(AtomicBool::new(true));
        let session_exists = Arc::new(AtomicBool::new(false));
        let (commit_entered_tx, commit_entered_rx) = mpsc::channel();
        let (release_commit_tx, release_commit_rx) = mpsc::channel();

        let commit_thread = {
            let lifecycle = Arc::clone(&lifecycle);
            let current = Arc::clone(&current);
            let session_exists = Arc::clone(&session_exists);
            thread::spawn(move || {
                lifecycle.commit_if_current(
                    || current.load(Ordering::SeqCst),
                    || {
                        commit_entered_tx.send(()).expect("signal commit");
                        release_commit_rx.recv().expect("release commit");
                        session_exists.store(true, Ordering::SeqCst);
                    },
                )
            })
        };
        commit_entered_rx.recv().expect("commit entered lifecycle");

        let (retired_tx, retired_rx) = mpsc::channel();
        current.store(false, Ordering::SeqCst);
        let retire_thread = {
            let lifecycle = Arc::clone(&lifecycle);
            let session_exists = Arc::clone(&session_exists);
            thread::spawn(move || {
                lifecycle.retire(|| session_exists.store(false, Ordering::SeqCst));
                retired_tx.send(()).expect("signal retirement");
            })
        };
        assert!(
            retired_rx.recv_timeout(Duration::from_millis(25)).is_err(),
            "retirement must wait while a session commit owns the lifecycle gate"
        );

        release_commit_tx.send(()).expect("release commit");
        assert!(commit_thread.join().expect("commit thread").is_some());
        retired_rx
            .recv_timeout(Duration::from_secs(1))
            .expect("retirement completes after commit");
        retire_thread.join().expect("retire thread");
        assert!(!session_exists.load(Ordering::SeqCst));
    }

    #[test]
    fn session_commit_is_rejected_after_window_generation_is_retired() {
        let lifecycle = PtyWindowLifecycle::default();
        let current = AtomicBool::new(false);
        let session_exists = AtomicBool::new(false);

        lifecycle.retire(|| session_exists.store(false, Ordering::SeqCst));
        let committed = lifecycle.commit_if_current(
            || current.load(Ordering::SeqCst),
            || session_exists.store(true, Ordering::SeqCst),
        );

        assert!(committed.is_none());
        assert!(!session_exists.load(Ordering::SeqCst));
    }

    #[test]
    fn pty_start_worker_returns_dependency_panics_as_errors() {
        let result: Result<(), String> =
            tauri::async_runtime::block_on(run_pty_start_worker(|| {
                panic!("simulated ConPTY dependency panic")
            }));

        let error = result.expect_err("a blocking-worker panic must not escape the IPC task");
        assert!(
            error.contains("PTY startup worker failed"),
            "unexpected worker error: {error}"
        );
    }

    #[test]
    fn start_options_rejects_renderer_supplied_process_authority() {
        let payload = r#"{
            "thread_id": "cave.comux.test",
            "command": "/bin/sh",
            "args": ["-c", "echo owned"],
            "env": { "PATH": "/tmp" }
        }"#;

        let err = serde_json::from_str::<StartOptions>(payload)
            .expect_err("process authority fields must not deserialize");
        assert!(
            err.to_string().contains("unknown field"),
            "unexpected serde error: {err}"
        );
    }

    #[test]
    fn start_options_accepts_terminal_shape() {
        let payload = r#"{
            "thread_id": "cave.comux.test",
            "project_root": null,
            "cols": 120,
            "rows": 40
        }"#;

        let options = serde_json::from_str::<StartOptions>(payload)
            .expect("terminal pty_start options should deserialize");
        assert_eq!(options.thread_id, "cave.comux.test");
        assert_eq!(options.cols, Some(120));
        assert_eq!(options.rows, Some(40));
    }

    #[test]
    fn terminal_session_keys_are_isolated_by_main_window() {
        let primary = PtySessionKey::new("main", 1, "cave.comux.test");
        let secondary = PtySessionKey::new("main-2", 1, "cave.comux.test");

        assert_ne!(primary, secondary);
        let sessions = HashSet::from([primary, secondary]);
        assert_eq!(sessions.len(), 2);
    }

    #[test]
    fn terminal_session_keys_do_not_cross_recreated_window_generations() {
        assert_ne!(
            PtySessionKey::new("main-2", 7, "cave.comux.test"),
            PtySessionKey::new("main-2", 8, "cave.comux.test"),
        );
    }

    #[test]
    fn trusting_a_new_main_origin_revokes_every_previous_origin() {
        TRUSTED_MAIN_ORIGINS.lock().clear();
        let first = Url::parse("http://127.0.0.1:3100/chat").expect("first loopback URL");
        let second = Url::parse("http://127.0.0.1:3200/chat").expect("second loopback URL");

        trust_main_origin(&first);
        trust_main_origin(&second);
        assert_eq!(
            *TRUSTED_MAIN_ORIGINS.lock(),
            HashSet::from(["http://127.0.0.1:3200".to_string()]),
        );

        let invalid = Url::parse("file:///tmp/coven-cave.html").expect("file URL");
        trust_main_origin(&invalid);
        assert!(TRUSTED_MAIN_ORIGINS.lock().is_empty());
    }

    #[test]
    fn pty_size_from_options_rejects_zero_sized_terminal_startup() {
        let options = StartOptions {
            thread_id: "cave.comux.test".to_string(),
            project_root: None,
            cols: Some(0),
            rows: Some(0),
        };

        let size = pty_size_from_options(&options);
        assert_eq!(size.cols, 120);
        assert_eq!(size.rows, 40);
        assert_eq!(size.pixel_width, 0);
        assert_eq!(size.pixel_height, 0);
    }

    #[test]
    fn validated_cwd_rejects_non_directories() {
        let file = std::env::temp_dir().join(format!("coven-cave-pty-test-{}", std::process::id()));
        std::fs::write(&file, b"not a directory").expect("write temp file");

        let err = validated_cwd(file.to_str()).expect_err("files are not valid cwd roots");
        assert!(err.contains("not a directory"), "unexpected error: {err}");

        let _ = std::fs::remove_file(file);
    }

    struct RepeatingReader;

    impl Read for RepeatingReader {
        fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
            buffer.fill(b'x');
            Ok(buffer.len())
        }
    }

    struct StallingReader;

    impl Read for StallingReader {
        fn read(&mut self, _buffer: &mut [u8]) -> std::io::Result<usize> {
            thread::sleep(Duration::from_millis(250));
            Ok(0)
        }
    }

    #[test]
    fn pty_diagnostic_reader_stops_at_the_output_cap() {
        let result = read_pty_output_bounded(
            Box::new(RepeatingReader),
            128,
            Instant::now() + Duration::from_secs(1),
        );

        assert_eq!(result, PtyDiagnosticRead::LimitExceeded);
    }

    #[test]
    fn pty_diagnostic_reader_does_not_wait_forever_for_a_stalled_pty() {
        let started = Instant::now();
        let result = read_pty_output_bounded(
            Box::new(StallingReader),
            128,
            started + Duration::from_millis(25),
        );

        assert_eq!(result, PtyDiagnosticRead::TimedOut);
        assert!(
            started.elapsed() < Duration::from_millis(150),
            "bounded PTY read took {:?}",
            started.elapsed()
        );
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn pty_diagnose_spawns_shell_and_reads_output() {
        let report = run_pty_diagnose().expect("pty diagnostic should run");

        assert!(
            report.output.contains("coven-cave-pty-ok"),
            "expected diagnostic marker in PTY output, got {:?}",
            report.output,
        );
        assert!(
            report.bytes > 0,
            "diagnostic PTY should produce output bytes"
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn pty_diagnostic_uses_the_private_gated_launcher() {
        let gate = crate::windows_process_job::ProcessLaunchGate::new()
            .expect("create diagnostic launch gate");
        let argv = gate
            .launcher("cmd.exe", ["/C", "echo coven-cave-pty-ok"])
            .expect("build diagnostic launcher")
            .into_argv();

        assert_eq!(
            argv[0],
            std::env::current_exe().expect("current executable")
        );
        assert_eq!(argv[1], "--coven-cave-internal-gated-child-v1");
        assert_eq!(argv[5], "cmd.exe");
        assert_eq!(argv[6], "/C");
        assert_eq!(argv[7], "echo coven-cave-pty-ok");
    }
}
