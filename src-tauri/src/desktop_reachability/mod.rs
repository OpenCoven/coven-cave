#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

mod daemon;
mod launch_agent;
mod process;
mod tailscale;
#[cfg(all(test, desktop))]
mod tests;

#[cfg(desktop)]
pub(crate) use daemon::run_sidecar_daemon_if_requested;
#[cfg(desktop)]
use daemon::*;
#[cfg(desktop)]
use launch_agent::*;
#[cfg(desktop)]
pub(crate) use process::{
    handoff_to_background_daemon, prepare_gui_reachability, sidecar_reachability_ready,
    GuiReachability,
};
#[cfg(desktop)]
use process::*;
#[cfg(desktop)]
pub(crate) use tailscale::repair_tailscale_serve_for_port;
#[cfg(desktop)]
use tailscale::*;

#[cfg(desktop)]
use super::desktop_reachability_policy::owns_shared_reachability;
#[cfg(all(desktop, target_os = "macos"))]
use super::desktop_reachability_policy::{reconcile_launch_agent, run_owned_daemon, LaunchAgentAction};
use super::*;

#[cfg(all(desktop, target_os = "macos"))]
use fs2::FileExt;
#[cfg(desktop)]
use serde::{Deserialize, Serialize};
#[cfg(all(desktop, target_os = "macos"))]
use std::io::Read;
#[cfg(desktop)]
use std::io::Write;
#[cfg(all(desktop, target_os = "macos"))]
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
#[cfg(all(desktop, target_os = "macos"))]
use std::os::unix::io::AsRawFd;
#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
#[cfg(all(desktop, target_os = "macos"))]
use std::sync::OnceLock;

#[cfg(desktop)]
const REACHABILITY_CONFIG_FILE: &str = "desktop-reachability.json";
#[cfg(desktop)]
const GUI_ACTIVE_FILE: &str = "desktop-gui-active.json";
#[cfg(desktop)]
const DAEMON_STATE_FILE: &str = "desktop-daemon-state.json";
#[cfg(all(desktop, target_os = "macos"))]
const OWNERSHIP_LOCK_FILE: &str = "desktop-reachability-ownership.lock";
#[cfg(desktop)]
const LAUNCH_AGENT_LABEL: &str = "ai.opencoven.cave";
#[cfg(desktop)]
const MOBILE_PAIRED_FILE: &str = "mobile-paired.json";
#[cfg(desktop)]
const POWER_MONITOR_INTERVAL: Duration = Duration::from_secs(5);
#[cfg(desktop)]
const SERVE_REPAIR_INTERVAL: Duration = Duration::from_secs(30);
#[cfg(all(desktop, target_os = "macos"))]
const SERVE_REPAIR_TIMEOUT: Duration = Duration::from_secs(10);
#[cfg(all(desktop, target_os = "macos"))]
const SERVE_REPAIR_OUTPUT_BYTES: usize = 64 * 1024;
#[cfg(all(desktop, target_os = "macos"))]
const SERVE_REPAIR_OUTPUT_DRAIN: Duration = Duration::from_millis(250);
#[cfg(all(desktop, target_os = "macos"))]
const SERVE_REPAIR_KILL_GRACE: Duration = Duration::from_millis(500);
#[cfg(desktop)]
const TAILSCALE_SERVE_LEASE_FILE: &str = "tailscale-serve-ownership.lock";
#[cfg(desktop)]
const TAILSCALE_SERVE_LEASE_VERSION: u8 = 1;
#[cfg(all(desktop, target_os = "macos"))]
const TAILSCALE_SERVE_LEASE_TIMEOUT: Duration = Duration::from_millis(1500);
#[cfg(all(desktop, target_os = "macos"))]
const TAILSCALE_SERVE_LEASE_POLL: Duration = Duration::from_millis(50);
#[cfg(all(desktop, target_os = "macos"))]
const TAILSCALE_SERVE_RECLAMATION_PORT: u16 = 61_987;

#[cfg(desktop)]
const DAEMON_STOP_TIMEOUT: Duration = Duration::from_secs(5);

#[cfg(all(desktop, target_os = "macos"))]
static DAEMON_SHUTDOWN_REQUESTED: AtomicBool = AtomicBool::new(false);

#[cfg(all(desktop, target_os = "macos"))]
static SERVE_REPAIR_STATE: OnceLock<Mutex<ServeRepairState>> = OnceLock::new();

#[cfg(desktop)]
#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
struct ServeMutationLeaseRecord {
    version: u8,
    pid: u32,
    token: String,
}

#[cfg(all(desktop, target_os = "macos"))]
struct ServeMutationLease {
    path: PathBuf,
    candidate_path: PathBuf,
    record: ServeMutationLeaseRecord,
}

#[cfg(all(desktop, target_os = "macos"))]
impl Drop for ServeMutationLease {
    fn drop(&mut self) {
        let current = std::fs::read_to_string(&self.path)
            .ok()
            .and_then(|raw| serde_json::from_str::<ServeMutationLeaseRecord>(&raw).ok());
        if current
            .as_ref()
            .is_some_and(|current| serve_mutation_lease_matches(&self.record, current))
        {
            let _ = std::fs::remove_file(&self.path);
        }
        let _ = std::fs::remove_file(&self.candidate_path);
    }
}

#[cfg(desktop)]
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(super) struct DesktopReachabilityConfig {
    pub(super) prevent_sleep: bool,
    pub(super) prevent_sleep_on_ac_only: bool,
    pub(super) daemon_mode: bool,
}

#[cfg(desktop)]
impl Default for DesktopReachabilityConfig {
    fn default() -> Self {
        Self {
            prevent_sleep: false,
            prevent_sleep_on_ac_only: true,
            daemon_mode: false,
        }
    }
}

#[cfg(desktop)]
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DesktopReachabilityStatus {
    supported: bool,
    background_availability_supported: bool,
    config: DesktopReachabilityConfig,
    paired_phone_seen: bool,
    launch_agent_installed: bool,
    prevent_sleep_active: bool,
    detail: Option<String>,
}

#[cfg(desktop)]
struct PowerAssertion {
    child: Child,
    on_ac_only: bool,
}

#[cfg(desktop)]
#[derive(Clone, Debug, Deserialize, Serialize)]
struct ProcessLease {
    pid: u32,
    identity: String,
}

#[cfg(desktop)]
#[derive(Clone, Debug, Deserialize, Serialize)]
struct DaemonSidecarState {
    #[serde(flatten)]
    lease: ProcessLease,
    port: u16,
}

/// The GUI marker is also the recovery record for its independently spawned
/// Node child.  A force-quit can leave that child alive after the GUI process
/// has gone away, so the daemon must be able to identity-check and reap it
/// before selecting a fallback port.
#[cfg(desktop)]
#[derive(Clone, Debug, Deserialize, Serialize)]
struct GuiOwnershipState {
    #[serde(flatten)]
    lease: ProcessLease,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    sidecar: Option<DaemonSidecarState>,
}

#[cfg(desktop)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TailscaleServeMode {
    Https,
    Http(u16),
}

#[cfg(desktop)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum LoopbackHost {
    Ipv4,
    Ipv6,
    Localhost,
}

#[cfg(desktop)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct LoopbackBackend {
    host: LoopbackHost,
    port: u16,
}

#[cfg(desktop)]
impl LoopbackBackend {
    const fn ipv4(port: u16) -> Self {
        Self {
            host: LoopbackHost::Ipv4,
            port,
        }
    }
}

#[cfg(desktop)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ServeProxyTarget {
    Loopback(LoopbackBackend),
    Protected,
}

#[cfg(desktop)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ServeRepairDecision {
    Noop,
    Preserve,
    Repair(TailscaleServeMode),
}

#[cfg(all(desktop, target_os = "macos"))]
#[derive(Default)]
struct ServeRepairState {
    running: bool,
    pending_port: Option<u16>,
}

/// An advisory lock shared by GUI startup and the launchd daemon. Holding it
/// from the last GUI-marker check through daemon-state persistence prevents an
/// unrecorded daemon child from racing a newly-started GUI sidecar.
#[cfg(all(desktop, target_os = "macos"))]
struct ReachabilityOwnershipLease {
    file: std::fs::File,
}

#[cfg(all(desktop, target_os = "macos"))]
impl Drop for ReachabilityOwnershipLease {
    fn drop(&mut self) {
        let _ = FileExt::unlock(&self.file);
    }
}

#[cfg(desktop)]
#[derive(Default)]
pub(super) struct DesktopReachabilityRuntime {
    target_pid: AtomicU32,
    power_assertion: Mutex<Option<PowerAssertion>>,
    monitor_started: AtomicBool,
}

#[cfg(desktop)]
impl DesktopReachabilityRuntime {
    fn set_target_pid(&self, pid: u32) {
        self.target_pid.store(pid, Ordering::Release);
    }

    fn clear_target_pid(&self) {
        self.target_pid.store(0, Ordering::Release);
    }

    fn target_pid(&self) -> Option<u32> {
        match self.target_pid.load(Ordering::Acquire) {
            0 => None,
            pid => Some(pid),
        }
    }

    fn start_monitor(
        self: &Arc<Self>,
        app: tauri::AppHandle,
        config_path: PathBuf,
        paired_path: PathBuf,
    ) {
        if self.monitor_started.swap(true, Ordering::AcqRel) {
            return;
        }
        let runtime = Arc::downgrade(self);
        thread::spawn(move || loop {
            let Some(runtime) = runtime.upgrade() else {
                break;
            };
            runtime.reconcile_power(&app, &config_path, &paired_path);
            drop(runtime);
            thread::sleep(POWER_MONITOR_INTERVAL);
        });
    }

    fn reconcile_power(&self, app: &tauri::AppHandle, config_path: &Path, paired_path: &Path) {
        #[cfg(target_os = "macos")]
        {
            let config = read_reachability_config(config_path);
            let paired = paired_phone_seen(paired_path);
            let target_pid = self
                .target_pid()
                .filter(|pid| owned_sidecar_is_live(app, *pid));
            if target_pid.is_none() {
                self.clear_target_pid();
            }
            // Short-circuit before spawning `/usr/bin/pmset -g batt`: when
            // sleep prevention is disabled, unpaired, or not restricted to AC
            // power, checking battery state every 5 seconds is wasted process
            // churn.
            let desired = config.prevent_sleep
                && paired
                && mobile_mode_enabled()
                && target_pid.is_some()
                && (!config.prevent_sleep_on_ac_only
                    || power_assertion_is_effective(true, mac_is_on_ac_power()));
            let mut assertion = match self.power_assertion.lock() {
                Ok(guard) => guard,
                Err(poisoned) => poisoned.into_inner(),
            };

            if let Some(current) = assertion.as_mut() {
                let still_running = current.child.try_wait().ok().flatten().is_none();
                if !desired
                    || !still_running
                    || current.on_ac_only != config.prevent_sleep_on_ac_only
                {
                    let _ = current.child.kill();
                    let _ = current.child.wait();
                    *assertion = None;
                }
            }

            if assertion.is_none() && desired {
                let pid = target_pid.expect("desired assertion has a target pid");
                match spawn_power_assertion(pid, config.prevent_sleep_on_ac_only) {
                    Ok(child) => {
                        log::info!(
                            "[cave] prevent-sleep assertion active for sidecar pid {pid} ({})",
                            if config.prevent_sleep_on_ac_only {
                                "AC power only"
                            } else {
                                "battery and AC power"
                            }
                        );
                        *assertion = Some(PowerAssertion {
                            child,
                            on_ac_only: config.prevent_sleep_on_ac_only,
                        });
                    }
                    Err(error) => {
                        log::warn!("[cave] could not start prevent-sleep assertion: {error}");
                    }
                }
            }
        }

        #[cfg(not(target_os = "macos"))]
        {
            let _ = (app, config_path, paired_path);
        }
    }

    fn power_active(&self) -> bool {
        let mut assertion = match self.power_assertion.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        let Some(current) = assertion.as_mut() else {
            return false;
        };
        if current.child.try_wait().ok().flatten().is_some() {
            *assertion = None;
            return false;
        }
        #[cfg(target_os = "macos")]
        if current.on_ac_only && !mac_is_on_ac_power() {
            return false;
        }
        true
    }
}

#[cfg(desktop)]
impl Drop for DesktopReachabilityRuntime {
    fn drop(&mut self) {
        let assertion = match self.power_assertion.get_mut() {
            Ok(assertion) => assertion,
            Err(poisoned) => poisoned.into_inner(),
        };
        if let Some(mut assertion) = assertion.take() {
            let _ = assertion.child.kill();
            let _ = assertion.child.wait();
        }
    }
}

#[cfg(desktop)]
pub(super) fn cave_home_path() -> PathBuf {
    if let Ok(explicit) = std::env::var("COVEN_CAVE_HOME") {
        if !explicit.trim().is_empty() {
            return PathBuf::from(explicit);
        }
    }
    if let Ok(coven_home) = std::env::var("COVEN_HOME") {
        if !coven_home.trim().is_empty() {
            return PathBuf::from(coven_home).join("cave");
        }
    }
    let home = std::env::var(if cfg!(target_os = "windows") {
        "USERPROFILE"
    } else {
        "HOME"
    })
    .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home).join(".coven").join("cave")
}

#[cfg(desktop)]
fn paired_phone_path() -> PathBuf {
    cave_home_path().join(MOBILE_PAIRED_FILE)
}

#[cfg(desktop)]
fn paired_phone_seen(path: &Path) -> bool {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|value| value.get("lastSeenAt").and_then(|seen| seen.as_f64()))
        .is_some_and(f64::is_finite)
}

#[cfg(desktop)]
fn read_reachability_config(path: &Path) -> DesktopReachabilityConfig {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

#[cfg(desktop)]
fn launch_agent_reconciliation_required(
    previous: &DesktopReachabilityConfig,
    next: &DesktopReachabilityConfig,
    launch_agent_is_ready: bool,
    launch_agent_is_present: bool,
) -> bool {
    previous.daemon_mode != next.daemon_mode
        || (next.daemon_mode && !launch_agent_is_ready)
        || (!next.daemon_mode && launch_agent_is_present)
}

#[cfg(desktop)]
fn write_private_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("{} has no parent directory", path.display()))?;
    std::fs::create_dir_all(parent)
        .map_err(|error| format!("could not create {}: {error}", parent.display()))?;
    let temp = path.with_extension(format!("tmp-{}", std::process::id()));
    let json = serde_json::to_vec_pretty(value)
        .map_err(|error| format!("could not serialize {}: {error}", path.display()))?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(&temp)
        .map_err(|error| format!("could not open {}: {error}", temp.display()))?;
    file.write_all(&json)
        .and_then(|_| file.sync_all())
        .map_err(|error| format!("could not write {}: {error}", temp.display()))?;
    std::fs::rename(&temp, path)
        .map_err(|error| format!("could not replace {}: {error}", path.display()))
}

#[cfg(all(desktop, target_os = "macos"))]
fn acquire_reachability_ownership_lease(
    app_data_dir: &Path,
) -> Result<ReachabilityOwnershipLease, String> {
    std::fs::create_dir_all(app_data_dir)
        .map_err(|error| format!("could not create {}: {error}", app_data_dir.display()))?;
    let path = app_data_dir.join(OWNERSHIP_LOCK_FILE);
    let mut options = std::fs::OpenOptions::new();
    options.read(true).write(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options
        .open(&path)
        .map_err(|error| format!("could not open {}: {error}", path.display()))?;
    file.lock_exclusive()
        .map_err(|error| format!("could not acquire reachability ownership: {error}"))?;
    Ok(ReachabilityOwnershipLease { file })
}

#[cfg(desktop)]
fn mobile_mode_enabled() -> bool {
    let path = cave_home_path().join("preferences.json");
    let raw = std::fs::read_to_string(path).ok();
    mobile_mode_enabled_from_preferences(raw.as_deref())
}

#[cfg(desktop)]
fn mobile_mode_enabled_from_preferences(raw: Option<&str>) -> bool {
    raw.and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|value| {
            value
                .get("phone")
                .and_then(|phone| phone.get("mobileMode"))
                .and_then(serde_json::Value::as_bool)
        })
        // Match the preference schema: mobile mode is enabled until the user
        // explicitly persists it as false.
        .unwrap_or(true)
}

#[cfg(desktop)]
fn power_assertion_arguments(target_pid: u32, on_ac_only: bool) -> Vec<String> {
    vec![
        if on_ac_only { "-s" } else { "-i" }.to_string(),
        "-w".to_string(),
        target_pid.to_string(),
    ]
}

#[cfg(desktop)]
fn power_assertion_is_effective(on_ac_only: bool, on_ac_power: bool) -> bool {
    !on_ac_only || on_ac_power
}

#[cfg(all(desktop, target_os = "macos"))]
fn mac_is_on_ac_power() -> bool {
    Command::new("/usr/bin/pmset")
        .args(["-g", "batt"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()
        .filter(|output| output.status.success())
        .is_some_and(|output| String::from_utf8_lossy(&output.stdout).contains("AC Power"))
}

#[cfg(all(desktop, target_os = "macos"))]
fn spawn_power_assertion(target_pid: u32, on_ac_only: bool) -> std::io::Result<Child> {
    Command::new("/usr/bin/caffeinate")
        .args(power_assertion_arguments(target_pid, on_ac_only))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
}


#[cfg(desktop)]
pub(super) fn sidecar_reachability_stopped(app: &tauri::AppHandle) {
    let Some(runtime) = app.try_state::<Arc<DesktopReachabilityRuntime>>() else {
        return;
    };
    runtime.clear_target_pid();
    #[cfg(target_os = "macos")]
    if let Err(error) = clear_recorded_gui_sidecar(app) {
        log::warn!("[cave] could not clear GUI sidecar ownership: {error}");
    }
    if let Ok(app_data_dir) = app.path().app_data_dir() {
        runtime.reconcile_power(
            app,
            &app_data_dir.join(REACHABILITY_CONFIG_FILE),
            &paired_phone_path(),
        );
    }
}

#[cfg(desktop)]
fn status_for_app(app: &tauri::AppHandle) -> Result<DesktopReachabilityStatus, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("could not resolve app data: {error}"))?;
    let config_path = app_data_dir.join(REACHABILITY_CONFIG_FILE);
    let config = read_reachability_config(&config_path);
    let runtime = app.try_state::<Arc<DesktopReachabilityRuntime>>();
    Ok(DesktopReachabilityStatus {
        supported: cfg!(target_os = "macos") && owns_shared_reachability(&app.config().identifier),
        background_availability_supported: background_availability_supported(app),
        config,
        paired_phone_seen: owns_shared_reachability(&app.config().identifier)
            && paired_phone_seen(&paired_phone_path()),
        launch_agent_installed: owns_shared_reachability(&app.config().identifier)
            && launch_agent_installed(),
        prevent_sleep_active: runtime
            .as_ref()
            .is_some_and(|runtime| runtime.power_active()),
        detail: if !owns_shared_reachability(&app.config().identifier) {
            Some(
                "Desktop reachability controls are available in the installed CovenCave app."
                    .to_string(),
            )
        } else if cfg!(target_os = "macos") && !background_availability_supported(app) {
            Some(
                "Background availability is available in packaged macOS builds; this development build preserves the saved setting."
                    .to_string(),
            )
        } else if cfg!(target_os = "macos") {
            None
        } else {
            Some("Desktop reachability controls are available in the macOS app.".to_string())
        },
    })
}

#[cfg(desktop)]
#[tauri::command]
pub(super) fn desktop_reachability_status(
    app: tauri::AppHandle,
) -> Result<DesktopReachabilityStatus, String> {
    status_for_app(&app)
}

#[cfg(desktop)]
#[tauri::command]
pub(super) async fn desktop_reachability_configure(
    app: tauri::AppHandle,
    config: DesktopReachabilityConfig,
) -> Result<DesktopReachabilityStatus, String> {
    tauri::async_runtime::spawn_blocking(move || desktop_reachability_configure_blocking(app, config))
        .await
        .map_err(|_| "desktop reachability configuration task failed".to_string())?
}

#[cfg(desktop)]
fn desktop_reachability_configure_blocking(
    app: tauri::AppHandle,
    config: DesktopReachabilityConfig,
) -> Result<DesktopReachabilityStatus, String> {
    #[cfg(target_os = "macos")]
    {
        if !owns_shared_reachability(&app.config().identifier) {
            return Err(
                "Desktop reachability controls are available in the installed CovenCave app."
                    .to_string(),
            );
        }
        let app_data_dir = app
            .path()
            .app_data_dir()
            .map_err(|error| format!("could not resolve app data: {error}"))?;
        // This covers the config write and launchd reconciliation together so
        // window teardown cannot hand off a daemon while a settings mutation
        // is rolling back its opt-in state.
        let _ownership = acquire_reachability_ownership_lease(&app_data_dir)?;
        let config_path = app_data_dir.join(REACHABILITY_CONFIG_FILE);
        let previous = read_reachability_config(&config_path);
        write_private_json(&config_path, &config)?;
        // Sleep-policy changes do not alter the LaunchAgent. Avoid replacing a
        // healthy background service merely because an unrelated option was
        // toggled; this also preserves the prior service if launchd is
        // temporarily unavailable.
        let installing_background_availability =
            config.daemon_mode && background_availability_supported(&app);
        let launch_agent_result = if !launch_agent_reconciliation_required(
            &previous,
            &config,
            launch_agent_installed(),
            launch_agent_present(),
        ) {
            Ok(())
        } else if installing_background_availability {
            install_launch_agent(&app, &app_data_dir)
        } else if config.daemon_mode {
            suspend_background_launch_agent(&app_data_dir)
        } else {
            uninstall_launch_agent(&app_data_dir)
        };
        if let Err(error) = launch_agent_result {
            let _ = write_private_json(&config_path, &previous);
            let restore_result = if previous.daemon_mode && background_availability_supported(&app) {
                install_launch_agent(&app, &app_data_dir)
            } else if previous.daemon_mode {
                suspend_background_launch_agent(&app_data_dir)
            } else {
                uninstall_launch_agent(&app_data_dir)
            };
            if let Err(restore_error) = restore_result {
                log::warn!(
                    "[cave] could not restore background availability after a failed settings change: {restore_error}"
                );
            }
            if installing_background_availability {
                return Err(format!(
                    "Background availability couldn’t start: {error}. Quit other Cave copies, reopen /Applications/CovenCave.app, and try again."
                ));
            }
            return Err(error);
        }
        if let Some(runtime) = app.try_state::<Arc<DesktopReachabilityRuntime>>() {
            runtime.reconcile_power(&app, &config_path, &paired_phone_path());
        }
        return status_for_app(&app);
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = config;
        status_for_app(&app)
    }
}
