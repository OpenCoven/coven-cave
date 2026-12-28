use super::*;


#[cfg(desktop)]
pub(super) fn serve_arguments(port: u16) -> [String; 3] {
    [
        "serve".to_string(),
        "--bg".to_string(),
        format!("http://127.0.0.1:{port}"),
    ]
}

#[cfg(desktop)]
pub(super) fn http_serve_arguments(port: u16, http_port: u16) -> [String; 4] {
    [
        "serve".to_string(),
        "--bg".to_string(),
        format!("--http={http_port}"),
        format!("http://127.0.0.1:{port}"),
    ]
}

#[cfg(desktop)]
pub(super) fn serve_mode_from_status(status: &serde_json::Value) -> Option<TailscaleServeMode> {
    let web = status.get("Web")?.as_object()?;
    if web.is_empty() {
        return None;
    }
    let http_port = status
        .get("TCP")
        .and_then(serde_json::Value::as_object)
        .and_then(|tcp| {
            tcp.iter().find_map(|(port, config)| {
                (config.get("HTTP").and_then(serde_json::Value::as_bool) == Some(true))
                    .then(|| port.parse::<u16>().ok())
                    .flatten()
            })
        })
        .or_else(|| {
            web.keys().find_map(|host| {
                host.rsplit_once(':')
                    .and_then(|(_, port)| port.parse::<u16>().ok())
                    .filter(|port| *port != 443)
            })
        });
    Some(match http_port {
        Some(port) => TailscaleServeMode::Http(port),
        None => TailscaleServeMode::Https,
    })
}

#[cfg(desktop)]
pub(super) fn parse_loopback_proxy_backend(proxy: &str) -> Option<LoopbackBackend> {
    let target = proxy.trim();
    let rest = target.strip_prefix("http://")?;
    let authority = rest.split('/').next()?;
    if authority.contains(['@', '?', '#']) {
        return None;
    }
    let (host, port) = if let Some(rest) = authority.strip_prefix("[::1]:") {
        (LoopbackHost::Ipv6, rest)
    } else {
        let (host, port) = authority.rsplit_once(':')?;
        let host = if host == "127.0.0.1" {
            LoopbackHost::Ipv4
        } else if host.eq_ignore_ascii_case("localhost") {
            LoopbackHost::Localhost
        } else {
            return None;
        };
        (host, port)
    };
    Some(LoopbackBackend {
        host,
        port: port.parse().ok()?,
    })
}

#[cfg(desktop)]
pub(super) fn serve_status_web_port(host: &str) -> Option<u16> {
    let (_, port) = host.trim().rsplit_once(':')?;
    let port = port.parse::<u16>().ok()?;
    (port > 0).then_some(port)
}

#[cfg(desktop)]
pub(super) fn is_expected_web_tcp_listener(config: &serde_json::Value) -> bool {
    let Some(config) = config.as_object() else {
        return false;
    };
    if config.keys().any(|key| key != "HTTP" && key != "HTTPS") {
        return false;
    }
    if config.get("HTTP").is_some_and(|value| !value.is_boolean())
        || config.get("HTTPS").is_some_and(|value| !value.is_boolean())
    {
        return false;
    }
    let http = config.get("HTTP").and_then(serde_json::Value::as_bool) == Some(true);
    let https = config.get("HTTPS").and_then(serde_json::Value::as_bool) == Some(true);
    http != https
}

#[cfg(desktop)]
pub(super) fn serve_proxy_targets(status: &serde_json::Value) -> Vec<ServeProxyTarget> {
    let Some(status) = status.as_object() else {
        return vec![ServeProxyTarget::Protected];
    };
    let mut targets = Vec::new();
    let mut web_ports = std::collections::BTreeSet::new();
    if let Some(web) = status.get("Web") {
        let Some(web) = web.as_object() else {
            return vec![ServeProxyTarget::Protected];
        };
        for (host, config) in web {
            let port = serve_status_web_port(host);
            if port.is_none() {
                targets.push(ServeProxyTarget::Protected);
            }
            let Some(config) = config.as_object() else {
                targets.push(ServeProxyTarget::Protected);
                continue;
            };
            let Some(handlers) = config
                .get("Handlers")
                .and_then(serde_json::Value::as_object)
                .filter(|handlers| !handlers.is_empty())
            else {
                targets.push(ServeProxyTarget::Protected);
                continue;
            };
            if let Some(port) = port {
                web_ports.insert(port);
            }
            for handler in handlers.values() {
                let target = handler
                    .as_object()
                    .filter(|handler| handler.len() == 1 && handler.contains_key("Proxy"))
                    .and_then(|handler| handler.get("Proxy"))
                    .and_then(serde_json::Value::as_str)
                    .and_then(parse_loopback_proxy_backend)
                    .map(ServeProxyTarget::Loopback)
                    .unwrap_or(ServeProxyTarget::Protected);
                targets.push(target);
            }
        }
    }

    let mut matched_web_ports = std::collections::BTreeSet::new();
    if let Some(tcp) = status.get("TCP") {
        if let Some(tcp) = tcp.as_object() {
            for (port, config) in tcp {
                let parsed_port = port
                    .parse::<u16>()
                    .ok()
                    .filter(|parsed| *parsed > 0 && parsed.to_string() == *port);
                if parsed_port.is_some_and(|port| {
                    web_ports.contains(&port) && is_expected_web_tcp_listener(config)
                }) {
                    matched_web_ports.insert(parsed_port.expect("checked above"));
                } else {
                    targets.push(ServeProxyTarget::Protected);
                }
            }
        } else {
            targets.push(ServeProxyTarget::Protected);
        }
    }
    for port in web_ports {
        if !matched_web_ports.contains(&port) {
            targets.push(ServeProxyTarget::Protected);
        }
    }
    for field in ["Services", "AllowFunnel", "Foreground"] {
        if let Some(value) = status.get(field) {
            if value
                .as_object()
                .is_none_or(|settings| !settings.is_empty())
            {
                targets.push(ServeProxyTarget::Protected);
            }
        }
    }
    targets
}

#[cfg(desktop)]
pub(super) fn serve_route_owned_by_backend(status: &serde_json::Value, backend: LoopbackBackend) -> bool {
    let targets = serve_proxy_targets(status);
    !targets.is_empty()
        && targets
            .iter()
            .all(|target| *target == ServeProxyTarget::Loopback(backend))
}

#[cfg(desktop)]
pub(super) fn decide_serve_repair(
    status: &serde_json::Value,
    requested: LoopbackBackend,
    packaged: bool,
    mut responds: impl FnMut(LoopbackBackend) -> bool,
) -> ServeRepairDecision {
    let Some(mode) = serve_mode_from_status(status) else {
        return ServeRepairDecision::Preserve;
    };
    let targets = serve_proxy_targets(status);
    if targets.is_empty() || targets.contains(&ServeProxyTarget::Protected) {
        return ServeRepairDecision::Preserve;
    }
    if targets
        .iter()
        .all(|target| *target == ServeProxyTarget::Loopback(requested))
    {
        return ServeRepairDecision::Noop;
    }
    if requested.host == LoopbackHost::Localhost
        || targets.iter().any(|target| {
            matches!(
                target,
                ServeProxyTarget::Loopback(LoopbackBackend {
                    host: LoopbackHost::Localhost,
                    ..
                })
            )
        })
    {
        return ServeRepairDecision::Preserve;
    }
    if packaged && requested.port == super::sidecar_ports::CAVE_PRODUCTION_PORT {
        return ServeRepairDecision::Repair(mode);
    }
    if targets.iter().any(|target| match target {
        ServeProxyTarget::Loopback(backend) if *backend != requested => responds(*backend),
        _ => false,
    }) {
        ServeRepairDecision::Preserve
    } else {
        ServeRepairDecision::Repair(mode)
    }
}

#[cfg(desktop)]
pub(super) fn serve_inventory_unchanged_before_mutation(
    inspected: &serde_json::Value,
    current: &serde_json::Value,
) -> bool {
    inspected == current
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn loopback_backend_responds(backend: LoopbackBackend) -> bool {
    let address = match backend.host {
        LoopbackHost::Ipv4 => std::net::SocketAddr::from(([127, 0, 0, 1], backend.port)),
        LoopbackHost::Ipv6 => std::net::SocketAddr::new(
            std::net::IpAddr::V6(std::net::Ipv6Addr::LOCALHOST),
            backend.port,
        ),
        LoopbackHost::Localhost => return true,
    };
    let Ok(mut stream) = std::net::TcpStream::connect_timeout(&address, Duration::from_millis(500))
    else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(1500)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    if stream
        .write_all(b"GET /api/familiars HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n")
        .is_err()
    {
        return false;
    }
    let mut first_byte = [0_u8; 1];
    stream.read(&mut first_byte).is_ok_and(|read| read > 0)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn tailscale_binary() -> PathBuf {
    if let Some(explicit) = std::env::var_os("TAILSCALE_BIN") {
        let path = PathBuf::from(explicit);
        if path.is_file() {
            return path;
        }
    }
    [
        "/Applications/Tailscale.app/Contents/MacOS/tailscale",
        "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
        "/opt/homebrew/bin/tailscale",
        "/usr/local/bin/tailscale",
        "/usr/bin/tailscale",
        "/bin/tailscale",
    ]
    .into_iter()
    .map(PathBuf::from)
    .find(|path| path.is_file())
    .unwrap_or_else(|| PathBuf::from("tailscale"))
}

#[cfg(desktop)]
pub(super) fn tailscale_serve_lease_path_for(home: &Path) -> PathBuf {
    home.join(".coven")
        .join("cave")
        .join(TAILSCALE_SERVE_LEASE_FILE)
}

#[cfg(desktop)]
pub(super) fn serve_mutation_lease_record_is_valid(record: &ServeMutationLeaseRecord) -> bool {
    record.version == TAILSCALE_SERVE_LEASE_VERSION
        && !record.token.is_empty()
        && record.token.len() <= 128
        && record
            .token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        && record.pid > 0
        && record.pid <= i32::MAX as u32
}

#[cfg(desktop)]
pub(super) fn serve_mutation_lease_is_stale(
    record: &ServeMutationLeaseRecord,
    is_process_alive: impl FnOnce(u32) -> bool,
) -> bool {
    serve_mutation_lease_record_is_valid(record) && !is_process_alive(record.pid)
}

#[cfg(desktop)]
pub(super) fn serve_mutation_lease_matches(
    expected: &ServeMutationLeaseRecord,
    current: &ServeMutationLeaseRecord,
) -> bool {
    serve_mutation_lease_record_is_valid(current)
        && current.pid == expected.pid
        && current.token == expected.token
}

#[cfg(desktop)]
pub(super) fn stale_lease_matches_under_fence(
    expected: &ServeMutationLeaseRecord,
    current: &ServeMutationLeaseRecord,
    is_process_alive: impl FnOnce(u32) -> bool,
) -> bool {
    serve_mutation_lease_matches(expected, current) && !is_process_alive(current.pid)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn serve_mutation_lease_candidate_path(
    lease_path: &Path,
    record: &ServeMutationLeaseRecord,
) -> PathBuf {
    PathBuf::from(format!(
        "{}.{}.{}.owner",
        lease_path.display(),
        record.pid,
        record.token
    ))
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn process_is_alive(pid: u32) -> bool {
    if unsafe { libc::kill(pid as libc::pid_t, 0) } == 0 {
        return true;
    }
    std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn recover_stale_tailscale_serve_lease(lease_path: &Path) -> bool {
    let Ok(first_raw) = std::fs::read_to_string(lease_path) else {
        return false;
    };
    let Ok(first_metadata) = std::fs::metadata(lease_path) else {
        return false;
    };
    let Ok(first_record) = serde_json::from_str::<ServeMutationLeaseRecord>(&first_raw) else {
        return false;
    };
    if !serve_mutation_lease_is_stale(&first_record, process_is_alive) {
        return false;
    }

    // Node binds the same loopback port before stale reclamation. The kernel
    // releases this fence on crash, so only one reclaimer can reread and
    // remove the canonical path while a delayed contender waits.
    let Ok(_reclamation_fence) =
        std::net::TcpListener::bind(("127.0.0.1", TAILSCALE_SERVE_RECLAMATION_PORT))
    else {
        return false;
    };
    let Ok(second_raw) = std::fs::read_to_string(lease_path) else {
        return false;
    };
    let Ok(second_metadata) = std::fs::metadata(lease_path) else {
        return false;
    };
    let Ok(second_record) = serde_json::from_str::<ServeMutationLeaseRecord>(&second_raw) else {
        return false;
    };
    if !stale_lease_matches_under_fence(&first_record, &second_record, process_is_alive)
        || first_metadata.dev() != second_metadata.dev()
        || first_metadata.ino() != second_metadata.ino()
    {
        return false;
    }

    if std::fs::remove_file(lease_path).is_err() {
        return false;
    }
    let _ = std::fs::remove_file(serve_mutation_lease_candidate_path(
        lease_path,
        &first_record,
    ));
    true
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn acquire_tailscale_serve_lease() -> Result<Option<ServeMutationLease>, String> {
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| "HOME is unavailable".to_string())?;
    let path = tailscale_serve_lease_path_for(&home);
    let parent = path
        .parent()
        .ok_or_else(|| "Serve lease path has no parent".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|error| format!("could not create Serve lease directory: {error}"))?;

    let record = ServeMutationLeaseRecord {
        version: TAILSCALE_SERVE_LEASE_VERSION,
        pid: std::process::id(),
        token: format!("{:032x}", rand::random::<u128>()),
    };
    let candidate_path = serve_mutation_lease_candidate_path(&path, &record);
    // Node uses this same hard-link protocol: write the complete unique owner
    // record first, then atomically link it to the shared machine lock path.
    let mut candidate = std::fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&candidate_path)
        .map_err(|error| format!("could not create Serve lease candidate: {error}"))?;
    if let Err(error) = serde_json::to_writer(&mut candidate, &record) {
        let _ = std::fs::remove_file(&candidate_path);
        return Err(format!("could not write Serve lease candidate: {error}"));
    }
    if let Err(error) = candidate
        .write_all(b"\n")
        .and_then(|_| candidate.sync_all())
    {
        let _ = std::fs::remove_file(&candidate_path);
        return Err(format!("could not sync Serve lease candidate: {error}"));
    }

    let deadline = Instant::now() + TAILSCALE_SERVE_LEASE_TIMEOUT;
    loop {
        match std::fs::hard_link(&candidate_path, &path) {
            Ok(()) => {
                return Ok(Some(ServeMutationLease {
                    path,
                    candidate_path,
                    record,
                }));
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => {
                let _ = std::fs::remove_file(&candidate_path);
                return Err(format!("could not link Serve lease: {error}"));
            }
        }

        if recover_stale_tailscale_serve_lease(&path) {
            continue;
        }
        if Instant::now() >= deadline {
            let _ = std::fs::remove_file(&candidate_path);
            return Ok(None);
        }
        thread::sleep(
            TAILSCALE_SERVE_LEASE_POLL.min(deadline.saturating_duration_since(Instant::now())),
        );
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(crate) fn repair_tailscale_serve_for_port(port: u16) {
    // The desktop must never adopt an arbitrary user-managed Serve route just
    // because mobile mode has its schema default. A paired-device heartbeat is
    // the persisted proof that this Cave has actually exposed a phone route.
    if !mobile_mode_enabled() || !paired_phone_seen(&paired_phone_path()) {
        return;
    }
    let state = SERVE_REPAIR_STATE.get_or_init(|| Mutex::new(ServeRepairState::default()));
    let should_spawn = {
        let mut state = match state.lock() {
            Ok(state) => state,
            Err(poisoned) => poisoned.into_inner(),
        };
        state.pending_port = Some(port);
        if state.running {
            false
        } else {
            state.running = true;
            true
        }
    };
    if should_spawn {
        thread::spawn(run_queued_tailscale_serve_repairs);
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn run_queued_tailscale_serve_repairs() {
    let state = SERVE_REPAIR_STATE.get_or_init(|| Mutex::new(ServeRepairState::default()));
    loop {
        let port = {
            let mut state = match state.lock() {
                Ok(state) => state,
                Err(poisoned) => poisoned.into_inner(),
            };
            match state.pending_port.take() {
                Some(port) => port,
                None => {
                    state.running = false;
                    return;
                }
            }
        };
        run_tailscale_serve_repair(port);
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn run_tailscale_serve_repair(port: u16) {
    let requested_backend = LoopbackBackend::ipv4(port);
    let _lease = match acquire_tailscale_serve_lease() {
        Ok(Some(lease)) => lease,
        Ok(None) => {
            log::warn!(
                "[cave] Tailscale Serve ownership is busy; preserving the current route for port {port}"
            );
            return;
        }
        Err(error) => {
            log::warn!(
                "[cave] could not acquire Tailscale Serve ownership lease for port {port}: {error}"
            );
            return;
        }
    };
    let status_args = [
        "serve".to_string(),
        "status".to_string(),
        "--json".to_string(),
    ];
    let inspected_status = match run_tailscale_command(&status_args) {
        Ok(output) if output.status.success() => serde_json::from_slice(&output.stdout).ok(),
        Ok(output) => {
            log::warn!(
                "[cave] could not inspect Tailscale Serve before repairing port {port}: exited with {}",
                output.status
            );
            None
        }
        Err(error) => {
            log::warn!(
                "[cave] could not inspect Tailscale Serve before repairing port {port}: {error}"
            );
            None
        }
    };
    let Some(inspected_status) = inspected_status else {
        // There is no paired Serve route to repair. Avoid creating an HTTPS
        // listener that could overwrite an unavailable or managed fallback.
        return;
    };
    let decision = decide_serve_repair(
        &inspected_status,
        requested_backend,
        !cfg!(debug_assertions),
        loopback_backend_responds,
    );
    let mode = match decision {
        ServeRepairDecision::Noop => return,
        ServeRepairDecision::Preserve => {
            log::info!(
                "[cave] preserving Tailscale Serve owned by another backend instead of repairing port {port}"
            );
            return;
        }
        ServeRepairDecision::Repair(mode) => mode,
    };
    let args = match mode {
        TailscaleServeMode::Https => serve_arguments(port).to_vec(),
        TailscaleServeMode::Http(http_port) => http_serve_arguments(port, http_port).to_vec(),
    };
    let current_status = run_tailscale_command(&status_args)
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| serde_json::from_slice(&output.stdout).ok());
    let Some(current_status) = current_status else {
        log::warn!(
            "[cave] could not re-read Tailscale Serve immediately before repairing port {port}"
        );
        return;
    };
    if !serve_inventory_unchanged_before_mutation(&inspected_status, &current_status) {
        log::warn!(
            "[cave] Tailscale Serve changed after ownership probing; preserving the newer route instead of repairing port {port}"
        );
        return;
    }
    match run_tailscale_command(&args) {
        Ok(output) => {
            let mutation_succeeded = output.status.success();
            let verified = run_tailscale_command(&status_args)
                .ok()
                .filter(|output| output.status.success())
                .and_then(|output| serde_json::from_slice(&output.stdout).ok())
                .is_some_and(|status| serve_route_owned_by_backend(&status, requested_backend));
            if verified && mutation_succeeded {
                log::info!("[cave] Tailscale Serve points at 127.0.0.1:{port}");
            } else if verified {
                log::warn!(
                    "[cave] Tailscale Serve reported {}, but the verified route points at 127.0.0.1:{port}",
                    output.status
                );
            } else {
                log::warn!(
                    "[cave] Tailscale Serve repair for port {port} lost ownership verification after {}",
                    output.status
                );
            }
        }
        Err(error) => {
            log::warn!("[cave] could not repair Tailscale Serve for port {port}: {error}");
        }
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) struct TailscaleCommandOutput {
    status: std::process::ExitStatus,
    stdout: Vec<u8>,
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn set_nonblocking(file: &impl AsRawFd) -> Result<(), String> {
    let fd = file.as_raw_fd();
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags == -1 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    if unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } == -1 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn drain_tailscale_stdout(
    stdout: &mut impl Read,
    output: &mut Vec<u8>,
) -> Result<bool, String> {
    let mut buffer = [0_u8; 8192];
    loop {
        if output.len() >= SERVE_REPAIR_OUTPUT_BYTES {
            return Err(format!(
                "Tailscale output exceeded {} bytes",
                SERVE_REPAIR_OUTPUT_BYTES
            ));
        }
        let want = buffer.len().min(SERVE_REPAIR_OUTPUT_BYTES - output.len());
        match stdout.read(&mut buffer[..want]) {
            Ok(0) => return Ok(true),
            Ok(read) => output.extend_from_slice(&buffer[..read]),
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => return Ok(false),
            Err(error) => return Err(error.to_string()),
        }
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn terminate_tailscale_child(child: &mut std::process::Child) {
    let _ = child.kill();
    let deadline = Instant::now() + SERVE_REPAIR_KILL_GRACE;
    while Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(_)) | Err(_) => return,
            Ok(None) => thread::sleep(Duration::from_millis(20)),
        }
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn run_tailscale_command(args: &[String]) -> Result<TailscaleCommandOutput, String> {
    let command_name = args.join(" ");
    let mut child = Command::new(tailscale_binary())
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("could not launch Tailscale {command_name}: {error}"))?;
    let mut stdout = child.stdout.take();
    if let Some(stdout_ref) = stdout.as_ref() {
        if let Err(error) = set_nonblocking(stdout_ref) {
            terminate_tailscale_child(&mut child);
            return Err(format!(
                "could not make Tailscale {command_name} output nonblocking: {error}"
            ));
        }
    }
    let mut output = Vec::with_capacity(SERVE_REPAIR_OUTPUT_BYTES.min(8192));
    let deadline = Instant::now() + SERVE_REPAIR_TIMEOUT;
    loop {
        let drain_result = stdout
            .as_mut()
            .map(|stdout| drain_tailscale_stdout(stdout, &mut output));
        match drain_result {
            Some(Ok(true)) => stdout = None,
            Some(Ok(false)) | None => {}
            Some(Err(error)) => {
                terminate_tailscale_child(&mut child);
                return Err(format!(
                    "could not read Tailscale {command_name} output: {error}"
                ));
            }
        }

        match child.try_wait() {
            Ok(Some(status)) => {
                // A direct child normally closes stdout with its exit. Give a
                // short, bounded drain window for the final bytes, but never
                // join a reader that a descendant inherited and kept open.
                let drain_deadline = Instant::now() + SERVE_REPAIR_OUTPUT_DRAIN;
                while stdout.is_some() && Instant::now() < drain_deadline {
                    let drain_result = stdout
                        .as_mut()
                        .map(|stdout| drain_tailscale_stdout(stdout, &mut output));
                    match drain_result {
                        Some(Ok(true)) => stdout = None,
                        Some(Ok(false)) => thread::sleep(Duration::from_millis(10)),
                        None => break,
                        Some(Err(error)) => {
                            drop(stdout);
                            return Err(format!(
                                "could not read Tailscale {command_name} output: {error}"
                            ));
                        }
                    }
                }
                drop(stdout);
                return Ok(TailscaleCommandOutput {
                    status,
                    stdout: output,
                });
            }
            Ok(None) if Instant::now() >= deadline => {
                terminate_tailscale_child(&mut child);
                return Err(format!(
                    "Tailscale {command_name} timed out after {}s",
                    SERVE_REPAIR_TIMEOUT.as_secs()
                ));
            }
            Ok(None) => thread::sleep(Duration::from_millis(20)),
            Err(error) => {
                terminate_tailscale_child(&mut child);
                return Err(format!(
                    "could not wait for Tailscale {command_name}: {error}"
                ));
            }
        }
    }
}

#[cfg(all(desktop, not(target_os = "macos")))]
pub(crate) fn repair_tailscale_serve_for_port(_port: u16) {}
