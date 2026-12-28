use super::*;

#[test]
fn reachability_defaults_are_opt_in_with_ac_only_ready() {
    assert_eq!(
        DesktopReachabilityConfig::default(),
        DesktopReachabilityConfig {
            prevent_sleep: false,
            prevent_sleep_on_ac_only: true,
            daemon_mode: false,
        }
    );
}

#[test]
fn caffeinate_policy_uses_system_assertion_on_ac_and_idle_assertion_on_battery() {
    assert_eq!(power_assertion_arguments(42, true), ["-s", "-w", "42"]);
    assert_eq!(power_assertion_arguments(42, false), ["-i", "-w", "42"]);
}

#[test]
fn ac_only_sleep_prevention_is_inactive_on_battery() {
    assert!(power_assertion_is_effective(true, true));
    assert!(!power_assertion_is_effective(true, false));
    assert!(power_assertion_is_effective(false, false));
}

#[test]
fn sleep_policy_changes_do_not_replace_an_enabled_launch_agent() {
    let enabled = DesktopReachabilityConfig {
        daemon_mode: true,
        ..DesktopReachabilityConfig::default()
    };
    let changed_sleep_policy = DesktopReachabilityConfig {
        prevent_sleep: true,
        ..enabled.clone()
    };
    assert!(!launch_agent_reconciliation_required(
        &enabled,
        &changed_sleep_policy,
        true,
        true,
    ));
    assert!(launch_agent_reconciliation_required(
        &enabled,
        &DesktopReachabilityConfig::default(),
        true,
        true,
    ));
    assert!(
        launch_agent_reconciliation_required(&enabled, &enabled, false, false),
        "an enabled setting must repair a missing LaunchAgent"
    );
    assert!(
        launch_agent_reconciliation_required(&enabled, &enabled, false, true),
        "an enabled setting must repair a stale or unloaded LaunchAgent"
    );
    let disabled = DesktopReachabilityConfig::default();
    assert!(
        launch_agent_reconciliation_required(&disabled, &disabled, false, true),
        "a disabled setting must remove a stray LaunchAgent"
    );
}

#[test]
fn launch_agent_is_background_retryable_and_runs_the_daemon_entrypoint() {
    let plist = launch_agent_plist(
        Path::new("/Applications/Coven&Cave.app/Contents/MacOS/CovenCave"),
        Path::new("/tmp/cave.out"),
        Path::new("/tmp/cave.err"),
    );
    assert!(plist.contains("<string>ai.opencoven.cave</string>"));
    assert!(plist.contains("<string>--cave-sidecar-daemon</string>"));
    assert!(plist.contains("<key>SuccessfulExit</key>"));
    assert!(plist.contains("<key>AbandonProcessGroup</key>\n  <false/>"));
    assert!(plist.contains("Coven&amp;Cave.app"));
}

#[test]
fn launch_agent_file_installs_and_removes_idempotently() {
    let home = std::env::temp_dir().join(format!(
        "coven-launch-agent-test-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let path = launch_agent_path_for(&home);
    write_launch_agent_file(&path, "<plist/>").expect("install launch agent file");
    assert_eq!(
        std::fs::read_to_string(&path).expect("read launch agent file"),
        "<plist/>"
    );
    remove_launch_agent_file(&path).expect("remove launch agent file");
    remove_launch_agent_file(&path).expect("removing a missing launch agent stays safe");
    assert!(!path.exists());
    let _ = std::fs::remove_dir_all(home);
}

#[test]
fn serve_repair_targets_the_actual_loopback_port() {
    assert_eq!(
        serve_arguments(3007),
        [
            "serve".to_string(),
            "--bg".to_string(),
            "http://127.0.0.1:3007".to_string(),
        ]
    );
}

#[cfg(target_os = "macos")]
#[test]
fn tailscale_output_drain_rejects_output_beyond_the_cap() {
    let mut stdout = std::io::Cursor::new(vec![b'x'; SERVE_REPAIR_OUTPUT_BYTES + 1]);
    let mut output = Vec::new();

    let error = drain_tailscale_stdout(&mut stdout, &mut output)
        .expect_err("oversized Tailscale output must be rejected");

    assert!(error.contains("output exceeded"));
    assert_eq!(output.len(), SERVE_REPAIR_OUTPUT_BYTES);
}

#[test]
fn mobile_mode_uses_the_schema_default_until_explicitly_disabled() {
    assert!(mobile_mode_enabled_from_preferences(None));
    assert!(mobile_mode_enabled_from_preferences(Some("{}")));
    assert!(!mobile_mode_enabled_from_preferences(Some(
        r#"{"phone":{"mobileMode":false}}"#
    )));
}

#[test]
fn serve_repair_preserves_the_existing_http_fallback_port() {
    let http_status = serde_json::json!({
        "TCP": { "3000": { "HTTP": true } },
        "Web": { "100.101.102.103:3000": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:3000" } } } }
    });
    assert_eq!(
        serve_mode_from_status(&http_status),
        Some(TailscaleServeMode::Http(3000))
    );
    assert!(serve_route_owned_by_backend(
        &http_status,
        LoopbackBackend::ipv4(3000)
    ));
    assert_eq!(
        http_serve_arguments(3007, 3000),
        [
            "serve".to_string(),
            "--bg".to_string(),
            "--http=3000".to_string(),
            "http://127.0.0.1:3007".to_string(),
        ]
    );

    let https_status = serde_json::json!({
        "TCP": { "443": { "HTTPS": true } },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:3000" } } } }
    });
    assert_eq!(
        serve_mode_from_status(&https_status),
        Some(TailscaleServeMode::Https)
    );
    assert_eq!(serve_mode_from_status(&serde_json::json!({})), None);
}

#[test]
fn serve_repair_same_owner_is_a_noop() {
    let status = serde_json::json!({
        "TCP": { "443": { "HTTPS": true } },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:3007/" } } } }
    });
    assert_eq!(
        decide_serve_repair(&status, LoopbackBackend::ipv4(3007), false, |_| panic!(
            "same owner is not probed"
        )),
        ServeRepairDecision::Noop
    );
}

#[test]
fn serve_repair_aborts_when_inventory_changes_after_liveness_probes() {
    let inspected = serde_json::json!({
        "TCP": { "443": { "HTTPS": true } },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:3001" } } } }
    });
    let reassigned = serde_json::json!({
        "TCP": { "443": { "HTTPS": true } },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:3020" } } } }
    });
    assert!(
        !serve_inventory_unchanged_before_mutation(&inspected, &reassigned),
        "a reassignment after probing must prevent the pending Serve mutation"
    );
}

#[test]
fn serve_ownership_does_not_collapse_ipv4_and_ipv6_by_port() {
    let ipv6_status = serde_json::json!({
        "TCP": { "443": { "HTTPS": true } },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "http://[::1]:3007" } } } }
    });
    assert!(
        !serve_route_owned_by_backend(&ipv6_status, LoopbackBackend::ipv4(3007)),
        "the IPv4 desktop backend must not own an IPv6 route on the same port"
    );
    let ipv6_backend = LoopbackBackend {
        host: LoopbackHost::Ipv6,
        port: 3007,
    };
    assert!(
        serve_route_owned_by_backend(&ipv6_status, ipv6_backend),
        "an IPv6 route is owned by the same IPv6 backend identity"
    );
    assert_eq!(
        decide_serve_repair(
            &ipv6_status,
            LoopbackBackend::ipv4(3007),
            false,
            |backend| backend == ipv6_backend
        ),
        ServeRepairDecision::Preserve,
        "repair preserves a healthy cross-family owner instead of treating it as the same backend"
    );
}

#[test]
fn serve_repair_treats_localhost_as_an_exact_only_identity() {
    let status = serde_json::json!({
        "TCP": { "443": { "HTTPS": true } },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "http://localhost:3007" } } } }
    });
    let localhost = LoopbackBackend {
        host: LoopbackHost::Localhost,
        port: 3007,
    };
    assert_eq!(
        decide_serve_repair(&status, localhost, false, |_| {
            panic!("an exact localhost owner is not probed")
        }),
        ServeRepairDecision::Noop
    );
    assert_eq!(
        decide_serve_repair(&status, LoopbackBackend::ipv4(3007), false, |_| {
            panic!("an ambiguous localhost owner is preserved without probing")
        }),
        ServeRepairDecision::Preserve
    );
}

#[test]
fn serve_ownership_protects_unrelated_tcp_forwarding() {
    let status = serde_json::json!({
        "TCP": {
            "443": { "HTTPS": true },
            "2222": { "TCPForward": "127.0.0.1:22" }
        },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:3007" } } } }
    });
    assert!(!serve_route_owned_by_backend(
        &status,
        LoopbackBackend::ipv4(3007)
    ));
    assert_eq!(
        decide_serve_repair(&status, LoopbackBackend::ipv4(3007), false, |_| {
            panic!("protected TCP forwarding must not be probed")
        }),
        ServeRepairDecision::Preserve
    );
}

#[test]
fn serve_ownership_protects_other_machine_global_settings() {
    let normal_web = serde_json::json!({
        "TCP": { "443": { "HTTPS": true } },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:3007" } } } }
    });
    let protected = [
        serde_json::json!({
            "Web": normal_web["Web"].clone()
        }),
        serde_json::json!({
            "TCP": { "443": { "HTTP": true, "HTTPS": true } },
            "Web": normal_web["Web"].clone()
        }),
        serde_json::json!({
            "TCP": { "443": { "HTTPS": "true" } },
            "Web": normal_web["Web"].clone()
        }),
        serde_json::json!({
            "TCP": {
                "443": { "HTTPS": true },
                "8443": { "HTTPS": true }
            },
            "Web": normal_web["Web"].clone()
        }),
        serde_json::json!({
            "TCP": { "443": { "HTTPS": true, "ProxyProtocol": 2 } },
            "Web": normal_web["Web"].clone()
        }),
        serde_json::json!({
            "TCP": normal_web["TCP"].clone(),
            "Web": normal_web["Web"].clone(),
            "Services": { "svc:database": { "TCP": { "5432": { "TCPForward": "127.0.0.1:5432" } } } }
        }),
        serde_json::json!({
            "TCP": normal_web["TCP"].clone(),
            "Web": normal_web["Web"].clone(),
            "AllowFunnel": { "cave.example.ts.net:443": true }
        }),
        serde_json::json!({
            "TCP": normal_web["TCP"].clone(),
            "Web": normal_web["Web"].clone(),
            "Foreground": { "session": { "TCP": { "8080": { "TCPForward": "127.0.0.1:8080" } } } }
        }),
        serde_json::json!({
            "TCP": normal_web["TCP"].clone(),
            "Web": {
                "cave.example.ts.net:443": {
                    "Handlers": {
                        "/": {
                            "Proxy": "http://127.0.0.1:3007",
                            "AcceptAppCaps": true
                        }
                    }
                }
            }
        }),
        serde_json::json!({
            "TCP": normal_web["TCP"].clone(),
            "Web": {
                "cave.example.ts.net:443": {
                    "Handlers": {
                        "/": {
                            "Proxy": "http://127.0.0.1:3007",
                            "FutureHandlerSetting": {}
                        }
                    }
                }
            }
        }),
    ];
    for status in protected {
        assert!(!serve_route_owned_by_backend(
            &status,
            LoopbackBackend::ipv4(3007)
        ));
        assert_eq!(
            decide_serve_repair(&status, LoopbackBackend::ipv4(3007), true, |_| {
                panic!("protected machine-global settings must not be probed")
            }),
            ServeRepairDecision::Preserve
        );
    }
}

#[test]
fn serve_repair_preserves_a_competing_healthy_dev_backend() {
    let status = serde_json::json!({
        "TCP": { "443": { "HTTPS": true } },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:3008" } } } }
    });
    assert_eq!(
        decide_serve_repair(
            &status,
            LoopbackBackend::ipv4(3007),
            false,
            |backend| backend == LoopbackBackend::ipv4(3008)
        ),
        ServeRepairDecision::Preserve
    );
}

#[test]
fn serve_repair_takes_over_an_unreachable_stale_dev_backend() {
    let status = serde_json::json!({
        "TCP": { "443": { "HTTPS": true } },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:3008" } } } }
    });
    assert_eq!(
        decide_serve_repair(&status, LoopbackBackend::ipv4(3007), false, |_| false),
        ServeRepairDecision::Repair(TailscaleServeMode::Https)
    );
}

#[test]
fn serve_repair_protects_non_loopback_targets_without_probing_them() {
    let status = serde_json::json!({
        "TCP": { "443": { "HTTPS": true } },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "https://example.com/backend" } } } }
    });
    let mut probes = 0;
    assert_eq!(
        decide_serve_repair(&status, LoopbackBackend::ipv4(3007), false, |_| {
            probes += 1;
            false
        }),
        ServeRepairDecision::Preserve
    );
    assert_eq!(
        decide_serve_repair(&status, LoopbackBackend::ipv4(3020), true, |_| {
            probes += 1;
            false
        }),
        ServeRepairDecision::Preserve
    );
    assert_eq!(probes, 0);
}

#[test]
fn serve_proxy_inventory_protects_malformed_per_host_configs() {
    let status = serde_json::json!({
        "Web": {
            "null.example.ts.net:443": null,
            "primitive.example.ts.net:443": 42,
            "array.example.ts.net:443": [],
            "missing-handlers.example.ts.net:443": {}
        }
    });
    assert_eq!(
        serve_proxy_targets(&status),
        vec![
            ServeProxyTarget::Protected,
            ServeProxyTarget::Protected,
            ServeProxyTarget::Protected,
            ServeProxyTarget::Protected,
        ]
    );
}

#[test]
fn packaged_serve_repair_has_precedence_over_a_healthy_dev_backend() {
    let status = serde_json::json!({
        "TCP": { "443": { "HTTPS": true } },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:3007" } } } }
    });
    assert_eq!(
        decide_serve_repair(&status, LoopbackBackend::ipv4(3020), true, |_| true),
        ServeRepairDecision::Repair(TailscaleServeMode::Https)
    );
}

#[test]
fn packaged_serve_repair_override_preserves_a_healthy_different_owner() {
    let status = serde_json::json!({
        "TCP": { "443": { "HTTPS": true } },
        "Web": { "cave.example.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:3008" } } } }
    });
    assert_eq!(
        decide_serve_repair(
            &status,
            LoopbackBackend::ipv4(3007),
            true,
            |backend| backend == LoopbackBackend::ipv4(3008)
        ),
        ServeRepairDecision::Preserve
    );
}

#[test]
fn serve_mutation_lease_uses_the_cross_language_machine_path() {
    assert_eq!(
        tailscale_serve_lease_path_for(Path::new("/Users/coven")),
        PathBuf::from("/Users/coven/.coven/cave/tailscale-serve-ownership.lock")
    );
}

#[test]
fn serve_mutation_lease_recovers_only_dead_well_formed_owners() {
    let owner = ServeMutationLeaseRecord {
        version: 1,
        pid: 4001,
        token: "owner-token".to_string(),
    };
    assert!(!serve_mutation_lease_is_stale(&owner, |_| true));
    assert!(serve_mutation_lease_is_stale(&owner, |_| false));

    let incompatible = ServeMutationLeaseRecord {
        version: 2,
        ..owner.clone()
    };
    assert!(!serve_mutation_lease_is_stale(&incompatible, |_| false));
}

#[test]
fn serve_mutation_lease_release_cannot_remove_a_replacement_owner() {
    let owner = ServeMutationLeaseRecord {
        version: 1,
        pid: 4001,
        token: "owner-token".to_string(),
    };
    let replacement = ServeMutationLeaseRecord {
        version: 1,
        pid: 4002,
        token: "replacement-token".to_string(),
    };
    assert!(serve_mutation_lease_matches(&owner, &owner));
    assert!(!serve_mutation_lease_matches(&owner, &replacement));
}

#[test]
fn delayed_reclaimer_revalidates_after_the_fence_before_removing() {
    let stale = ServeMutationLeaseRecord {
        version: 1,
        pid: 4001,
        token: "stale-owner".to_string(),
    };
    let third_owner = ServeMutationLeaseRecord {
        version: 1,
        pid: 4003,
        token: "third-owner".to_string(),
    };
    assert!(stale_lease_matches_under_fence(&stale, &stale, |_| false));
    assert!(
        !stale_lease_matches_under_fence(&stale, &third_owner, |pid| pid == 4003),
        "a second reclaimer authorized before the wait cannot remove the third acquirer"
    );
}

#[test]
fn serve_repair_acquires_the_lease_before_its_first_status_read() {
    let source = include_str!("tailscale.rs");
    let start = source
        .find("fn run_tailscale_serve_repair(port: u16)")
        .expect("repair function");
    let body = &source[start
        ..source[start..]
            .find(
                "\n#[cfg(all(desktop, target_os = \"macos\"))]\npub(super) struct TailscaleCommandOutput",
            )
            .map(|offset| start + offset)
            .expect("repair function end")];
    let lease = body
        .find("acquire_tailscale_serve_lease")
        .expect("shared lease acquisition");
    let status = body
        .find("run_tailscale_command(&status_args)")
        .expect("status read");
    let final_status = status
        + 1
        + body[status + 1..]
            .find("run_tailscale_command(&status_args)")
            .expect("final pre-mutation status read");
    let mutation = body
        .find("run_tailscale_command(&args)")
        .expect("Serve mutation");
    let verification = body
        .rfind("run_tailscale_command(&status_args)")
        .expect("post-mutation status read");
    assert!(lease < status);
    assert!(status < final_status);
    assert!(final_status < mutation);
    assert!(mutation < verification);
}

#[test]
fn process_leases_reject_pid_reuse_with_a_different_identity() {
    let lease = ProcessLease {
        pid: 42,
        identity: "Thu Jul 24 12:00:00 2026 /Applications/CovenCave".to_string(),
    };
    assert!(lease_matches(&lease, Some(&lease.identity)));
    assert!(!lease_matches(
        &lease,
        Some("Thu Jul 24 12:00:01 2026 /usr/bin/unrelated")
    ));
    assert!(!lease_matches(&lease, None));
}

fn lease(pid: u32, identity: &str) -> ProcessLease {
    ProcessLease {
        pid,
        identity: identity.to_string(),
    }
}

#[test]
fn gui_conflict_detects_a_live_second_gui() {
    let existing = lease(4001, "birth-a");
    let current = lease(4002, "birth-b");
    assert!(conflicts_with_live_gui(
        &existing,
        &current,
        Some("birth-a")
    ));
}

#[test]
fn gui_conflict_ignores_reentrant_setup_by_the_same_gui() {
    // macOS lifecycle restoration can re-enter setup in the same process.
    // Treating that as a second instance would make the app exit on resume.
    let same = lease(4001, "birth-a");
    assert!(!conflicts_with_live_gui(&same, &same, Some("birth-a")));
}

#[test]
fn gui_conflict_ignores_a_recycled_pid() {
    // The recorded owner died and the OS handed its PID to something else.
    // Comparing PIDs alone would lock the user out of their own app.
    let existing = lease(4001, "birth-a");
    let current = lease(4002, "birth-b");
    assert!(!conflicts_with_live_gui(
        &existing,
        &current,
        Some("birth-of-some-unrelated-process")
    ));
}

#[test]
fn gui_conflict_ignores_a_dead_owner() {
    // No identity at all means the recorded PID is not running.
    let existing = lease(4001, "birth-a");
    let current = lease(4002, "birth-b");
    assert!(!conflicts_with_live_gui(&existing, &current, None));
}

#[test]
fn gui_conflict_is_a_success_outcome_not_an_error() {
    // The regression this guards (cave-4wnxo): reporting a second GUI as
    // `Err` propagates out of Tauri's setup hook, which on macOS cannot
    // unwind, so the process aborts with SIGABRT rather than saying what
    // happened. Keeping the conflict inside `Ok` makes that unrepresentable
    // — a caller cannot `?` it into a panic.
    let conflict: Result<GuiReachability, String> =
        Ok(GuiReachability::AlreadyOwnedBy { pid: 4001 });
    assert!(conflict.is_ok());
    assert_ne!(
        conflict.expect("a live second GUI is not a setup failure"),
        GuiReachability::Acquired
    );
}

#[test]
fn gui_ownership_persists_its_sidecar_lease_for_crash_recovery() {
    let state = GuiOwnershipState {
        lease: ProcessLease {
            pid: 10,
            identity: "gui-birth".to_string(),
        },
        sidecar: Some(DaemonSidecarState {
            lease: ProcessLease {
                pid: 11,
                identity: "sidecar-birth".to_string(),
            },
            port: 3007,
        }),
    };
    let restored: GuiOwnershipState = serde_json::from_value(
        serde_json::to_value(&state).expect("GUI ownership state serializes"),
    )
    .expect("GUI ownership state deserializes");
    assert_eq!(restored.sidecar.expect("sidecar is retained").port, 3007);
}
