use super::*;

#[cfg(desktop)]
pub(super) fn xml_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[cfg(desktop)]
pub(super) fn launch_agent_plist(executable: &Path, stdout_path: &Path, stderr_path: &Path) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>{executable}</string>
    <string>--cave-sidecar-daemon</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>AbandonProcessGroup</key>
  <false/>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>{stdout}</string>
  <key>StandardErrorPath</key>
  <string>{stderr}</string>
</dict>
</plist>
"#,
        label = LAUNCH_AGENT_LABEL,
        executable = xml_escape(&executable.to_string_lossy()),
        stdout = xml_escape(&stdout_path.to_string_lossy()),
        stderr = xml_escape(&stderr_path.to_string_lossy()),
    )
}

#[cfg(desktop)]
pub(super) fn launch_agent_path_for(home: &Path) -> PathBuf {
    home.join("Library")
        .join("LaunchAgents")
        .join(format!("{LAUNCH_AGENT_LABEL}.plist"))
}

#[cfg(desktop)]
pub(super) fn write_launch_agent_file(path: &Path, plist: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "LaunchAgents path has no parent".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|error| format!("could not create {}: {error}", parent.display()))?;
    let temp = path.with_extension(format!("plist.tmp-{}", std::process::id()));
    std::fs::write(&temp, plist)
        .map_err(|error| format!("could not write {}: {error}", temp.display()))?;
    std::fs::rename(&temp, path)
        .map_err(|error| format!("could not replace {}: {error}", path.display()))
}

#[cfg(desktop)]
pub(super) fn remove_launch_agent_file(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("could not remove {}: {error}", path.display())),
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn launch_agent_path() -> Result<PathBuf, String> {
    let home = std::env::var("HOME").map_err(|_| "HOME is unavailable".to_string())?;
    Ok(launch_agent_path_for(Path::new(&home)))
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn launch_agent_domain() -> Result<String, String> {
    let output = Command::new("/usr/bin/id")
        .arg("-u")
        .output()
        .map_err(|error| format!("could not determine macOS user id: {error}"))?;
    if !output.status.success() {
        return Err("could not determine macOS user id".to_string());
    }
    Ok(format!(
        "gui/{}",
        String::from_utf8_lossy(&output.stdout).trim()
    ))
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn run_launchctl(args: &[&str]) -> Result<(), String> {
    let output = Command::new("/bin/launchctl")
        .args(args)
        .output()
        .map_err(|error| format!("could not run launchctl: {error}"))?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    let detail = [stderr.trim(), stdout.trim()]
        .into_iter()
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>()
        .join("; ");
    if detail.is_empty() {
        Err(format!("launchctl exited with {}", output.status))
    } else {
        Err(detail)
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn bootout_launch_agent() -> Result<(), String> {
    let domain = launch_agent_domain()?;
    let service = format!("{domain}/{LAUNCH_AGENT_LABEL}");
    match run_launchctl(&["bootout", &service]) {
        Ok(()) => Ok(()),
        // A missing service is normal on first install and after a clean
        // handoff. All other launchd failures are ownership failures: do not
        // start another sidecar until the caller can report/retry them.
        Err(error)
            if error.contains("Could not find service")
                || error.contains("No such process")
                || error.contains("No such file")
                || error.contains("not found") =>
        {
            Ok(())
        }
        Err(error) => Err(format!("could not unload background availability: {error}")),
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn bootstrap_launch_agent(domain: &str, plist_path: &str) -> Result<(), String> {
    match run_launchctl(&["bootstrap", domain, plist_path]) {
        Ok(()) => Ok(()),
        Err(first_error) => {
            // launchd can briefly retain a just-booted-out service label. Reset
            // it once and retry after a bounded handoff instead of making the
            // user toggle Background availability repeatedly.
            bootout_launch_agent().map_err(|cleanup_error| {
                format!("{first_error}; launchd retry cleanup failed: {cleanup_error}")
            })?;
            thread::sleep(Duration::from_millis(200));
            run_launchctl(&["bootstrap", domain, plist_path]).map_err(|retry_error| {
                if retry_error == first_error {
                    retry_error
                } else {
                    format!("{first_error}; retry failed: {retry_error}")
                }
            })
        }
    }
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn expected_launch_agent_plist() -> Result<String, String> {
    let executable = std::env::current_exe()
        .map_err(|error| format!("could not resolve CovenCave executable: {error}"))?;
    let log_dir = std::env::var("HOME")
        .map(PathBuf::from)
        .map_err(|_| "HOME is unavailable".to_string())?
        .join("Library")
        .join("Logs")
        .join("CovenCave");
    Ok(launch_agent_plist(
        &executable,
        &log_dir.join("sidecar-daemon.out.log"),
        &log_dir.join("sidecar-daemon.err.log"),
    ))
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn launch_agent_loaded() -> bool {
    let Ok(domain) = launch_agent_domain() else {
        return false;
    };
    let service = format!("{domain}/{LAUNCH_AGENT_LABEL}");
    run_launchctl(&["print", &service]).is_ok()
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn launch_agent_configuration_is_current() -> bool {
    let Ok(path) = launch_agent_path() else {
        return false;
    };
    let Ok(expected) = expected_launch_agent_plist() else {
        return false;
    };
    std::fs::read_to_string(path).is_ok_and(|actual| actual == expected)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn install_launch_agent(app: &tauri::AppHandle, app_data_dir: &Path) -> Result<(), String> {
    let resource_dir = app
        .path()
        .resource_dir()
        .map_err(|error| format!("could not resolve app resources: {error}"))?;
    if !resource_dir
        .join("resources")
        .join("server")
        .join("server.mjs")
        .is_file()
    {
        return Err(
            "Background availability requires a packaged CovenCave build with server.mjs."
                .to_string(),
        );
    }
    let executable = std::env::current_exe()
        .map_err(|error| format!("could not resolve CovenCave executable: {error}"))?;
    // Development binaries can have staged resources but cannot execute as a
    // LaunchAgent. Validate the exact bundle layout before creating a plist.
    daemon_resource_dir(&executable)?;
    let log_dir = std::env::var("HOME")
        .map(PathBuf::from)
        .map_err(|_| "HOME is unavailable".to_string())?
        .join("Library")
        .join("Logs")
        .join("CovenCave");
    std::fs::create_dir_all(&log_dir)
        .map_err(|error| format!("could not create {}: {error}", log_dir.display()))?;
    let plist_path = launch_agent_path()?;
    let plist = expected_launch_agent_plist()?;
    stop_recorded_daemon_sidecar(app_data_dir)?;
    bootout_launch_agent()?;
    write_launch_agent_file(&plist_path, &plist)?;
    let domain = launch_agent_domain()?;
    let plist_arg = plist_path.to_string_lossy().into_owned();
    if let Err(error) = bootstrap_launch_agent(&domain, &plist_arg) {
        let _ = remove_launch_agent_file(&plist_path);
        return Err(format!(
            "launchd could not load the CovenCave LaunchAgent: {error}"
        ));
    }
    if !launch_agent_configuration_is_current() || !launch_agent_loaded() {
        let _ = bootout_launch_agent();
        let _ = remove_launch_agent_file(&plist_path);
        return Err(
            "background availability did not load the current CovenCave LaunchAgent"
                .to_string(),
        );
    }
    Ok(())
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn uninstall_launch_agent(app_data_dir: &Path) -> Result<(), String> {
    stop_recorded_daemon_sidecar(app_data_dir)?;
    bootout_launch_agent()?;
    remove_launch_agent_file(&launch_agent_path()?)
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn suspend_background_launch_agent(app_data_dir: &Path) -> Result<(), String> {
    stop_recorded_daemon_sidecar(app_data_dir)?;
    if launch_agent_present() {
        bootout_launch_agent()?;
    }
    Ok(())
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn reconcile_app_launch_agent(
    app: &tauri::AppHandle,
    app_data_dir: &Path,
    config: &DesktopReachabilityConfig,
) -> Result<(), String> {
    reconcile_launch_agent(
        &app.config().identifier,
        config.daemon_mode,
        background_availability_supported(app),
        launch_agent_present(),
        |action| match action {
            LaunchAgentAction::Install => install_launch_agent(app, app_data_dir),
            LaunchAgentAction::Suspend => suspend_background_launch_agent(app_data_dir),
            LaunchAgentAction::Uninstall => uninstall_launch_agent(app_data_dir),
        },
    )
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn launch_agent_installed() -> bool {
    launch_agent_configuration_is_current() && launch_agent_loaded()
}

#[cfg(all(desktop, target_os = "macos"))]
pub(super) fn launch_agent_present() -> bool {
    launch_agent_path().is_ok_and(|path| path.is_file()) || launch_agent_loaded()
}

#[cfg(all(desktop, not(target_os = "macos")))]
pub(super) fn launch_agent_installed() -> bool {
    false
}

#[cfg(all(desktop, not(target_os = "macos")))]
pub(super) fn launch_agent_present() -> bool {
    false
}
