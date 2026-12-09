# Windows update preparation and first launch

The desktop updater separates preparation from installation:

1. `Update.download()` downloads the signed updater artifact while the current app remains usable.
2. The updater verifies the artifact signature before the promise resolves. The UI reports this as a separate verification phase and does not show the update as ready beforehand.
3. The user explicitly selects **Restart & install**. On Windows, the updater starts `msiexec`, exits CovenCave, and the MSI relaunches the new version.
4. The new version immediately paints the bundled `startup.html` page. Runtime verification/extraction and sidecar startup run on a worker thread. The page reports preparation, service startup, readiness, diagnostics, cancellation where safe, and retry.

Prepared sidecar caches are reused by the existing archive marker checks. A failed or cancelled startup leaves a complete prepared cache intact, and stale-cache cleanup still retains the previous complete runtime for rollback.

## Updater constraints

Tauri updater 2.14.1 keeps the downloaded MSI in a native in-memory resource. It does not expose its bytes or a network abort handle to application JavaScript. The MSI is also opaque until installation. Therefore:

- cancellation during download is cooperative: the current app stays usable, the request is allowed to settle, and the native bytes are released without installing;
- CovenCave cannot safely pre-extract the next sidecar from the MSI before restart;
- true cross-version sidecar prewarming would require publishing a separately signed runtime asset and is intentionally outside this independently mergeable change.

The first-launch page permits cancellation only after the non-interruptible archive operation completes. Cancelling during sidecar readiness stops and reaps the process tree. Retry reuses any complete prepared cache.

## Verification

The release-runtime test asserts that Windows creates the local startup window before dispatching background preparation. Rust unit tests cover progress serialization, duplicate-worker prevention, cancellation reset, loopback-only quick chat navigation, and cancellable readiness polling. The update test uses a mocked native updater to verify that preparation never installs, signature verification remains distinct from download progress, and cancellation releases the prepared resource exactly once.

## Release information and browser recovery

The release manifest includes GitHub's release body as optional `notes`. The
native updater exposes this as `Update.body`; the fallback release API carries
it as optional `notes`. `updater-manifest` waits for `checksums` and
`partial-release-notes`, which replace the placeholder body that
`release-object` creates, and the generator never publishes that placeholder.
v0.5.18, v0.5.21 and v0.5.22 shipped it as their notes because the manifest
was read first (#5981). Existing releases without notes remain usable. Empty or
non-string fallback notes are omitted without changing update availability.

Available updates expose **Release notes** in the shell banner and Settings →
About. Notes are escaped plain text in a keyboard-accessible, scrollable
disclosure; Markdown and HTML are not executed. They belong to the reported
version and are replaced by a successful new check.

Updater release-page and installer actions open the operating system's default
browser through `open_update_release_url`, which accepts only this repository's
GitHub release pages and release assets. A failed native handoff or blocked browser popup shows a warning with
**Retry** and a selectable address under **Details**; it does not silently open
Cave's embedded Browser. After a signed-updater failure, recovery still uses the
canonical GitHub release page, never a metadata-derived direct installer link.
Download verification and explicit **Restart & install** consent are unchanged.

That slice did not implement supervisor cooldown recovery, generation deletion,
MSI installation mode changes or declined-UAC recovery; see the sections below
and #5981 for those. The automated browser
and IPC fixtures do not qualify the real Windows installer or default browser.
Rollback is a revert of this slice; no stored-data migration is required.

## Packaged origin and IPC grants

A packaged build loads its main UI from the sidecar's loopback origin (for
example `http://127.0.0.1:3020`), not from bundled local content. The `default`
capability is local-only, so it reaches only `startup.html`. Every command the
main UI invokes needs an exact `loopback-*` capability for the `main` webview.
Dev builds hide a missing grant, because `devUrl` counts as local. Unit tests
hide it too, because they mock `invoke`.

Packaged Windows acceptance for #5981 found the recovery path rejected with
`not allowed by ACL` on every release from v0.5.16 to v0.5.22:

- Startup status and Retry, so Retry never restarted services.
- Install-recovery arming, so **Restart & install** always failed with
  "couldn't prepare install recovery".
- `shell_open`, so update links never opened a browser.

`loopback-windows-recovery` now grants the Windows startup and install-recovery
commands to the `main` webview. `loopback-update-links` grants only
`open_update_release_url`; `shell_open` stays off loopback (#197). The update UI
no longer reduces Tauri's string rejections to "unknown error".
`desktop-permissions.test.mjs` fails whenever the loopback-served UI invokes a
command that no loopback `main` capability grants. Its one known exception is
`shell_open`, which #197 keeps off loopback; #6502 granted the others and is
closed.

Clients from v0.5.16 to v0.5.22 cannot install any update in-app, because their
own arming call is denied. Each such Windows install needs one manual MSI
install of a release with this fix. Later updates can then use the in-app path.

## Declined or failed install recovery

The MSI stays per-machine (decision B1 on #5981). Tauri updater 2.14.1 starts
`msiexec` with `ShellExecuteW` and exits once it launches. The Tauri MSI
relaunches Cave only after a successful `InstallFinalize`, so a declined UAC
prompt or a failed install used to leave Cave closed.

Before **Restart & install** on Windows, the webview calls
`arm_update_install_recovery`, which copies the executable to
`%LOCALAPPDATA%\ai.opencoven.cave\update-install-watch\cave-recovery-<pid>.exe`.
The copy runs outside the install directory, so it never holds a file the MSI
replaces. Its file name must not contain words such as "install", "setup" or
"update". With UAC on, Windows installer detection refuses to start an
executable named like that unless its manifest declares a
`requestedExecutionLevel`, and Tauri's default manifest declares none. If
arming fails, the install does not start and the banner shows the usual update
failure with the release page. If `install()` returns an error, the webview
disarms recovery. Since updater 2.14, a failed `ShellExecuteW` returns that error
after the pre-exit teardown has already stopped the sidecar, so the disarm command
ends this process instead of leaving it running: the watcher then relaunches
Cave with a *not started* outcome, or Cave restarts itself if no watcher started.

The updater's pre-exit `cleanup_before_exit` drops the resource table, and the
dropped guard starts the copied watcher. That is the same drop that stops the
sidecar. The watcher identifies the app by PID and creation time, waits for it
to exit, then finds the `msiexec.exe` the app started and waits for its exit
code:

- `0`, `1641` and `3010` mean success, and the MSI relaunches the new version;
- `1602` and `1223` are recorded as *cancelled* (declined or cancelled prompt);
- any other code is recorded as *failed*, and a missing installer as *not started*.

For any outcome other than success, the watcher writes
`update-install-outcome.json` and relaunches the installed app. The update
banner then shows a warning that names the outcome, the installer code and the
`msi-upgrade-from-*.log` path, with **Retry update**. The record stays until
the user dismisses or retries, and arming a new install clears it. It travels
in a file rather than argv, because the MSI passes the current arguments to a
later successful relaunch.

Rust tests cover exit classification, the watcher's argument contract and the
outcome record. Component tests cover arm-before-install ordering, refusal when
arming fails, disarm on install error, and the outcome banner's Retry and
dismissal. A Rust test keeps the copy's file name free of installer keywords.

Packaged Windows 11 acceptance on #5981 (v0.5.21 to v0.5.22) found the
original `install-watch-<pid>.exe` name refused: the copy exited with
`STATUS_ELEVATION_REQUIRED` within milliseconds, so a declined prompt left Cave
closed. The same bytes started under a neutral name. Started that way with
Cave's own arguments, the watcher found the client `msiexec.exe`, read `1602`
after the decline, recorded *cancelled* and relaunched Cave. The UI banner also
needs the packaged origin's grant for `update_install_outcome` (#6503). The
end-to-end UI row, a declined prompt that relaunches a working app showing this
banner, still needs a release that carries both fixes plus a newer release to
update to.
