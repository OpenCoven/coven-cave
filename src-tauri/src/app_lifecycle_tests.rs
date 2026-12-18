#[allow(unused_imports)]
use super::*;
#[cfg(target_os = "windows")]
use std::process::Command;

// The dev launcher cannot read a signal death out of `tauri dev`, which
// returns 0 for one. It reads this marker instead, so an unwritten or empty
// marker has to mean "startup never finished" and nothing else. cave-g8n5v.
#[test]
fn dev_startup_marker_is_skipped_when_no_launcher_is_watching() {
    assert_eq!(dev_startup_marker_path(None), None, "unset means nobody asked");
    assert_eq!(
        dev_startup_marker_path(Some(String::new())),
        None,
        "an empty variable is not a path to write"
    );
    assert_eq!(
        dev_startup_marker_path(Some("   ".to_string())),
        None,
        "a blank variable is not a path to write"
    );
    assert_eq!(
        dev_startup_marker_path(Some("/tmp/cave-marker".to_string())),
        Some(std::path::PathBuf::from("/tmp/cave-marker")),
        "a named path is the launcher watching"
    );
}

#[test]
fn dev_startup_marker_only_fills_in_the_launchers_own_placeholder() {
    let dir = std::env::temp_dir().join(format!(
        "cave-startup-marker-guard-{}-{}",
        std::process::id(),
        sidecar_auth_token()
    ));
    std::fs::create_dir_all(&dir).expect("marker test dir");

    let placeholder = dir.join("mktemp-placeholder");
    std::fs::write(&placeholder, "").expect("empty placeholder");
    assert!(
        marker_is_the_launchers_placeholder(&placeholder),
        "the empty file mktemp created is exactly what the launcher hands over"
    );

    // A stale COVEN_CAVE_DEV_STARTUP_MARKER in someone's shell profile must
    // not turn every launch into a truncation of whatever it names.
    let real_file = dir.join("someones-real-file");
    std::fs::write(&real_file, "please do not clobber me\n").expect("real file");
    assert!(
        !marker_is_the_launchers_placeholder(&real_file),
        "a file with content is not a marker placeholder"
    );

    assert!(
        !marker_is_the_launchers_placeholder(&dir),
        "a directory is not a marker placeholder"
    );
    assert!(
        !marker_is_the_launchers_placeholder(&dir.join("nothing-here")),
        "the app must never create the marker, only fill one in"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn dev_startup_marker_is_non_empty_so_the_launcher_can_test_it() {
    let dir = std::env::temp_dir().join(format!(
        "cave-startup-marker-test-{}-{}",
        std::process::id(),
        sidecar_auth_token()
    ));
    std::fs::create_dir_all(&dir).expect("marker test dir");
    let path = dir.join("startup-marker");

    write_dev_startup_marker(&path).expect("marker written");

    let written = std::fs::read_to_string(&path).expect("marker readable");
    // `[ -s "$DEV_STARTUP_MARKER" ]` in scripts/dev-app.sh is the consumer:
    // an empty file is indistinguishable from the crash this detects.
    assert!(
        !written.is_empty(),
        "an empty marker reads exactly like a GUI that never finished startup"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn sidecar_auth_token_is_256_bit_hex() {
    let token = sidecar_auth_token();

    assert_eq!(token.len(), 64);
    assert!(token.chars().all(|c| c.is_ascii_hexdigit()));
}

#[test]
fn mobile_access_token_persists_across_launches() {
    let dir = std::env::temp_dir().join(format!(
        "cave-mobile-token-test-{}-{}",
        std::process::id(),
        sidecar_auth_token()
    ));
    let secret_path = dir.join("nested").join(MOBILE_ACCESS_TOKEN_FILE);

    let first = load_or_create_mobile_access_token(&secret_path);
    let second = load_or_create_mobile_access_token(&secret_path);

    assert_eq!(first, second, "restart must reuse the persisted secret");
    assert!(is_valid_persisted_token(&first));
    assert_eq!(
        std::fs::read_to_string(&secret_path).expect("secret file written"),
        first
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&secret_path)
            .expect("secret metadata")
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600, "secret file must be owner-only");
    }

    std::fs::remove_dir_all(&dir).expect("cleanup temp dir");
}

#[test]
fn mobile_access_token_regenerates_when_persisted_secret_is_malformed() {
    let dir = std::env::temp_dir().join(format!(
        "cave-mobile-token-bad-{}-{}",
        std::process::id(),
        sidecar_auth_token()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let secret_path = dir.join(MOBILE_ACCESS_TOKEN_FILE);
    std::fs::write(&secret_path, "not-a-token").expect("write malformed secret");

    let token = load_or_create_mobile_access_token(&secret_path);

    assert!(is_valid_persisted_token(&token));
    assert_eq!(
        std::fs::read_to_string(&secret_path).expect("secret file rewritten"),
        token
    );

    std::fs::remove_dir_all(&dir).expect("cleanup temp dir");
}

#[test]
fn quick_chat_url_requires_a_loopback_sidecar_origin() {
    let sidecar = Url::parse("http://127.0.0.1:43123/?token=secret").expect("sidecar URL");
    let quick_chat = quick_chat_url_from_main(sidecar).expect("trusted quick chat URL");

    assert_eq!(quick_chat.path(), "/quick-chat");
    assert_eq!(quick_chat.query(), Some("token=secret"));
    assert!(
        quick_chat_url_from_main(Url::parse("https://example.test/").expect("external URL"))
            .is_none()
    );
    assert!(quick_chat_url_from_main(
        Url::parse("tauri://localhost/startup.html").expect("local startup URL")
    )
    .is_none());
}

// The main window's auth bridge strips covenCaveToken from the visible URL
// after load (the token moves into per-window sessionStorage), so a child
// window scraped from the live URL would open /quick-chat without the
// sidecar token and 401 "unauthorized" on every /api/ call. Detach and the
// tray Quick Chat must reuse the remembered token-bearing startup URL.
#[test]
fn child_windows_reuse_the_remembered_token_bearing_startup_url() {
    let startup = Url::parse("http://127.0.0.1:43123/?covenCaveToken=tok&coven_access_token=acc")
        .expect("startup URL");
    remember_main_startup_url(&startup);

    let remembered = MAIN_STARTUP_URL
        .lock()
        .expect("startup URL lock")
        .clone()
        .expect("remembered startup URL");
    let quick_chat = quick_chat_url_from_main(remembered).expect("trusted quick chat URL");
    assert_eq!(quick_chat.path(), "/quick-chat");
    assert_eq!(
        quick_chat.query(),
        Some("covenCaveToken=tok&coven_access_token=acc")
    );
}

#[test]
fn chat_window_url_requires_a_loopback_sidecar_origin() {
    let sidecar = Url::parse("http://127.0.0.1:43123/?token=secret#chat-old").expect("sidecar URL");
    let target = ChatWindowTarget::new(Some("nova".to_string()), Some("sess-1".to_string()));
    let chat = chat_window_url_from_main(sidecar, &target).expect("trusted Chat window URL");

    assert_eq!(chat.path(), "/quick-chat");
    // The auth token survives, and the main window's hash does not follow.
    assert_eq!(
        chat.query(),
        Some("token=secret&view=window&familiar=nova&session=sess-1")
    );
    assert_eq!(chat.fragment(), None);
    assert!(chat_window_url_from_main(
        Url::parse("https://example.test/").expect("external URL"),
        &target
    )
    .is_none());
    assert!(chat_window_url_from_main(
        Url::parse("tauri://localhost/startup.html").expect("local startup URL"),
        &target
    )
    .is_none());
}

// `scripts/dev-app.sh` hands the main window its token in the fragment, not
// the query. Clearing the fragment wholesale opened the Chat window with no
// token: "[SidecarAuthBridge] No sidecar auth token found" and 403s on the
// token-gated routes. Only the token pair may follow; a deep link may not.
#[test]
fn chat_window_url_keeps_a_fragment_token_and_drops_the_rest_of_the_hash() {
    let target = ChatWindowTarget::new(Some("nova".to_string()), None);
    let dev = Url::parse("http://127.0.0.1:3477/#covenCaveToken=a%2Bb_c-d").expect("dev URL");
    let chat = chat_window_url_from_main(dev, &target).expect("trusted Chat window URL");
    assert_eq!(chat.fragment(), Some("covenCaveToken=a%2Bb_c-d"));
    assert_eq!(chat.query(), Some("view=window&familiar=nova"));

    let mixed = Url::parse("http://127.0.0.1:3477/#chat-old&covenCaveToken=tok&x=1").expect("mixed URL");
    let chat = chat_window_url_from_main(mixed, &target).expect("trusted Chat window URL");
    assert_eq!(chat.fragment(), Some("covenCaveToken=tok"));

    let lookalike = Url::parse("http://127.0.0.1:3477/#covenCaveTokenX=tok").expect("lookalike URL");
    let chat = chat_window_url_from_main(lookalike, &target).expect("trusted Chat window URL");
    assert_eq!(chat.fragment(), None);
}

#[test]
fn chat_window_target_forwards_only_plain_bounded_ids() {
    let empty = ChatWindowTarget::new(None, Some("   ".to_string()));
    assert_eq!(empty, ChatWindowTarget::default());

    // Anything that could break out of a URL or a script literal is dropped,
    // not escaped.
    let hostile = ChatWindowTarget::new(
        Some("nova\"});alert(1);//".to_string()),
        Some("a".repeat(201)),
    );
    assert_eq!(hostile, ChatWindowTarget::default());

    let plain = ChatWindowTarget::new(
        Some(" nova ".to_string()),
        Some("01JABC-def_2.3:4".to_string()),
    );
    let url = chat_window_url_from_main(
        Url::parse("http://localhost:3000/").expect("dev URL"),
        &plain,
    )
    .expect("trusted Chat window URL");
    assert_eq!(
        url.query(),
        Some("view=window&familiar=nova&session=01JABC-def_2.3%3A4")
    );
    assert_eq!(
        serde_json::to_string(&plain).expect("target JSON"),
        r#"{"familiarId":"nova","sessionId":"01JABC-def_2.3:4"}"#
    );

    // No target still opens the window; the page restores its own selection.
    let bare = chat_window_url_from_main(
        Url::parse("http://localhost:3000/").expect("dev URL"),
        &ChatWindowTarget::default(),
    )
    .expect("trusted Chat window URL");
    assert_eq!(bare.query(), Some("view=window"));
}

#[test]
fn sidecar_output_tail_retains_only_the_newest_256_kibibytes() {
    let mut output = SidecarOutputTail::default();
    output.push(&vec![b'a'; SIDECAR_OUTPUT_TAIL_BYTES]);
    output.push(b"newest");

    let captured = output.snapshot();
    assert_eq!(captured.len(), SIDECAR_OUTPUT_TAIL_BYTES);
    assert!(captured.ends_with(b"newest"));

    output.push(&vec![b'b'; SIDECAR_OUTPUT_TAIL_BYTES + 32]);
    assert_eq!(output.snapshot(), vec![b'b'; SIDECAR_OUTPUT_TAIL_BYTES]);
}

#[test]
fn sidecar_output_tail_contains_line_matches_trimmed_lines_across_wraparound() {
    let mut output = SidecarOutputTail::default();
    let target = "> Ready on http://127.0.0.1:43123";
    assert!(!output.contains_line(target));

    output.push(b"prefix > Ready on http://127.0.0.1:43123\n");
    assert!(!output.contains_line(target), "prefix must not match");
    output.push(b"> Ready on http://127.0.0.1:43123 extra\n");
    assert!(!output.contains_line(target), "suffix must not match");

    // Force ring-buffer wraparound past 256 KiB before appending the ready line.
    output.push(&vec![b'x'; SIDECAR_OUTPUT_TAIL_BYTES - 16]);
    output.push(b"\n  > Ready on http://127.0.0.1:43123  \r\n");
    assert!(output.contains_line(target), "trimmed CRLF line must match");

    let mut no_newline = SidecarOutputTail::default();
    no_newline.push(b"boot\n> Ready on http://127.0.0.1:43123");
    assert!(no_newline.contains_line(target), "EOF-terminated line must match");
}

#[test]
fn stdout_and_stderr_feed_one_shared_bounded_sidecar_tail() {
    let output = Arc::new(Mutex::new(SidecarOutputTail::default()));
    let stdout = capture_sidecar_output(
        std::io::Cursor::new(b"stdout line\n".to_vec()),
        Arc::clone(&output),
    );
    let stderr = capture_sidecar_output(
        std::io::Cursor::new(b"stderr line\n".to_vec()),
        Arc::clone(&output),
    );

    stdout.join().expect("join stdout capture");
    stderr.join().expect("join stderr capture");
    let text = output.lock().expect("output tail").text();
    assert!(text.contains("stdout line"));
    assert!(text.contains("stderr line"));
}

#[cfg(not(target_os = "windows"))]
#[test]
fn packaged_sidecar_start_timeout_allows_slow_cold_start() {
    assert_eq!(sidecar_start_timeout(), Duration::from_secs(60));
}

#[test]
fn sidecar_port_wait_is_cancellable_and_detects_readiness() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind readiness fixture");
    let port = listener.local_addr().expect("fixture address").port();
    let output = Arc::new(Mutex::new(SidecarOutputTail::default()));

    // A listening port without the sidecar's own ready log line must NOT
    // be trusted — that's the port-squatting scenario this guards against.
    output.lock().expect("output tail").push(b"starting up\n");
    assert!(matches!(
        wait_for_sidecar_ready(
            port,
            "test-token",
            &output,
            Duration::from_millis(600),
            || false,
            || false
        ),
        PortWaitResult::TimedOut
    ));

    assert!(matches!(
        wait_for_sidecar_ready(
            port,
            "test-token",
            &output,
            Duration::from_secs(1),
            || false,
            || true
        ),
        PortWaitResult::Exited
    ));

    output
        .lock()
        .expect("output tail")
        .push(format!("> Ready on http://127.0.0.1:{}\n", port).as_bytes());
    let responder = std::thread::spawn(move || {
        use std::io::{Read, Write};
        let (mut stream, _) = listener.accept().expect("accept readiness request");
        let mut request = Vec::new();
        let mut chunk = [0_u8; 256];
        while !request.windows(4).any(|window| window == b"\r\n\r\n") {
            let read = stream.read(&mut chunk).expect("read readiness request");
            assert!(read > 0, "readiness request ended before its headers");
            request.extend_from_slice(&chunk[..read]);
        }
        let request = String::from_utf8_lossy(&request);
        assert!(request.contains("GET /api/app/native-readiness HTTP/1.1"));
        assert!(request.contains("x-coven-cave-token: test-token"));
        let body = format!(
            r#"{{"service":"CovenCave","version":"{}","protocol":{{"name":"coven-cave-native-readiness","version":1}},"runtime":{{"bundle":true,"api":"ready"}}}}"#,
            env!("CARGO_PKG_VERSION")
        );
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        )
        .expect("write readiness response");
    });
    assert!(matches!(
        wait_for_sidecar_ready(
            port,
            "test-token",
            &output,
            Duration::from_secs(1),
            || false,
            || false
        ),
        PortWaitResult::Ready
    ));
    responder.join().expect("readiness responder");

    assert!(matches!(
        wait_for_sidecar_ready(
            port,
            "test-token",
            &output,
            Duration::from_secs(1),
            || true,
            || false
        ),
        PortWaitResult::Cancelled
    ));
}

#[test]
fn native_readiness_rejects_wrong_identity_protocol_version_and_dependencies() {
    fn response(body: &str) -> Vec<u8> {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{}",
            body.len(),
            body
        )
        .into_bytes()
    }

    let wrong_service = response(&format!(
        r#"{{"service":"NotCoven","version":"{}","protocol":{{"name":"coven-cave-native-readiness","version":1}},"runtime":{{"bundle":true,"api":"ready"}}}}"#,
        env!("CARGO_PKG_VERSION")
    ));
    assert!(validate_readiness_response(&wrong_service)
        .expect_err("wrong service must fail")
        .contains("unexpected service"));

    let wrong_protocol = response(&format!(
        r#"{{"service":"CovenCave","version":"{}","protocol":{{"name":"coven-cave-native-readiness","version":2}},"runtime":{{"bundle":true,"api":"ready"}}}}"#,
        env!("CARGO_PKG_VERSION")
    ));
    assert!(validate_readiness_response(&wrong_protocol)
        .expect_err("wrong protocol must fail")
        .contains("unsupported native readiness protocol"));

    let incompatible = response(
        r#"{"service":"CovenCave","version":"999.0.0","protocol":{"name":"coven-cave-native-readiness","version":1},"runtime":{"bundle":true,"api":"ready"}}"#,
    );
    assert!(validate_readiness_response(&incompatible)
        .expect_err("wrong app version must fail")
        .contains("incompatible"));

    let partial = response(&format!(
        r#"{{"service":"CovenCave","version":"{}","protocol":{{"name":"coven-cave-native-readiness","version":1}},"runtime":{{"bundle":true,"api":"starting"}}}}"#,
        env!("CARGO_PKG_VERSION")
    ));
    assert!(validate_readiness_response(&partial)
        .expect_err("partial runtime must fail")
        .contains("dependencies are not ready"));
}

#[test]
fn native_readiness_failures_retain_stable_reliability_classes() {
    let response = |body: &str| {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{}",
            body.len(),
            body
        )
        .into_bytes()
    };

    let unauthorized = b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n";
    assert_eq!(
        validate_readiness_response_classified(unauthorized)
            .expect_err("unauthorized readiness must fail")
            .failure_class,
        ReliabilityFailureClass::Authentication
    );

    let incompatible = response(
        r#"{"service":"CovenCave","version":"999.0.0","protocol":{"name":"coven-cave-native-readiness","version":1},"runtime":{"bundle":true,"api":"ready"}}"#,
    );
    assert_eq!(
        validate_readiness_response_classified(&incompatible)
            .expect_err("incompatible readiness must fail")
            .failure_class,
        ReliabilityFailureClass::Compatibility
    );

    assert_eq!(
        validate_readiness_response_classified(b"not-http")
            .expect_err("malformed transport response must fail")
            .failure_class,
        ReliabilityFailureClass::Transport
    );
}

#[test]
fn native_readiness_accepts_chunked_http_and_rejects_malformed_chunks() {
    let body = format!(
        r#"{{"service":"CovenCave","version":"{}","protocol":{{"name":"coven-cave-native-readiness","version":1}},"runtime":{{"bundle":true,"api":"ready"}}}}"#,
        env!("CARGO_PKG_VERSION")
    );
    let midpoint = body.len() / 2;
    let chunked = format!(
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{}\r\n{:x}\r\n{}\r\n0\r\n\r\n",
        midpoint,
        &body[..midpoint],
        body.len() - midpoint,
        &body[midpoint..]
    );
    validate_readiness_response(chunked.as_bytes()).expect("valid chunked readiness");

    let malformed =
        b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n20\r\n{}\r\n0\r\n\r\n";
    assert!(validate_readiness_response(malformed)
        .expect_err("truncated chunks must fail")
        .contains("truncated chunk"));

    let truncated_terminator = format!(
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{}\r\n0\r\n",
        body.len(),
        body
    );
    assert!(validate_readiness_response(truncated_terminator.as_bytes())
        .expect_err("truncated terminal chunks must fail")
        .contains("malformed chunk terminator"));
}

#[test]
fn startup_control_prevents_concurrent_workers_and_resets_cancellation() {
    let control = SidecarStartupControl::new();

    control.begin().expect("first worker starts");
    assert!(control.begin().is_err());
    control.request_cancel().expect("running worker cancels");
    assert!(control.is_cancelled());
    control.finish();

    control.begin().expect("retry starts after completion");
    assert!(!control.is_cancelled());
    control.finish();
}

#[test]
fn startup_status_uses_frontend_field_names() {
    let value =
        serde_json::to_value(SidecarStartupStatus::waiting()).expect("serialize startup status");

    assert_eq!(value["phase"], "waiting");
    assert_eq!(value["progress"], 85);
    assert_eq!(value["canRetry"], false);
    assert_eq!(value["canCancel"], true);
}

#[cfg(target_os = "windows")]
#[test]
fn raw_main_close_fallback_recognizes_only_native_close_messages() {
    assert!(is_windows_main_close_message(WM_CLOSE, 0));
    assert!(is_windows_main_close_message(
        WM_SYSCOMMAND,
        SC_CLOSE as usize
    ));
    assert!(is_windows_main_close_message(
        WM_SYSCOMMAND,
        SC_CLOSE as usize | 0x000f
    ));
    assert!(!is_windows_main_close_message(WM_SYSCOMMAND, 0xf020));
    assert!(!is_windows_main_close_message(WM_NCDESTROY, 0));
    assert!(!is_windows_main_close_message(0, SC_CLOSE as usize));

    let event = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
    assert!(!event.is_null());
    assert!(signal_windows_main_close(event));
    assert!(signal_windows_main_close(event));
    assert_eq!(unsafe { WaitForSingleObject(event, 0) }, WAIT_OBJECT_0);
    unsafe { CloseHandle(event) };
}

#[cfg(target_os = "windows")]
const WINDOWS_CLOSE_WATCHDOG_HELPER_EVENT: &str = "COVEN_CAVE_WINDOWS_CLOSE_WATCHDOG_HELPER_EVENT";

#[cfg(target_os = "windows")]
#[test]
fn windows_close_watchdog_helper_process() {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::Threading::{OpenEventW, SYNCHRONIZATION_SYNCHRONIZE};

    let Some(event_name) = std::env::var_os(WINDOWS_CLOSE_WATCHDOG_HELPER_EVENT) else {
        return;
    };
    let event_name = std::ffi::OsStr::new(&event_name)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let event = unsafe { OpenEventW(SYNCHRONIZATION_SYNCHRONIZE, 0, event_name.as_ptr()) };
    assert!(!event.is_null(), "open parent close event");
    println!("COVEN_CAVE_CLOSE_WATCHDOG_READY");
    use std::io::Write as _;
    std::io::stdout().flush().expect("flush helper readiness");
    run_windows_main_close_hard_deadline(event);
}

#[cfg(target_os = "windows")]
#[test]
fn close_hard_deadline_terminates_the_exact_stalled_process() {
    use std::io::{BufRead, BufReader};
    use std::os::windows::{ffi::OsStrExt, process::CommandExt};
    use std::process::{Command, Stdio};
    use std::sync::mpsc;

    let event_name = format!(
        "Local\\CovenCave-close-watchdog-test-{}-{}",
        std::process::id(),
        sidecar_auth_token()
    );
    let wide_event_name = std::ffi::OsStr::new(&event_name)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let event = unsafe { CreateEventW(std::ptr::null(), 1, 0, wide_event_name.as_ptr()) };
    assert!(!event.is_null(), "create named close event");

    let mut child = Command::new(std::env::current_exe().expect("current test executable"))
        .args([
            "--exact",
            "app_lifecycle_tests::windows_close_watchdog_helper_process",
            "--nocapture",
            "--test-threads=1",
        ])
        .env(WINDOWS_CLOSE_WATCHDOG_HELPER_EVENT, &event_name)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(0x08000000)
        .spawn()
        .expect("spawn stalled close-watchdog helper");
    let exact_pid = child.id();
    let stdout = child.stdout.take().expect("helper stdout");
    let (ready_tx, ready_rx) = mpsc::channel();
    let reader = thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if line.contains("COVEN_CAVE_CLOSE_WATCHDOG_READY") {
                let _ = ready_tx.send(());
                break;
            }
        }
    });

    if ready_rx.recv_timeout(Duration::from_secs(10)).is_err() {
        let _ = child.kill();
        let _ = child.wait();
        unsafe { CloseHandle(event) };
        panic!("watchdog helper {exact_pid} did not become ready");
    }

    let started = Instant::now();
    assert!(signal_windows_main_close(event));
    let status = loop {
        if let Some(status) = child.try_wait().expect("inspect watchdog helper") {
            break status;
        }
        if started.elapsed() >= Duration::from_secs(5) {
            let _ = child.kill();
            let _ = child.wait();
            unsafe { CloseHandle(event) };
            panic!("watchdog did not terminate exact helper pid {exact_pid}");
        }
        thread::sleep(Duration::from_millis(10));
    };
    reader.join().expect("join helper output reader");
    unsafe { CloseHandle(event) };

    assert_eq!(status.code(), Some(0));
    assert!(
        started.elapsed() >= WINDOWS_MAIN_CLOSE_EXIT_DEADLINE,
        "hard exit fired before its cleanup grace period"
    );
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "hard exit exceeded its bounded deadline"
    );
}

#[test]
fn sidecar_cleanup_is_idempotent_when_no_child_is_running() {
    let state = SidecarState(Arc::new(Mutex::new(None)));

    state.stop().expect("first empty cleanup");
    state.stop().expect("second empty cleanup");
}

#[cfg(unix)]
const UNIX_PARENT_DEATH_HELPER_ROLE: &str = "COVEN_CAVE_TEST_PARENT_DEATH_ROLE";

#[cfg(unix)]
fn spawn_watched_sidecar_fixture() -> (Child, String) {
    use std::io::{BufRead, BufReader};

    let mut command = Command::new("sh");
    command
        .args([
            "-c",
            "sleep 30 & descendant=$!; echo CHILD_READY $descendant; cat >/dev/null; kill -KILL 0",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    configure_unix_sidecar_parent_watchdog(&mut command);
    let mut child = command.spawn().expect("spawn watched sidecar fixture");
    let mut readiness = String::new();
    BufReader::new(child.stdout.take().expect("child stdout"))
        .read_line(&mut readiness)
        .expect("read child readiness");
    (child, readiness)
}

#[cfg(unix)]
#[test]
fn unix_parent_death_parent_helper() {
    use std::io::Write;

    if std::env::var(UNIX_PARENT_DEATH_HELPER_ROLE).as_deref() != Ok("parent") {
        return;
    }

    let (child, readiness) = spawn_watched_sidecar_fixture();
    println!("PARENT_READY {} {}", child.id(), readiness.trim());
    std::io::stdout().flush().expect("flush parent readiness");

    // Skip every Rust destructor to model a crash/force-quit. Kernel fd close
    // is the only notification the child receives.
    unsafe { libc::_exit(0) }
}

#[cfg(unix)]
#[test]
fn repeated_abrupt_parent_exit_reaps_the_exact_sidecar_process_group() {
    use std::io::{BufRead, BufReader};

    for cycle in 1..=3 {
        let mut parent = Command::new(std::env::current_exe().expect("current test executable"))
            .args([
                "--exact",
                "app_lifecycle_tests::unix_parent_death_parent_helper",
                "--nocapture",
                "--test-threads=1",
            ])
            .env(UNIX_PARENT_DEATH_HELPER_ROLE, "parent")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn abrupt parent fixture");
        let mut reader = BufReader::new(parent.stdout.take().expect("parent stdout"));
        let mut readiness = String::new();
        loop {
            readiness.clear();
            let read = reader
                .read_line(&mut readiness)
                .expect("read parent readiness");
            assert_ne!(read, 0, "cycle {cycle}: parent exited before readiness");
            if readiness.contains("PARENT_READY") {
                break;
            }
        }
        let readiness = readiness
            .split_once("PARENT_READY")
            .map(|(_, fields)| format!("PARENT_READY{fields}"))
            .expect("readiness marker");
        let fields = readiness.split_whitespace().collect::<Vec<_>>();
        assert_eq!(fields.first(), Some(&"PARENT_READY"), "{readiness}");
        assert_eq!(fields.get(2), Some(&"CHILD_READY"), "{readiness}");
        let child_pid: i32 = fields[1].parse().expect("numeric child pid");
        let descendant_pid: i32 = fields[3].parse().expect("numeric descendant pid");
        assert!(parent.wait().expect("wait for abrupt parent").success());

        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let child_gone = unsafe { libc::kill(child_pid, 0) } != 0;
            let descendant_gone = unsafe { libc::kill(descendant_pid, 0) } != 0;
            if child_gone && descendant_gone {
                break;
            }
            if Instant::now() >= deadline {
                unsafe {
                    libc::kill(-child_pid, libc::SIGKILL);
                }
                panic!(
                    "crash/relaunch cycle {cycle}: parent EOF did not promptly reap sidecar {child_pid} and descendant {descendant_pid}"
                );
            }
            thread::sleep(Duration::from_millis(20));
        }
    }
}

#[cfg(unix)]
#[test]
fn normal_cleanup_closes_the_parent_lease_and_reaps_the_sidecar_group() {
    let (child, readiness) = spawn_watched_sidecar_fixture();
    let fields = readiness.split_whitespace().collect::<Vec<_>>();
    assert_eq!(fields.first(), Some(&"CHILD_READY"), "{readiness}");
    let descendant_pid: i32 = fields[1].parse().expect("numeric descendant pid");

    stop_sidecar_child(SidecarProcess::new(child)).expect("stop watched sidecar group");

    let deadline = Instant::now() + Duration::from_secs(5);
    while unsafe { libc::kill(descendant_pid, 0) } == 0 {
        if Instant::now() >= deadline {
            unsafe {
                libc::kill(descendant_pid, libc::SIGKILL);
            }
            panic!("normal cleanup left descendant {descendant_pid} alive");
        }
        thread::sleep(Duration::from_millis(20));
    }
}

#[cfg(not(target_os = "windows"))]
#[test]
fn startup_failure_stops_and_reaps_owned_sidecar() {
    let child = Command::new("sleep")
        .arg("30")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn startup failure fixture");
    let child_pid = child.id();
    let slot = Arc::new(Mutex::new(Some(SidecarProcess::new(child))));
    let state = SidecarState(Arc::clone(&slot));

    let message = state.stop_after_startup_error("startup timed out".to_string());

    assert_eq!(message, "startup timed out");
    assert!(slot.lock().expect("sidecar slot").is_none());
    let probe = Command::new("kill")
        .arg("-0")
        .arg(child_pid.to_string())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .expect("probe reaped startup failure fixture");
    assert!(
        !probe.success(),
        "startup failure fixture should no longer exist"
    );
}

#[cfg(not(target_os = "windows"))]
#[test]
fn dropping_application_cleanup_guard_stops_and_reaps_sidecar() {
    let mut command = {
        let mut command = Command::new("sleep");
        command.arg("30");
        command
    };
    let child = command
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn cleanup fixture");
    let child = SidecarProcess::new(child);
    let slot = Arc::new(Mutex::new(Some(child)));

    drop(SidecarCleanupGuard(Arc::clone(&slot)));

    assert!(slot.lock().expect("sidecar slot").is_none());
}

#[cfg(target_os = "windows")]
#[test]
fn sidecar_state_terminates_root_and_descendant_within_deadline() {
    use std::io::{BufRead, BufReader, Write};
    use std::os::windows::process::CommandExt;
    use std::time::Instant;
    use windows_sys::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
    };

    fn wait_for_pid_exit(pid: u32, timeout: Duration) -> bool {
        let process = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
        if process.is_null() {
            return true;
        }
        let timeout_ms = timeout.as_millis().min(u32::MAX as u128) as u32;
        let result = unsafe { WaitForSingleObject(process, timeout_ms) };
        unsafe { CloseHandle(process) };
        result == WAIT_OBJECT_0
    }

    let powershell = windows_system32_binary("WindowsPowerShell/v1.0/powershell.exe");
    let script = r#"$null=[Console]::In.ReadLine(); $p=Start-Process "$env:SystemRoot\System32\ping.exe" -ArgumentList '127.0.0.1','-n','30' -WindowStyle Hidden -PassThru; [Console]::Out.WriteLine($p.Id); Wait-Process -Id $p.Id"#;
    let mut child = Command::new(powershell)
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(0x08000000)
        .spawn()
        .expect("spawn sidecar cleanup fixture");
    let root_pid = child.id();
    let job = windows_process_job::ProcessJob::new().expect("create sidecar process job");
    job.assign_child(&child)
        .expect("assign fixture before descendant launch");
    writeln!(child.stdin.take().expect("fixture stdin")).expect("release fixture");
    let mut descendant_line = String::new();
    BufReader::new(child.stdout.take().expect("fixture stdout"))
        .read_line(&mut descendant_line)
        .expect("read descendant pid");
    let descendant_pid: u32 = descendant_line
        .trim()
        .parse()
        .expect("numeric descendant pid");
    let slot = Arc::new(Mutex::new(Some(SidecarProcess::from_gated(child, job))));

    let started = Instant::now();
    drop(SidecarCleanupGuard(Arc::clone(&slot)));
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "sidecar cleanup must return without waiting on child cooperation"
    );
    assert!(slot.lock().expect("sidecar slot").is_none());
    assert!(wait_for_pid_exit(root_pid, Duration::from_secs(3)));
    assert!(wait_for_pid_exit(descendant_pid, Duration::from_secs(3)));
}

#[cfg(target_os = "windows")]
#[test]
fn node_arg_path_strips_windows_extended_prefix() {
    let path = PathBuf::from(r"\\?\C:\Program Files\CovenCave\resources\server\server.js");

    assert_eq!(
        node_arg_path(&path),
        PathBuf::from(r"C:\Program Files\CovenCave\resources\server\server.js")
    );
}

#[cfg(target_os = "windows")]
#[test]
fn node_arg_path_converts_verbatim_unc_to_normal_unc() {
    let path = PathBuf::from(r"\\?\UNC\server\share\resources\server\server.js");

    assert_eq!(
        node_arg_path(&path),
        PathBuf::from(r"\\server\share\resources\server\server.js")
    );
}

#[cfg(target_os = "windows")]
#[test]
fn node_arg_path_preserves_regular_windows_paths() {
    let path = PathBuf::from(r"C:\Program Files\CovenCave\resources\server");

    assert_eq!(node_arg_path(&path), path);
}

// The plaintext mobile pairing secret must be unreadable to any other
// principal on Windows too. `write_secret_file` applied `mode(0o600)` under
// `#[cfg(unix)]` and NOTHING here, so the shipped
// `%APPDATA%\ai.opencoven.cave\mobile-access-token` on the author's host
// carried `CodexSandboxUsers:(I)(M)` and two foreign user SIDs at `(I)(M,DC)`.
// Anything holding that substitutes the gate secret the sidecar launches with.
//
// On the Linux CI runner this test does not exist: `cargo test --lib` never
// compiles it. The assertions CI does run against the same change live in
// `secret_path_acl.rs` and in the injected-refusal tests below, which is why
// the guard is split into a pure policy layer and a Win32 layer at all.
#[cfg(target_os = "windows")]
#[test]
fn mobile_access_token_is_exclusive_to_the_current_user_on_windows() {
    let dir = std::env::temp_dir().join(format!(
        "cave-mobile-token-acl-{}-{}",
        std::process::id(),
        sidecar_auth_token()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    // Reproduce the inherited exposure the real %APPDATA% has: a foreign
    // principal with Modify, inheritable onto everything created below.
    let system32 = std::path::PathBuf::from(std::env::var_os("SystemRoot").expect("SystemRoot"))
        .join("System32");
    let granted = Command::new(system32.join("icacls.exe"))
        .arg(&dir)
        .arg("/grant")
        .arg("*S-1-5-32-545:(OI)(CI)(M)")
        .output()
        .expect("run icacls /grant");
    assert!(granted.status.success(), "the fixture must start out shared");

    let secret_path = dir.join(MOBILE_ACCESS_TOKEN_FILE);
    let token = load_or_create_mobile_access_token(&secret_path);
    assert!(is_valid_persisted_token(&token));
    assert_eq!(
        std::fs::read_to_string(&secret_path).expect("secret file written"),
        token,
        "the secret must still persist across launches"
    );

    let observed = Command::new(system32.join("icacls.exe"))
        .arg(&secret_path)
        .output()
        .expect("run icacls");
    let observed = String::from_utf8_lossy(&observed.stdout).to_string();

    // Read the DACL back through the module's own probe rather than trusting
    // the text: `repaired == false` is what makes this non-vacuous, because a
    // probe that repairs on the way past would otherwise report success no
    // matter what `load_or_create_mobile_access_token` left behind.
    let report = crate::secret_path_acl::win::restrict_to_current_user(&secret_path)
        .expect("read the secret's DACL back");
    assert!(
        !report.repaired,
        "the secret must already be exclusive when the loader returns, not made \
         exclusive by the check; icacls saw:\n{observed}"
    );
    assert!(
        crate::secret_path_acl::exclusivity_findings(&report).is_empty(),
        "the persisted secret must be exclusive to the current user: {:?}\nicacls saw:\n{observed}",
        crate::secret_path_acl::exclusivity_findings(&report)
    );
    assert!(
        !observed.contains("S-1-5-32-545") && !observed.contains(r"BUILTIN\Users"),
        "an independent tool must agree the foreign principal is gone:\n{observed}"
    );

    // The directory above it matters just as much: `(M,DC)` is Delete-Child,
    // and a principal holding that replaces the file wholesale no matter what
    // the file's own DACL says.
    let parent = crate::secret_path_acl::win::restrict_to_current_user(&dir)
        .expect("read the directory's DACL back");
    assert!(
        !parent.repaired && crate::secret_path_acl::exclusivity_findings(&parent).is_empty(),
        "the directory holding the secret must be exclusive too: {:?}",
        crate::secret_path_acl::exclusivity_findings(&parent)
    );

    std::fs::remove_dir_all(&dir).expect("cleanup temp dir");
}

// -- The mobile access token's path guard, exercised on EVERY runner --------
//
// The real guard is a no-op off Windows, so these drive the injected seam
// instead. That is the whole reason the seam exists: CI runs `cargo test
// --locked --lib` on Linux, and a refusal path that only exists inside
// `#[cfg(target_os = "windows")]` would have no assertion the runner ever
// executes -- which is exactly how the Windows branch of the JavaScript
// sibling stayed inert. Every assertion below runs identically on Linux,
// macOS and Windows.

#[cfg(desktop)]
fn secret_acl_scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cave-token-guard-{name}-{}-{}",
        std::process::id(),
        sidecar_auth_token()
    ));
    std::fs::create_dir_all(&dir).expect("create scratch dir");
    dir
}

#[cfg(desktop)]
fn refusal(subject: &str) -> crate::secret_path_acl::Protection {
    crate::secret_path_acl::Protection::Refused {
        message: format!("{subject} refused by the test"),
    }
}

#[cfg(desktop)]
fn enforced() -> crate::secret_path_acl::Protection {
    crate::secret_path_acl::Protection::Enforced { notice: None }
}

#[test]
fn a_secret_the_guard_refuses_is_never_written_to_disk() {
    let dir = secret_acl_scratch("refused-write");
    let path = dir.join(MOBILE_ACCESS_TOKEN_FILE);

    let error = write_secret_file_with(&path, "deadbeef", &|_, subject| refusal(subject))
        .expect_err("a refused path must not accept a plaintext secret");

    assert_eq!(error.kind(), std::io::ErrorKind::PermissionDenied);
    assert!(
        error.to_string().contains("refused by the test"),
        "the refusal has to carry the guard's reason: {error}"
    );
    assert!(
        !path.exists(),
        "not even the empty file opened before the guard ran may survive a refusal"
    );

    std::fs::remove_dir_all(&dir).expect("cleanup");
}

#[test]
fn a_secret_the_guard_accepts_is_written_in_full() {
    let dir = secret_acl_scratch("accepted-write");
    let path = dir.join(MOBILE_ACCESS_TOKEN_FILE);

    write_secret_file_with(&path, "deadbeef", &|_, _| enforced()).expect("an accepted path writes");

    assert_eq!(
        std::fs::read_to_string(&path).expect("secret file written"),
        "deadbeef"
    );

    std::fs::remove_dir_all(&dir).expect("cleanup");
}

#[test]
fn an_unprotectable_directory_yields_a_per_launch_token_and_writes_nothing() {
    let dir = secret_acl_scratch("refused-dir");
    let path = dir.join("nested").join(MOBILE_ACCESS_TOKEN_FILE);

    let first = load_or_create_mobile_access_token_with(&path, &|_, subject| {
        if subject == crate::secret_path_acl::MOBILE_SECRET_DIR_SUBJECT {
            refusal(subject)
        } else {
            enforced()
        }
    });
    let second = load_or_create_mobile_access_token_with(&path, &|_, subject| {
        if subject == crate::secret_path_acl::MOBILE_SECRET_DIR_SUBJECT {
            refusal(subject)
        } else {
            enforced()
        }
    });

    // Loud but NOT fatal: the shell still gets a usable gate secret, which is
    // what keeps cave-37fxr's "a hardened host cannot boot" from recurring
    // here. It simply does not survive a restart.
    assert!(is_valid_persisted_token(&first));
    assert_ne!(first, second, "a refused directory cannot persist anything");
    assert!(
        !path.exists(),
        "a directory that cannot be made exclusive must not receive the secret"
    );

    std::fs::remove_dir_all(&dir).expect("cleanup");
}

#[test]
fn an_unprotectable_secret_file_is_neither_reused_nor_overwritten() {
    let dir = secret_acl_scratch("refused-file");
    let path = dir.join(MOBILE_ACCESS_TOKEN_FILE);
    let persisted = "a".repeat(64);
    std::fs::write(&path, &persisted).expect("seed a persisted secret");

    let token = load_or_create_mobile_access_token_with(&path, &|_, subject| {
        if subject == crate::secret_path_acl::MOBILE_SECRET_SUBJECT {
            refusal(subject)
        } else {
            enforced()
        }
    });

    assert!(is_valid_persisted_token(&token));
    assert_ne!(
        token, persisted,
        "a secret whose own path is not exclusive must not be armed as the gate secret"
    );
    assert_eq!(
        std::fs::read_to_string(&path).expect("the persisted secret is still there"),
        persisted,
        "a refusal must not destroy the operator's pairing secret; the remedy is icacls, \
         not deletion"
    );

    std::fs::remove_dir_all(&dir).expect("cleanup");
}

#[test]
fn a_waived_path_still_persists_the_secret_and_discloses_why() {
    let dir = secret_acl_scratch("waived");
    let path = dir.join(MOBILE_ACCESS_TOKEN_FILE);
    let waive = |_: &Path, _: &str| crate::secret_path_acl::Protection::Waived {
        disclosure: "SECURITY WAIVER - test".to_string(),
    };

    let first = load_or_create_mobile_access_token_with(&path, &waive);
    let second = load_or_create_mobile_access_token_with(&path, &waive);

    assert_eq!(
        first, second,
        "the waiver buys persistence back; that is the whole of what it buys"
    );
    assert_eq!(
        std::fs::read_to_string(&path).expect("secret file written"),
        first
    );

    std::fs::remove_dir_all(&dir).expect("cleanup");
}

#[test]
fn both_the_directory_and_the_secret_file_are_put_through_the_guard() {
    // `(M,DC)` on the directory is Delete-Child: a principal holding it
    // replaces the secret wholesale no matter what the file's own DACL says,
    // so guarding only one of the two is not a partial fix, it is no fix.
    let dir = secret_acl_scratch("subjects");
    let path = dir.join(MOBILE_ACCESS_TOKEN_FILE);
    let seen = std::cell::RefCell::new(Vec::new());

    let token = load_or_create_mobile_access_token_with(&path, &|guarded, subject| {
        seen.borrow_mut()
            .push((guarded.to_path_buf(), subject.to_string()));
        enforced()
    });

    assert!(is_valid_persisted_token(&token));
    let seen = seen.into_inner();
    assert!(
        seen.iter().any(|(guarded, subject)| guarded == &dir
            && subject == crate::secret_path_acl::MOBILE_SECRET_DIR_SUBJECT),
        "the directory holding the secret must be guarded: {seen:?}"
    );
    assert!(
        seen.iter().any(|(guarded, subject)| guarded == &path
            && subject == crate::secret_path_acl::MOBILE_SECRET_SUBJECT),
        "the secret file itself must be guarded: {seen:?}"
    );

    std::fs::remove_dir_all(&dir).expect("cleanup");
}

#[test]
fn a_persisted_secret_is_guarded_before_it_is_trusted() {
    // The reuse path is where an upgrading install lives: its token file was
    // written by a version that applied no access control at all, so reading
    // it without a check would carry the defect forward forever.
    let dir = secret_acl_scratch("reuse");
    let path = dir.join(MOBILE_ACCESS_TOKEN_FILE);
    let persisted = "b".repeat(64);
    std::fs::write(&path, &persisted).expect("seed a persisted secret");
    let guarded_before_read = std::cell::RefCell::new(false);

    let token = load_or_create_mobile_access_token_with(&path, &|guarded, _| {
        if guarded == path {
            *guarded_before_read.borrow_mut() = true;
        }
        enforced()
    });

    assert_eq!(token, persisted, "an exclusive secret is still reused");
    assert!(
        guarded_before_read.into_inner(),
        "the persisted secret's path must be guarded before its bytes are trusted"
    );

    std::fs::remove_dir_all(&dir).expect("cleanup");
}

// ── Who holds the dedicated port (cave-2s5q0) ────────────────────────────────
// A second copy used to reach `node`, lose the bind, and surface the raw
// EADDRINUSE error object on the startup screen. `sidecar_port_lock` stops it
// getting that far; these cover the half that says WHO, so the refusal names
// something instead of listing everything it might be.

fn build_info_response(status: &str, body: &str) -> Vec<u8> {
    format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .into_bytes()
}

#[test]
fn an_unauthenticated_cave_identifies_itself() {
    // Both a packaged copy and a `pnpm dev` server answer this way, so it is
    // the ordinary second-copy verdict rather than a dev-only one. A packaged
    // copy answers despite holding a sidecar token because `server.ts` stamps
    // the local-peer header on any direct loopback request and `src/proxy.ts`
    // lets a trusted local peer through ordinary app APIs without one.
    assert_eq!(
        classify_build_info_response(&build_info_response(
            "200 OK",
            r#"{"name":"CovenCave","version":"0.0.0","revision":"abc","identity":"dev"}"#
        )),
        PortOccupant::Cave
    );
}

#[test]
fn a_chunked_answer_is_decoded_rather_than_read_as_a_stranger() {
    let body = r#"{"name":"CovenCave"}"#;
    let response = format!(
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n{:x}\r\n{}\r\n0\r\n\r\n",
        body.len(),
        body
    );
    assert_eq!(
        classify_build_info_response(response.as_bytes()),
        PortOccupant::Cave,
        "framing is not identity"
    );
}

#[test]
fn a_gated_answer_is_its_own_verdict() {
    // Most often ANOTHER PACKAGED COVENCAVE. `trustedLocalBrowserApi` — the
    // local-peer bypass that makes a running copy answer 200 and land in
    // `Cave` — landed in #4874 on 2026-08-22, after v0.3.9 was stamped on
    // 2026-08-21, so no build in the field has it: every shipped copy answers
    // 401 here. The residual cases are a Cave reached without `server.ts` in
    // front of it, or something else gating the same path.
    //
    // Either way it must not be flattened into `Stranger`: "will not identify
    // itself" and "is another program" call for different actions, which
    // `the_gated_and_stranger_refusals_prescribe_different_actions` pins.
    for status in ["401 Unauthorized", "403 Forbidden"] {
        assert_eq!(
            classify_build_info_response(&build_info_response(
                status,
                r#"{"error":"unauthorized"}"#
            )),
            PortOccupant::Gated,
            "{status} is a refusal to identify, not a stranger"
        );
    }
}

#[test]
fn anything_else_on_the_port_is_a_stranger() {
    assert_eq!(
        classify_build_info_response(&build_info_response("200 OK", r#"{"name":"grafana"}"#)),
        PortOccupant::Stranger,
        "a 200 that is not ours belongs to somebody else"
    );
    assert_eq!(
        classify_build_info_response(&build_info_response("200 OK", "<html>hello</html>")),
        PortOccupant::Stranger,
        "a 200 that is not JSON belongs to somebody else"
    );
    assert_eq!(
        classify_build_info_response(&build_info_response("500 Internal Server Error", "{}")),
        PortOccupant::Stranger
    );
    assert_eq!(
        classify_build_info_response(b"not http at all"),
        PortOccupant::Stranger,
        "something listening that does not speak HTTP still holds the port"
    );
    assert_eq!(
        classify_build_info_response(b""),
        PortOccupant::Stranger,
        "an accepted connection that says nothing is not a free port"
    );
}

#[test]
fn a_port_nobody_is_listening_on_is_free() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind to borrow a port");
    let port = listener.local_addr().expect("borrowed address").port();
    drop(listener);

    assert_eq!(
        classify_port_occupant(port),
        PortOccupant::Free,
        "a refused connection is the only thing that means free"
    );
}

#[test]
fn a_silent_listener_holds_the_port_even_though_it_never_answers() {
    // The dev classifier (scripts/dev-port-owner.mjs) calls this case "free" so
    // the caller's own bind produces the real error. Here that "real error" is
    // the node crash this whole change exists to stop surfacing, so a
    // completed connection is never downgraded.
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind silent fixture");
    let port = listener.local_addr().expect("fixture address").port();
    let accepted = std::thread::spawn(move || {
        let _ = listener.accept();
    });

    assert_eq!(classify_port_occupant(port), PortOccupant::Stranger);
    let _ = accepted.join();
}

#[test]
fn port_conflicts_offer_packaged_app_recovery_without_development_commands() {
    for occupant in [PortOccupant::Cave, PortOccupant::Gated, PortOccupant::Stranger] {
        let message = port_conflict_message(3020, &occupant);
        assert!(!message.contains("pnpm"), "packaged recovery must not require development tooling: {message}");
        assert!(message.contains("3020"));
        assert!(message.contains(sidecar_ports::CAVE_PORT_ENV));
    }
}

#[test]
fn every_refusal_offers_the_documented_way_to_run_a_second_copy() {
    // COVEN_CAVE_PORT is why the claim is keyed on the port rather than on the
    // app. A message that forgot to mention it would leave "quit the other
    // one" as the only move, which is not what the port contract promises.
    let occupied = [
        PortOccupant::Cave,
        PortOccupant::Gated,
        PortOccupant::Stranger,
    ];
    for occupant in &occupied {
        let message = port_conflict_message(3020, occupant);
        assert!(
            message.contains(sidecar_ports::CAVE_PORT_ENV),
            "{occupant:?} refusal must name the escape hatch: {message}"
        );
        assert!(
            message.contains("3020"),
            "{occupant:?} refusal must name the port"
        );
    }

    // The squatter let go before we could ask who it was; there is nothing to
    // work around, so re-launching is the whole instruction.
    let vanished = port_conflict_message(3020, &PortOccupant::Free);
    assert!(vanished.contains("Re-launch"), "{vanished}");
}

#[test]
fn the_gated_and_stranger_refusals_prescribe_different_actions() {
    // `a_gated_answer_is_its_own_verdict` keeps the two CLASSIFICATIONS apart
    // and cites the different actions they call for as the reason for the
    // split. Nothing kept the two MESSAGES apart, and they drifted to a
    // word-for-word identical instruction while that justification stood.
    //
    // Compare the INSTRUCTION paragraph, not the whole message. Both open
    // with a diagnosis that has always differed, so a whole-message
    // comparison passes on that alone — it would have passed throughout the
    // drift this pins. The shared `second_copy_hint()` is stripped for the
    // same reason in reverse: it is boilerplate both must carry, so leaving
    // it in only adds identical text to both sides.
    let hint = second_copy_hint();
    let instruction = |occupant: &PortOccupant| {
        let message = port_conflict_message(3020, occupant);
        let (_diagnosis, tail) = message.split_once("\n\n").unwrap_or_else(|| {
            panic!("{occupant:?} refusal must separate diagnosis from instruction: {message}")
        });
        tail.strip_suffix(hint.as_str())
            .unwrap_or_else(|| {
                panic!("{occupant:?} refusal must end with the second-copy hint: {message}")
            })
            .trim()
            .to_string()
    };

    let gated = instruction(&PortOccupant::Gated);
    let stranger = instruction(&PortOccupant::Stranger);
    assert!(!gated.is_empty(), "Gated must instruct the operator");
    assert!(!stranger.is_empty(), "Stranger must instruct the operator");
    assert_ne!(
        gated, stranger,
        "a refusal that will not identify itself is most often another CovenCave — telling the \
         operator to quit it is not the same move as telling them to switch to it"
    );

    // `assert_ne!` alone permits the very drift it names. Rewrite Gated's
    // instruction to Stranger's ("quit it") with one trailing word changed and
    // the two stay unequal, so this test passes while the distinction it exists
    // to protect is gone. Pin the action each one prescribes, not merely that
    // they differ.
    assert!(
        gated.contains("Switch to it"),
        "Gated is most often another CovenCave, which the operator can switch to: {gated}"
    );
    // The phrase, not the bare word: a Stranger instruction may legitimately
    // say "switch to a free port", which is advice about us rather than about
    // the occupant. What it must never do is offer switching TO the occupant.
    assert!(
        !stranger.contains("Switch to it"),
        "a Stranger is not ours and never can be; its instruction must be to quit it: {stranger}"
    );
}

#[test]
fn a_lost_claim_names_the_copy_that_won_it() {
    let named = already_running_message(3020, Some(4242));
    assert!(named.contains("process 4242"), "{named}");
    assert!(named.contains(sidecar_ports::CAVE_PORT_ENV), "{named}");

    // The lock is what proves a live owner; the pid is a courtesy the owner
    // record may not be able to supply.
    let anonymous = already_running_message(3020, None);
    assert!(anonymous.contains("already running"), "{anonymous}");
    assert!(!anonymous.contains("process"), "{anonymous}");
}

#[test]
fn the_windows_dialog_file_is_wholly_crlf_whatever_the_message_arrives_as() {
    // The Windows arm of `show_startup_dialog` sits behind
    // `#[cfg(target_os = "windows")]`, and routine PR CI compiles src-tauri on
    // ubuntu-latest only (.github/workflows/ci.yml, job "Frontend build"), so
    // that block is not type-checked until a release tag builds on
    // windows-latest. `windows_dialog_file_text` was lifted out of it so the
    // one part that is pure text is verified on every platform, every PR.
    let lf = windows_dialog_file_text("CovenCave", "one\n\ntwo");
    assert_eq!(lf, "CovenCave\r\n\r\none\r\n\r\ntwo");

    assert_eq!(
        windows_dialog_file_text("CovenCave", "one\r\n\r\ntwo"),
        lf,
        "a message that already carries CRLF must not come out as CR CR LF"
    );
    assert_eq!(
        windows_dialog_file_text("CovenCave", "one\rtwo"),
        "CovenCave\r\n\r\none\r\ntwo",
        "a lone CR is a break classic Notepad also drops, so it converts too"
    );

    // The real payload: no bare LF may survive, or classic Notepad shows the
    // whole refusal as one run-on paragraph.
    let real = windows_dialog_file_text("CovenCave", &already_running_message(3020, Some(4242)));
    assert!(
        !real.replace("\r\n", "").contains('\n'),
        "every line break must be CRLF: {real:?}"
    );

    // The case the lone-CR pass exists for, and it is reachable rather than
    // theoretical: `SidecarStartError::failed` splices the bounded node output
    // tail into the message verbatim, and node tooling emits \r-terminated
    // progress lines. `already_running_message` above can never carry one, so
    // it does not exercise this.
    let tail = windows_dialog_file_text(
        "CovenCave failed to start",
        "Sidecar (node v22) failed on port 3020.\n\nBounded sidecar output tail:\nProgress: 12%\rProgress: 47%\rdone\n",
    );
    let stripped = tail.replace("\r\n", "");
    assert!(
        !stripped.contains('\n') && !stripped.contains('\r'),
        "a spliced node tail must come out wholly CRLF, carrying no lone CR: {tail:?}"
    );
}

#[test]
fn a_hostile_chunk_header_is_an_error_rather_than_a_panic() {
    // `decode_chunked_body` used to be reachable only after our own sidecar had
    // logged its ready line. The build-info probe now feeds it bytes from
    // whoever holds the port, on every launch — so an attacker-shaped chunk
    // size must not wrap the trailer arithmetic. `FFFFFFFFFFFFFFFF` made
    // `size + 2` wrap to 1 in a release build, which passed the length test and
    // then panicked slicing `[usize::MAX..1]`.
    //
    // A panic here is worse than a wrong verdict: it unwinds the Windows
    // startup worker, leaves SidecarStartupControl.running stuck true, and
    // deadens the Retry button for the life of the process.
    for size_hex in ["FFFFFFFFFFFFFFFF", "FFFFFFFFFFFFFFFE", "fffffffffffffff0"] {
        let hostile =
            format!("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{size_hex}\r\nx");
        assert_eq!(
            classify_build_info_response(hostile.as_bytes()),
            PortOccupant::Stranger,
            "chunk size {size_hex} must classify, not crash"
        );
    }

    // The ordinary truncation case still reports itself as one.
    let truncated = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n20\r\n{}\r\n0\r\n\r\n";
    assert!(validate_readiness_response(truncated)
        .expect_err("truncated chunks must fail")
        .contains("truncated chunk"));
}

#[test]
fn a_bind_conflict_is_recognised_by_its_line_not_by_a_stray_token() {
    // The predicate picks the message that tells someone to go quit a program,
    // so a loose substring would let one stray token in a dependency's log
    // rewrite the diagnosis and discard the real evidence.
    assert!(tail_reports_bind_conflict(
        "Error: listen EADDRINUSE: address already in use 127.0.0.1:3020"
    ));
    assert!(tail_reports_bind_conflict(
        "> Port 3020 on 127.0.0.1 is already in use (EADDRINUSE); CovenCave cannot serve here."
    ));
    assert!(
        !tail_reports_bind_conflict("retrying upstream fetch after EADDRINUSE from a peer socket"),
        "a mention is not a failure to bind"
    );
    assert!(!tail_reports_bind_conflict("(no output captured)"));
}

#[test]
fn a_trickling_occupant_cannot_stall_startup() {
    // set_read_timeout bounds each read, not the total, and Read::take bounds
    // bytes rather than time — so a peer that emits one byte inside every
    // timeout window used to hold the probe for as long as it liked. Startup
    // has no cancellation checkpoint inside the probe, so that froze the
    // Windows startup screen outright.
    use std::io::Write;
    use std::sync::atomic::{AtomicBool, Ordering};

    let listener = TcpListener::bind("127.0.0.1:0").expect("bind trickle fixture");
    let port = listener.local_addr().expect("fixture address").port();
    let stop = Arc::new(AtomicBool::new(false));
    let trickling = Arc::clone(&stop);
    let server = std::thread::spawn(move || {
        let Ok((mut stream, _)) = listener.accept() else {
            return;
        };
        // Never a complete response, never a close.
        while !trickling.load(Ordering::Relaxed) {
            if stream.write_all(b"x").is_err() {
                return;
            }
            let _ = stream.flush();
            std::thread::sleep(Duration::from_millis(100));
        }
    });

    let started = Instant::now();
    let verdict = classify_port_occupant(port);
    let elapsed = started.elapsed();
    stop.store(true, Ordering::Relaxed);
    let _ = server.join();

    assert_eq!(verdict, PortOccupant::Stranger);
    assert!(
        // Generous on purpose: the regression this detects takes HOURS, so a
        // wide bound costs nothing and a tight one flakes on a loaded runner.
        elapsed < Duration::from_secs(30),
        "the probe must give up on its own budget, took {elapsed:?}"
    );
}

#[test]
fn a_stalled_sidecar_cannot_hold_the_readiness_wait_past_its_deadline() {
    // The readiness handshake had the same unbounded-read shape as the occupant
    // probe, and it mattered more: `wait_for_sidecar_ready` checks its deadline
    // only BETWEEN handshake attempts and never polls `should_cancel` inside
    // one, so a sidecar that stalled mid-response held the startup worker past
    // its whole 60/90s budget. The worker never reaching `finish()` pins
    // `running` true, which deadens Retry for the life of the process.
    use std::io::Write;
    use std::sync::atomic::{AtomicBool, Ordering};

    let listener = TcpListener::bind("127.0.0.1:0").expect("bind stalled fixture");
    let port = listener.local_addr().expect("fixture address").port();
    let output = Arc::new(Mutex::new(SidecarOutputTail::default()));
    output
        .lock()
        .expect("output tail")
        .push(format!("> Ready on http://127.0.0.1:{}\n", port).as_bytes());

    let stop = Arc::new(AtomicBool::new(false));
    let stalling = Arc::clone(&stop);
    // The wait makes one connection per handshake attempt, so the fixture has
    // to keep accepting — but a blocking `accept()` after the last one would
    // never return and `join()` below would hang forever. Poll instead.
    listener
        .set_nonblocking(true)
        .expect("pollable stalled fixture");
    let server = std::thread::spawn(move || {
        while !stalling.load(Ordering::Relaxed) {
            let Ok((mut stream, _)) = listener.accept() else {
                std::thread::sleep(Duration::from_millis(20));
                continue;
            };
            // An accepted stream can inherit the listener's mode.
            let _ = stream.set_nonblocking(false);
            // Headers that never end, one byte at a time.
            while !stalling.load(Ordering::Relaxed) {
                if stream.write_all(b"H").is_err() {
                    break;
                }
                let _ = stream.flush();
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    });

    let started = Instant::now();
    let result = wait_for_sidecar_ready(
        port,
        "test-token",
        &output,
        Duration::from_secs(3),
        || false,
        || false,
    );
    let elapsed = started.elapsed();
    stop.store(true, Ordering::Relaxed);
    let _ = server.join();

    assert!(
        matches!(
            result,
            PortWaitResult::Refused(_) | PortWaitResult::TimedOut
        ),
        "a sidecar that never completes a response is not ready"
    );
    assert!(
        // Same reasoning as the sibling above: reverting the fix costs ~55
        // minutes here, so 45s separates regression from load noise by ~70x.
        elapsed < Duration::from_secs(45),
        "the wait must honour its own deadline, took {elapsed:?}"
    );
}

#[test]
fn unused_startup_control_does_not_claim_service_startup() {
    let control = SidecarStartupControl::new();
    let initial = control.status().expect("initial native snapshot");
    assert_eq!(
        initial.phase, "idle",
        "a dev server never starts the native worker"
    );
    assert!(!initial.can_retry);
    assert!(!initial.can_cancel);
    assert!(!control.is_running());
    control.begin().expect("packaged startup admits its worker");
    control
        .set_status(SidecarStartupStatus::preparing())
        .unwrap();
    assert_eq!(control.status().unwrap().phase, "preparing");
    control.finish();
}

#[test]
fn preparation_errors_give_accurate_packaged_recovery() {
    let message = insufficient_runtime_space_message(64_000_000, 128_000_000);
    assert!(message.contains("64 MB available"), "{message}");
    assert!(message.contains("128 MB required"), "{message}");
    assert!(!message.contains("bytes"));
    let packaged = missing_node_message(true);
    assert!(packaged.contains("Reinstall"), "{packaged}");
    assert!(!packaged.contains("Install Node.js"));
    assert!(missing_node_message(false).contains("Install Node.js"));
}

#[test]
fn capacity_guidance_rounds_available_down_and_required_up() {
    assert_eq!(insufficient_runtime_space_message(999_999, 1_000_001),
        "There is not enough free space to prepare CovenCave: less than 1 MB available, 2 MB required. Free some space and try again.");
    let maximum = insufficient_runtime_space_message(0, u64::MAX);
    assert!(maximum.contains("18446744073710 MB required"), "{maximum}");
}

// Windows normal quit closes the sidecar's private stdin pipe before the Job
// fallback (#6209). The test binary re-executes itself as the stand-in child so
// the contract is exercised without PowerShell start-up latency eating the
// drain window.
#[cfg(target_os = "windows")]
const WINDOWS_PIPE_FIXTURE_MARKER_ENV: &str = "CAVE_LIFECYCLE_PIPE_FIXTURE_MARKER";
#[cfg(target_os = "windows")]
const WINDOWS_PIPE_FIXTURE_IGNORE_EOF_ENV: &str = "CAVE_LIFECYCLE_PIPE_FIXTURE_IGNORE_EOF";

#[cfg(target_os = "windows")]
#[test]
fn windows_private_pipe_fixture() {
    // Only the re-executed child acts; an ordinary test run returns at once.
    let Some(marker) = std::env::var_os(WINDOWS_PIPE_FIXTURE_MARKER_ENV) else {
        return;
    };
    if std::env::var_os(WINDOWS_PIPE_FIXTURE_IGNORE_EOF_ENV).is_some() {
        thread::sleep(Duration::from_secs(30));
        return;
    }
    let mut drained = Vec::new();
    let _ = std::io::Read::read_to_end(&mut std::io::stdin(), &mut drained);
    std::fs::write(marker, b"eof").expect("write pipe fixture marker");
}

#[cfg(target_os = "windows")]
fn spawn_windows_pipe_fixture(
    marker: &Path,
    ignore_eof: bool,
) -> (Child, windows_process_job::ProcessJob) {
    let mut command = Command::new(std::env::current_exe().expect("current test executable"));
    command
        .args([
            "--exact",
            "app_lifecycle_tests::windows_private_pipe_fixture",
            "--test-threads=1",
        ])
        .env(WINDOWS_PIPE_FIXTURE_MARKER_ENV, marker)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if ignore_eof {
        command.env(WINDOWS_PIPE_FIXTURE_IGNORE_EOF_ENV, "1");
    }
    // The same configuration the packaged launcher receives.
    configure_windows_sidecar_parent_watchdog(&mut command);
    let child = command.spawn().expect("spawn windows pipe fixture");
    let job = windows_process_job::ProcessJob::new().expect("create fixture process job");
    job.assign_child(&child).expect("assign fixture to process job");
    (child, job)
}

#[cfg(target_os = "windows")]
fn windows_pipe_fixture_marker(name: &str) -> PathBuf {
    let marker = std::env::temp_dir().join(format!("cave-pipe-{name}-{}.marker", std::process::id()));
    let _ = std::fs::remove_file(&marker);
    marker
}

#[cfg(target_os = "windows")]
fn wait_for_windows_pid_exit(pid: u32, timeout: Duration) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE};

    let process = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
    if process.is_null() {
        return true;
    }
    let timeout_ms = timeout.as_millis().min(u32::MAX as u128) as u32;
    let result = unsafe { WaitForSingleObject(process, timeout_ms) };
    unsafe { CloseHandle(process) };
    result == WAIT_OBJECT_0
}

#[cfg(target_os = "windows")]
#[test]
fn windows_normal_quit_requests_drain_over_the_private_pipe_before_the_job_fallback() {
    let marker = windows_pipe_fixture_marker("drain");
    let (child, job) = spawn_windows_pipe_fixture(&marker, false);
    let pid = child.id();

    let started = Instant::now();
    stop_sidecar_child(SidecarProcess::from_gated(child, job)).expect("normal stop succeeds");
    let elapsed = started.elapsed();

    assert!(wait_for_windows_pid_exit(pid, Duration::from_secs(3)));
    assert_eq!(
        std::fs::read(&marker).expect("the child saw EOF and finished its own cleanup"),
        b"eof",
        "the child exited on the pipe, not on the Job"
    );
    assert!(
        elapsed < WINDOWS_SIDECAR_DRAIN_WINDOW,
        "a drained child returns before the fallback window ends: {elapsed:?}"
    );
    let _ = std::fs::remove_file(&marker);
}

#[cfg(target_os = "windows")]
#[test]
fn windows_normal_quit_keeps_the_job_fallback_when_the_child_ignores_eof() {
    let marker = windows_pipe_fixture_marker("ignore");
    let (child, job) = spawn_windows_pipe_fixture(&marker, true);
    let pid = child.id();

    let started = Instant::now();
    stop_sidecar_child(SidecarProcess::from_gated(child, job)).expect("fallback stop succeeds");
    let elapsed = started.elapsed();

    assert!(
        elapsed >= WINDOWS_SIDECAR_DRAIN_WINDOW && elapsed < Duration::from_millis(1_000),
        "the fallback fires at the end of the bounded window, within the close deadline: {elapsed:?}"
    );
    assert!(wait_for_windows_pid_exit(pid, Duration::from_secs(3)));
    assert!(!marker.exists(), "a Job-terminated child never ran its own cleanup");
}

#[cfg(target_os = "windows")]
#[test]
fn windows_startup_failure_terminates_immediately_without_a_drain_window() {
    let marker = windows_pipe_fixture_marker("startup-failure");
    let (child, job) = spawn_windows_pipe_fixture(&marker, true);
    let pid = child.id();
    let slot = Arc::new(Mutex::new(Some(SidecarProcess::from_gated(child, job))));
    let state = SidecarState(Arc::clone(&slot));

    let started = Instant::now();
    state
        .stop_after_startup_attempt()
        .expect("startup-failure stop succeeds");

    assert!(
        started.elapsed() < Duration::from_millis(300),
        "a failed start is not a quit and offers no drain window"
    );
    assert!(slot.lock().expect("sidecar slot").is_none());
    assert!(wait_for_windows_pid_exit(pid, Duration::from_secs(3)));
    assert!(!marker.exists());
}
