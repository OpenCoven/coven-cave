use super::*;

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn app_data_path_without_handle() -> Result<PathBuf, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME is unavailable".to_string())?;
    Ok(PathBuf::from(home)
        .join("Library")
        .join("Application Support")
        .join(LAUNCH_AGENT_LABEL))
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn gui_is_active(app_data_dir: &Path) -> bool {
    read_gui_ownership_state(app_data_dir).is_some_and(|state| {
        lease_matches(&state.lease, process_identity(state.lease.pid).as_deref())
    })
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn read_gui_ownership_state(app_data_dir: &Path) -> Option<GuiOwnershipState> {
    std::fs::read_to_string(app_data_dir.join(GUI_ACTIVE_FILE))
        .ok()
        .and_then(|raw| serde_json::from_str::<GuiOwnershipState>(&raw).ok())
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn write_gui_ownership_state(app_data_dir: &Path, state: &GuiOwnershipState) -> Result<(), String> {
    write_private_json(&app_data_dir.join(GUI_ACTIVE_FILE), state)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn remove_gui_ownership_if_owned(app_data_dir: &Path, owner: &ProcessLease) {
    if read_gui_ownership_state(app_data_dir)
        .is_some_and(|state| state.lease.pid == owner.pid && state.lease.identity == owner.identity)
    {
        let _ = std::fs::remove_file(app_data_dir.join(GUI_ACTIVE_FILE));
    }
}

/// Take reachability ownership for this GUI, or report the GUI that already
/// holds it.
///
/// A live second owner returns `Ok(GuiReachability::AlreadyOwnedBy)` rather
/// than `Err`. This is not cosmetic: the caller runs inside Tauri's setup hook,
/// which on macOS executes within tao's `did_finish_launching` — an
/// Objective-C callback that cannot unwind. An `Err` there becomes a `panic!`
/// in a non-unwinding frame, which the runtime escalates to SIGABRT, so a
/// perfectly ordinary "it's already running" turned into a crash report.
/// `Err` is therefore reserved for genuine failures to determine ownership.
#[cfg(all(desktop, target_os = "macos"))]
pub(crate) fn prepare_gui_reachability(app: &tauri::AppHandle) -> Result<GuiReachability, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("could not resolve app data: {error}"))?;
    let _ownership = acquire_reachability_ownership_lease(&app_data_dir)?;
    let current_gui = current_process_lease()?;
    if let Some(existing) = read_gui_ownership_state(&app_data_dir) {
        if conflicts_with_live_gui(
            &existing.lease,
            &current_gui,
            process_identity(existing.lease.pid).as_deref(),
        ) {
            return Ok(GuiReachability::AlreadyOwnedBy {
                pid: existing.lease.pid,
            });
        }
        if existing.lease.pid == current_gui.pid && existing.lease.identity == current_gui.identity
        {
            // Setup can be re-entered during macOS lifecycle restoration. Keep
            // this GUI's existing sidecar lease rather than replacing it.
        } else {
            stop_recorded_gui_sidecar(&app_data_dir)?;
            write_gui_ownership_state(
                &app_data_dir,
                &GuiOwnershipState {
                    lease: current_gui.clone(),
                    sidecar: None,
                },
            )?;
        }
    } else {
        write_gui_ownership_state(
            &app_data_dir,
            &GuiOwnershipState {
                lease: current_gui.clone(),
                sidecar: None,
            },
        )?;
    }

    let config_path = app_data_dir.join(REACHABILITY_CONFIG_FILE);
    let config = read_reachability_config(&config_path);
    reconcile_app_launch_agent(app, &app_data_dir, &config)?;
    if config.daemon_mode && !background_availability_supported(app) {
        log::info!(
            "[cave] background availability is unavailable in this build; preserving its saved setting"
        );
    }
    Ok(GuiReachability::Acquired)
}

#[cfg(all(desktop, not(target_os = "macos")))]
pub(crate) fn prepare_gui_reachability(
    _app: &tauri::AppHandle,
) -> Result<GuiReachability, String> {
    Ok(GuiReachability::Acquired)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(crate) fn handoff_to_background_daemon(app: &tauri::AppHandle) {
    let Ok(app_data_dir) = app.path().app_data_dir() else {
        return;
    };
    let Ok(_ownership) = acquire_reachability_ownership_lease(&app_data_dir) else {
        log::warn!("[cave] could not acquire reachability ownership for daemon handoff");
        return;
    };
    let config = read_reachability_config(&app_data_dir.join(REACHABILITY_CONFIG_FILE));
    if !config.daemon_mode || !background_availability_supported(app) {
        if let Ok(owner) = current_process_lease() {
            remove_gui_ownership_if_owned(&app_data_dir, &owner);
        }
        return;
    }

    if !launch_agent_installed() {
        // Keep the marker in place until launchd has started its wrapper. That
        // wrapper then waits rather than racing the GUI's teardown to spawn a
        // second sidecar.
        if let Err(error) = install_launch_agent(app, &app_data_dir) {
            log::warn!("[cave] could not load background availability: {error}");
            return;
        }
    }
    if let Ok(owner) = current_process_lease() {
        remove_gui_ownership_if_owned(&app_data_dir, &owner);
    }
}

#[cfg(all(desktop, not(target_os = "macos")))]
pub(crate) fn handoff_to_background_daemon(_app: &tauri::AppHandle) {}

#[cfg(desktop)]
pub(crate) fn sidecar_reachability_ready(app: &tauri::AppHandle, port: u16, pid: u32) {
    #[cfg(target_os = "macos")]
    if let Err(error) = record_gui_sidecar(app, pid, port) {
        log::warn!("[cave] could not record GUI sidecar ownership: {error}");
    }
    // Serve routes and paired-phone state belong to the installed app, just
    // like its LaunchAgent. A separate GUI must not retarget that phone route.
    if !owns_shared_reachability(&app.config().identifier) {
        return;
    }
    repair_tailscale_serve_for_port(port);
    let Some(runtime) = app.try_state::<Arc<DesktopReachabilityRuntime>>() else {
        return;
    };
    runtime.set_target_pid(pid);
    let Ok(app_data_dir) = app.path().app_data_dir() else {
        return;
    };
    runtime.start_monitor(
        app.clone(),
        app_data_dir.join(REACHABILITY_CONFIG_FILE),
        paired_phone_path(),
    );
}

#[cfg(all(desktop, target_os = "macos"))]
#[repr(C)]
pub(super) struct ProcBsdInfo {
    flags: u32,
    status: u32,
    xstatus: u32,
    pid: u32,
    ppid: u32,
    uid: u32,
    gid: u32,
    ruid: u32,
    rgid: u32,
    svuid: u32,
    svgid: u32,
    reserved: u32,
    comm: [u8; 16],
    name: [u8; 32],
    nfiles: u32,
    pgid: u32,
    pjobc: u32,
    tdev: u32,
    tpgid: u32,
    nice: i32,
    start_seconds: u64,
    start_microseconds: u64,
}

#[cfg(all(desktop, target_os = "macos"))]
#[link(name = "proc")]
unsafe extern "C" {
    fn proc_pidinfo(
        pid: std::os::raw::c_int,
        flavor: std::os::raw::c_int,
        arg: u64,
        buffer: *mut std::ffi::c_void,
        buffer_size: std::os::raw::c_int,
    ) -> std::os::raw::c_int;
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn process_identity(pid: u32) -> Option<String> {
    // PROC_PIDTBSDINFO exposes the kernel-recorded birth timestamp with
    // microsecond precision. Unlike `ps -o lstart`, it cannot confuse a
    // process that reuses the same PID during the same wall-clock second.
    const PROC_PIDTBSDINFO: std::os::raw::c_int = 3;
    let mut info = std::mem::MaybeUninit::<ProcBsdInfo>::zeroed();
    let written = unsafe {
        proc_pidinfo(
            pid as std::os::raw::c_int,
            PROC_PIDTBSDINFO,
            0,
            info.as_mut_ptr().cast(),
            std::mem::size_of::<ProcBsdInfo>() as std::os::raw::c_int,
        )
    };
    if written < std::mem::size_of::<ProcBsdInfo>() as std::os::raw::c_int {
        return None;
    }
    let info = unsafe { info.assume_init() };
    (info.pid == pid).then(|| format!("{}.{}", info.start_seconds, info.start_microseconds))
}

#[cfg(desktop)]
pub(super) fn lease_matches(lease: &ProcessLease, current_identity: Option<&str>) -> bool {
    current_identity.is_some_and(|current| current == lease.identity)
}

/// What starting this GUI meant for reachability ownership.
///
/// Finding a live owner is an ordinary second-instance outcome, not a setup
/// failure, so it is reported as `Ok` and left for the caller to act on. See
/// `prepare_gui_reachability` for why the distinction is load-bearing.
#[cfg(desktop)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum GuiReachability {
    /// This process now owns reachability.
    Acquired,
    /// A different, still-live GUI owns it; this process must not take over.
    // Only macOS records GUI ownership, so nothing constructs this elsewhere.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    AlreadyOwnedBy { pid: u32 },
}

/// Whether a recorded ownership lease belongs to a *different* GUI that is
/// still alive.
///
/// Split out from `prepare_gui_reachability` so the conflict decision can be
/// tested without a live `AppHandle` — and kept on `cfg(desktop)` rather than
/// macOS so that test actually runs in CI, which has no macOS runner.
///
/// A recorded PID alone proves nothing: PIDs are reused. `lease_matches`
/// compares the kernel-recorded birth timestamp, so a reused PID reads as a
/// dead owner and this GUI is free to claim ownership.
#[cfg(desktop)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) fn conflicts_with_live_gui(
    existing: &ProcessLease,
    current: &ProcessLease,
    existing_identity: Option<&str>,
) -> bool {
    existing.pid != current.pid && lease_matches(existing, existing_identity)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn current_process_lease() -> Result<ProcessLease, String> {
    let pid = std::process::id();
    let identity = process_identity(pid)
        .ok_or_else(|| "could not establish the GUI process identity".to_string())?;
    Ok(ProcessLease { pid, identity })
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn record_gui_sidecar(app: &tauri::AppHandle, pid: u32, port: u16) -> Result<(), String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("could not resolve app data: {error}"))?;
    let _ownership = acquire_reachability_ownership_lease(&app_data_dir)?;
    let owner = current_process_lease()?;
    let Some(mut state) = read_gui_ownership_state(&app_data_dir) else {
        return Err("GUI reachability ownership is missing".to_string());
    };
    if state.lease.pid != owner.pid || state.lease.identity != owner.identity {
        return Err("this GUI does not own desktop reachability".to_string());
    }
    let identity = process_identity(pid)
        .ok_or_else(|| "could not establish GUI sidecar identity".to_string())?;
    state.sidecar = Some(DaemonSidecarState {
        lease: ProcessLease { pid, identity },
        port,
    });
    write_gui_ownership_state(&app_data_dir, &state)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn clear_recorded_gui_sidecar(app: &tauri::AppHandle) -> Result<(), String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("could not resolve app data: {error}"))?;
    let _ownership = acquire_reachability_ownership_lease(&app_data_dir)?;
    let owner = current_process_lease()?;
    let Some(mut state) = read_gui_ownership_state(&app_data_dir) else {
        return Ok(());
    };
    if state.lease.pid != owner.pid || state.lease.identity != owner.identity {
        return Ok(());
    }
    state.sidecar = None;
    write_gui_ownership_state(&app_data_dir, &state)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn read_daemon_sidecar_state(app_data_dir: &Path) -> Option<DaemonSidecarState> {
    std::fs::read_to_string(app_data_dir.join(DAEMON_STATE_FILE))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn stop_recorded_sidecar(state_path: &Path, state: &DaemonSidecarState) -> Result<(), String> {
    if !lease_matches(&state.lease, process_identity(state.lease.pid).as_deref()) {
        let _ = std::fs::remove_file(state_path);
        return Ok(());
    }
    let pid = state.lease.pid.to_string();
    if let Err(error) = run_process_signal("TERM", &pid) {
        // A natural child exit can land between the identity check and TERM.
        // Treat that race as a successful cleanup, but never hide an error for
        // a still-live process that we verified as ours.
        if !lease_matches(&state.lease, process_identity(state.lease.pid).as_deref()) {
            let _ = std::fs::remove_file(state_path);
            return Ok(());
        }
        return Err(error);
    }
    if !wait_for_process_exit(&state.lease, DAEMON_STOP_TIMEOUT) {
        if let Err(error) = run_process_signal("KILL", &pid) {
            if !lease_matches(&state.lease, process_identity(state.lease.pid).as_deref()) {
                let _ = std::fs::remove_file(state_path);
                return Ok(());
            }
            return Err(error);
        }
        if !wait_for_process_exit(&state.lease, Duration::from_secs(1)) {
            return Err(format!(
                "background sidecar {} did not stop",
                state.lease.pid
            ));
        }
    }
    let _ = std::fs::remove_file(state_path);
    Ok(())
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn stop_recorded_gui_sidecar(app_data_dir: &Path) -> Result<(), String> {
    let state_path = app_data_dir.join(GUI_ACTIVE_FILE);
    let Some(state) = read_gui_ownership_state(app_data_dir) else {
        return Ok(());
    };
    match state.sidecar {
        Some(sidecar) => stop_recorded_sidecar(&state_path, &sidecar),
        None => {
            let _ = std::fs::remove_file(state_path);
            Ok(())
        }
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn wait_for_process_exit(lease: &ProcessLease, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if !lease_matches(lease, process_identity(lease.pid).as_deref()) {
            return true;
        }
        thread::sleep(Duration::from_millis(100));
    }
    !lease_matches(lease, process_identity(lease.pid).as_deref())
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn run_process_signal(signal: &str, pid: &str) -> Result<(), String> {
    let output = Command::new("/bin/kill")
        .args(["-s", signal, pid])
        .output()
        .map_err(|error| format!("could not signal background sidecar: {error}"))?;
    if output.status.success() {
        Ok(())
    } else {
        Err(format!(
            "could not signal background sidecar: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn stop_recorded_daemon_sidecar(app_data_dir: &Path) -> Result<(), String> {
    let state_path = app_data_dir.join(DAEMON_STATE_FILE);
    let Some(state) = read_daemon_sidecar_state(app_data_dir) else {
        return Ok(());
    };
    stop_recorded_sidecar(&state_path, &state)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn owned_sidecar_is_live(app: &tauri::AppHandle, pid: u32) -> bool {
    let Some(state) = app.try_state::<SidecarState>() else {
        return false;
    };
    let mut sidecar = match state.0.lock() {
        Ok(sidecar) => sidecar,
        Err(_) => return false,
    };
    match sidecar.as_mut() {
        Some(process) => match process.is_live_with_pid(pid) {
            Ok(live) => live,
            Err(error) => {
                log::warn!("[cave] could not verify reachability sidecar ownership: {error}");
                false
            }
        },
        None => false,
    }
}
