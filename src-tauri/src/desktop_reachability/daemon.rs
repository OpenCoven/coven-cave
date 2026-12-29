use super::*;


#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn daemon_resource_dir(executable: &Path) -> Result<PathBuf, String> {
    let macos_dir = executable
        .parent()
        .ok_or_else(|| "daemon executable has no parent".to_string())?;
    let contents = macos_dir
        .parent()
        .ok_or_else(|| "daemon executable is not inside an app bundle".to_string())?;
    let resources = contents.join("Resources");
    if !resources.is_dir() {
        return Err(format!(
            "packaged resource directory is missing at {}",
            resources.display()
        ));
    }
    Ok(resources)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn background_availability_supported(app: &tauri::AppHandle) -> bool {
    owns_shared_reachability(&app.config().identifier)
        && !cfg!(debug_assertions)
        && std::env::current_exe()
            .ok()
            .is_some_and(|executable| daemon_resource_dir(&executable).is_ok())
}

#[cfg(all(desktop, not(target_os = "macos")))]
pub(super) fn background_availability_supported(_app: &tauri::AppHandle) -> bool {
    false
}

/// The background-availability daemon serves the SAME address the GUI does.
///
/// This is the point of the dedicated port. LaunchAgent mode is a handoff — the
/// GUI's sidecar exits and `server.mjs` keeps serving so paired phones stay
/// reachable — and a handoff that changes the port is not a handoff at all: the
/// phone's stored host stops resolving and `tailscale serve` is left pointing
/// at a loopback port nothing answers on. Previously the GUI took a random port
/// and this daemon scanned 3000..=3010, so the two essentially never agreed.
///
/// The old scan survives only as a last resort. Here, unlike the GUI path, not
/// starting is worse than moving: the GUI can show the user an error, whereas a
/// background daemon that refuses to bind leaves the phone silently unreachable
/// with nothing on screen to explain it. The fallback logs loudly, and the
/// serve-repair pass re-points Tailscale at whatever port was actually taken.
#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn daemon_port() -> Result<u16, String> {
    let dedicated = crate::sidecar_ports::dedicated_port();
    if TcpListener::bind(("127.0.0.1", dedicated)).is_ok() {
        return Ok(dedicated);
    }
    log::warn!(
        "[cave] dedicated port {dedicated} is occupied; the background daemon is falling back to \
         a scanned port, so paired phones depend on the Tailscale serve repair pass to follow it"
    );
    for port in 3000..=3010 {
        if TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return Ok(port);
        }
    }
    Err("no free loopback port is available".to_string())
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn daemon_shutdown_requested() -> bool {
    DAEMON_SHUTDOWN_REQUESTED.load(Ordering::Acquire)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn install_daemon_shutdown_handler() -> Result<(), String> {
    DAEMON_SHUTDOWN_REQUESTED.store(false, Ordering::Release);
    for signal in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
        unsafe {
            signal_hook_registry::register(signal, || {
                DAEMON_SHUTDOWN_REQUESTED.store(true, Ordering::Release);
            })
        }
        .map_err(|error| format!("could not install daemon shutdown handler: {error}"))?;
    }
    Ok(())
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn wait_for_daemon_activity(duration: Duration) {
    let deadline = Instant::now() + duration;
    while !daemon_shutdown_requested() && Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(Instant::now());
        thread::sleep(remaining.min(Duration::from_millis(100)));
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn stop_daemon_children(
    child: &mut std::process::Child,
    assertion: &mut Option<PowerAssertion>,
    state_path: &Path,
) {
    let _ = child.kill();
    let _ = child.wait();
    if let Some(mut assertion) = assertion.take() {
        let _ = assertion.child.kill();
        let _ = assertion.child.wait();
    }
    let _ = std::fs::remove_file(state_path);
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn daemon_augmented_path(node: &Path) -> String {
    let mut directories = Vec::new();
    if let Some(directory) = node.parent() {
        directories.push(directory.to_path_buf());
    }
    if let Some(coven) = find_coven() {
        if let Some(directory) = coven.path.parent() {
            directories.push(directory.to_path_buf());
        }
    }
    directories.extend(
        std::env::var_os("PATH")
            .map(|path| std::env::split_paths(&path).collect::<Vec<_>>())
            .unwrap_or_else(|| {
                vec![
                    PathBuf::from("/usr/bin"),
                    PathBuf::from("/bin"),
                    PathBuf::from("/usr/sbin"),
                    PathBuf::from("/sbin"),
                ]
            }),
    );
    std::env::join_paths(directories)
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn run_sidecar_daemon() -> Result<i32, String> {
    install_daemon_shutdown_handler()?;
    let app_data_dir = app_data_path_without_handle()?;
    let config_path = app_data_dir.join(REACHABILITY_CONFIG_FILE);
    if !read_reachability_config(&config_path).daemon_mode {
        return Ok(0);
    }
    // Keep one launchd wrapper alive while the GUI owns the server. This gives
    // crash recovery without StartInterval repeatedly launching app processes.
    while gui_is_active(&app_data_dir) {
        if daemon_shutdown_requested() {
            return Ok(0);
        }
        if !read_reachability_config(&config_path).daemon_mode {
            return Ok(0);
        }
        wait_for_daemon_activity(Duration::from_secs(1));
    }
    // A force-quit GUI or a previous daemon wrapper can leave Node alive. Both
    // ownership records are identity-checked and reaped before a restart can
    // select a fallback port.
    stop_recorded_gui_sidecar(&app_data_dir)?;
    stop_recorded_daemon_sidecar(&app_data_dir)?;

    let executable = std::env::current_exe()
        .map_err(|error| format!("could not resolve daemon executable: {error}"))?;
    let resource_dir = daemon_resource_dir(&executable)?;
    let server_dir = resource_dir.join("resources").join("server");
    let server_entry = server_dir.join("server.mjs");
    if !server_entry.is_file() {
        return Err(format!(
            "server.mjs is missing at {}",
            server_entry.display()
        ));
    }
    let node = find_node(&resource_dir)
        .ok_or_else(|| "packaged Node.js runtime is unavailable".to_string())?;
    let piper = bundled_piper_path(&resource_dir);
    if !piper.is_file() {
        return Err(format!(
            "bundled Piper runtime is unavailable at {}",
            piper.display()
        ));
    }
    let kokoro = bundled_kokoro_path(&resource_dir);
    if !kokoro.is_file() {
        return Err(format!(
            "bundled Kokoro runtime is unavailable at {}",
            kokoro.display()
        ));
    }
    let port = daemon_port()?;
    let auth_token = sidecar_auth_token();
    let mobile_access_token =
        load_or_create_mobile_access_token(&app_data_dir.join(MOBILE_ACCESS_TOKEN_FILE));
    let sidecar_output = Arc::new(Mutex::new(SidecarOutputTail::default()));

    let mut command = Command::new(&node);
    command
        // Same chosen old-space ceiling as the GUI's sidecar. This spawn site is
        // the daemon lane for the SAME server entry, so leaving it on V8's
        // host-derived default would mean the ceiling depended on which lane
        // started the server. See src-tauri/src/sidecar_heap.rs.
        .args(crate::sidecar_heap::sidecar_node_args(&server_entry))
        .current_dir(&server_dir)
        .env("PATH", daemon_augmented_path(&node))
        .env("PORT", port.to_string())
        .env("HOSTNAME", "127.0.0.1")
        .env("NODE_ENV", "production")
        .env("COVEN_CAVE_BUNDLE", "1")
        .env("COVEN_PIPER_BIN", &piper)
        .env("COVEN_KOKORO_BIN", &kokoro)
        .env("COVEN_CAVE_AUTH_TOKEN", &auth_token)
        .env("COVEN_CAVE_ACCESS_TOKEN", &mobile_access_token)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Take the same lease as GUI startup immediately before creating the
    // child. A GUI that wins this lease writes its marker first; a daemon that
    // wins records its child before releasing it, so the GUI can stop it
    // during takeover instead of leaving an untracked fallback-port server.
    let ownership = acquire_reachability_ownership_lease(&app_data_dir)?;
    if gui_is_active(&app_data_dir)
        || daemon_shutdown_requested()
        || !read_reachability_config(&config_path).daemon_mode
    {
        return Ok(0);
    }
    let mut child = command
        .spawn()
        .map_err(|error| format!("could not start background sidecar: {error}"))?;
    let stdout = match child.stdout.take() {
        Some(stdout) => stdout,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            return Err("background sidecar stdout pipe was unavailable".to_string());
        }
    };
    let stderr = match child.stderr.take() {
        Some(stderr) => stderr,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            return Err("background sidecar stderr pipe was unavailable".to_string());
        }
    };
    capture_sidecar_output(stdout, Arc::clone(&sidecar_output));
    capture_sidecar_output(stderr, Arc::clone(&sidecar_output));
    let child_pid = child.id();
    let identity = match process_identity(child_pid) {
        Some(identity) => identity,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            return Err("could not establish background sidecar identity".to_string());
        }
    };
    let lease = ProcessLease {
        pid: child_pid,
        identity,
    };
    let state = DaemonSidecarState { lease, port };
    let state_path = app_data_dir.join(DAEMON_STATE_FILE);
    if let Err(error) = write_private_json(&state_path, &state) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    drop(ownership);

    match wait_for_sidecar_ready(
        port,
        &auth_token,
        &sidecar_output,
        Duration::from_secs(30),
        || gui_is_active(&app_data_dir) || daemon_shutdown_requested(),
        || child.try_wait().ok().flatten().is_some(),
    ) {
        PortWaitResult::Ready => {}
        PortWaitResult::Cancelled => {
            let _ = child.kill();
            let _ = child.wait();
            let _ = std::fs::remove_file(&state_path);
            return Ok(0);
        }
        PortWaitResult::Exited => {
            let _ = child.wait();
            let _ = std::fs::remove_file(&state_path);
            return Err(format!(
                "background sidecar exited before becoming ready on port {port}. Bounded sidecar output tail:\n{}",
                sidecar_output_text(&sidecar_output)
            ));
        }
        PortWaitResult::Refused(refusal) => {
            let _ = child.kill();
            let _ = child.wait();
            let _ = std::fs::remove_file(&state_path);
            return Err(format!(
                "background sidecar failed its authenticated readiness handshake on port {port}: {}. Bounded sidecar output tail:\n{}",
                refusal.message,
                sidecar_output_text(&sidecar_output)
            ));
        }
        PortWaitResult::TimedOut => {
            let _ = child.kill();
            let _ = child.wait();
            let _ = std::fs::remove_file(&state_path);
            return Err(format!(
                "background sidecar did not become ready on port {port}. Bounded sidecar output tail:\n{}",
                sidecar_output_text(&sidecar_output)
            ));
        }
    }

    if daemon_shutdown_requested() {
        let _ = child.kill();
        let _ = child.wait();
        let _ = std::fs::remove_file(&state_path);
        return Ok(0);
    }

    repair_tailscale_serve_for_port(port);

    let mut assertion: Option<PowerAssertion> = None;
    let mut last_serve_repair = Instant::now();
    loop {
        if daemon_shutdown_requested()
            || gui_is_active(&app_data_dir)
            || !read_reachability_config(&config_path).daemon_mode
        {
            stop_daemon_children(
                &mut child,
                &mut assertion,
                &app_data_dir.join(DAEMON_STATE_FILE),
            );
            return Ok(0);
        }
        if let Some(status) = child
            .try_wait()
            .map_err(|error| format!("could not inspect background sidecar: {error}"))?
        {
            let _ = std::fs::remove_file(app_data_dir.join(DAEMON_STATE_FILE));
            return Ok(status.code().unwrap_or(1));
        }

        let current = read_reachability_config(&config_path);
        let desired_power = current.prevent_sleep
            && mobile_mode_enabled()
            && paired_phone_seen(&paired_phone_path())
            && power_assertion_is_effective(current.prevent_sleep_on_ac_only, mac_is_on_ac_power());
        if let Some(active) = assertion.as_mut() {
            let exited = active.child.try_wait().ok().flatten().is_some();
            if !desired_power || exited || active.on_ac_only != current.prevent_sleep_on_ac_only {
                let _ = active.child.kill();
                let _ = active.child.wait();
                assertion = None;
            }
        }
        if desired_power && assertion.is_none() {
            if let Ok(power_child) =
                spawn_power_assertion(child_pid, current.prevent_sleep_on_ac_only)
            {
                assertion = Some(PowerAssertion {
                    child: power_child,
                    on_ac_only: current.prevent_sleep_on_ac_only,
                });
            }
        }

        if last_serve_repair.elapsed() >= SERVE_REPAIR_INTERVAL {
            repair_tailscale_serve_for_port(port);
            last_serve_repair = Instant::now();
        }
        wait_for_daemon_activity(POWER_MONITOR_INTERVAL);
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(crate) fn run_sidecar_daemon_if_requested(identifier: &str) -> Option<i32> {
    if !std::env::args().any(|arg| arg == "--cave-sidecar-daemon") {
        return None;
    }
    Some(match run_owned_daemon(identifier, run_sidecar_daemon) {
        Ok(code) => code,
        Err(error) => {
            eprintln!("[cave] background sidecar failed: {error}");
            1
        }
    })
}

#[cfg(all(desktop, not(target_os = "macos")))]
pub(crate) fn run_sidecar_daemon_if_requested(_identifier: &str) -> Option<i32> {
    None
}
