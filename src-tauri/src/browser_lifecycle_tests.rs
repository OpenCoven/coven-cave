use super::{
    advance_scope_barrier, browser_bounds_within_client, effective_browser_intent,
    native_browser_label, native_browser_owner_prefix, offscreen_browser_creation_bounds,
    offscreen_browser_position, record_bounds_intent, record_navigation_intent,
    record_scope_intent, record_visibility_intent, register_browser_owner,
    remove_browser_owner_resources, BrowserBounds, BrowserBoundsIntent, BrowserEventTracker,
    BrowserLifecycleInner, BrowserScopeAction, BrowserVisibility, BrowserWorkerSignal,
    EnvironmentCallbackTimeoutAction, EnvironmentCallbackTimeoutRetryState, Url,
    MAX_TRACKED_BROWSER_URLS, USER_NAVIGATION_MARKER_TTL,
};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const LABEL: &str = "cave-browser-main-tab-home";

fn bounds(sequence: u64) -> BrowserBoundsIntent {
    BrowserBoundsIntent {
        sequence,
        x: 100.0,
        y: 50.0,
        w: 800.0,
        h: 600.0,
    }
}

#[test]
fn native_browser_labels_are_isolated_by_main_window() {
    let client_label = "cave-browser-main-tab-home";
    let primary = native_browser_label("main", client_label);
    let secondary = native_browser_label("main-2", client_label);

    assert_ne!(primary, secondary);
    assert!(primary.starts_with(&native_browser_owner_prefix("main")));
    assert!(secondary.starts_with(&native_browser_owner_prefix("main-2")));
    assert!(!secondary.starts_with(&native_browser_owner_prefix("main")));
}

#[test]
fn browser_owner_registration_rejects_cross_window_reassignment() {
    let mut lifecycle = BrowserLifecycleInner::default();
    let native_label = native_browser_label("main", LABEL);
    register_browser_owner(&mut lifecycle, &native_label, "main", LABEL)
        .expect("initial owner registration");
    register_browser_owner(&mut lifecycle, &native_label, "main", LABEL)
        .expect("idempotent owner registration");

    let error = register_browser_owner(&mut lifecycle, &native_label, "main-2", LABEL)
        .expect_err("native labels cannot be reassigned across windows");
    assert!(error.contains("already owned"));
}

#[test]
fn removing_a_main_window_retires_only_its_browser_lifecycle_state() {
    let mut lifecycle = BrowserLifecycleInner::default();
    let primary = native_browser_label("main", LABEL);
    let secondary = native_browser_label("main-2", LABEL);
    let secondary_orphan = format!("{}orphan", native_browser_owner_prefix("main-2"));
    register_browser_owner(&mut lifecycle, &primary, "main", LABEL).expect("primary owner");
    register_browser_owner(&mut lifecycle, &secondary, "main-2", LABEL).expect("secondary owner");
    assert!(record_navigation_intent(
        &mut lifecycle,
        &primary,
        40,
        "https://primary.example".to_string(),
        None,
        bounds(40),
    ));
    assert!(record_navigation_intent(
        &mut lifecycle,
        &secondary,
        90,
        "https://secondary.example".to_string(),
        None,
        bounds(90),
    ));
    assert!(advance_scope_barrier(
        &mut lifecycle,
        &native_browser_owner_prefix("main-2"),
        91,
        BrowserScopeAction::Hide,
        None,
    ));
    lifecycle
        .worker_locks
        .insert(secondary.clone(), Arc::new(Mutex::new(())));
    lifecycle
        .worker_signals
        .insert(secondary.clone(), Arc::new(BrowserWorkerSignal::default()));
    lifecycle.event_trackers.insert(
        secondary_orphan.clone(),
        Arc::new(Mutex::new(BrowserEventTracker::default())),
    );

    assert_eq!(
        remove_browser_owner_resources(&mut lifecycle, "main-2"),
        vec![secondary.clone(), secondary_orphan],
    );
    assert!(lifecycle.owners.contains_key(&primary));
    assert!(lifecycle.labels.contains_key(&primary));
    assert!(!lifecycle.owners.contains_key(&secondary));
    assert!(!lifecycle.labels.contains_key(&secondary));
    for remaining_labels in [
        lifecycle.worker_locks.keys().collect::<Vec<_>>(),
        lifecycle.worker_signals.keys().collect::<Vec<_>>(),
        lifecycle.event_trackers.keys().collect::<Vec<_>>(),
    ] {
        assert!(remaining_labels
            .into_iter()
            .all(|label| !label.starts_with(&native_browser_owner_prefix("main-2"))));
    }
    assert!(lifecycle
        .scope_barriers
        .keys()
        .all(|prefix| !prefix.starts_with(&native_browser_owner_prefix("main-2"))));

    let error = register_browser_owner(&mut lifecycle, &secondary, "main-2", LABEL)
        .expect_err("a late command cannot repopulate a retired browser owner");
    assert!(error.contains("was retired"));
}

fn navigate(lifecycle: &mut BrowserLifecycleInner, sequence: u64, url: &str) -> bool {
    record_navigation_intent(
        lifecycle,
        LABEL,
        sequence,
        url.to_string(),
        None,
        bounds(sequence),
    )
}

#[test]
fn newest_navigation_wins_even_when_workers_would_finish_out_of_order() {
    let mut lifecycle = BrowserLifecycleInner::default();
    assert!(navigate(&mut lifecycle, 20, "https://docs.opencoven.ai"));
    assert!(navigate(
        &mut lifecycle,
        22,
        "https://github.com/OpenCoven/coven-cave",
    ));
    assert!(!navigate(&mut lifecycle, 21, "https://pod.opencoven.ai"));

    let effective = effective_browser_intent(&lifecycle, LABEL).expect("effective intent");
    assert_eq!(
        effective.navigation.expect("navigation").url,
        "https://github.com/OpenCoven/coven-cave",
    );
    assert_eq!(effective.visibility, BrowserVisibility::Visible);
}

#[test]
fn navigate_then_hide_keeps_loading_intent_but_never_exposes_input_layer() {
    let mut lifecycle = BrowserLifecycleInner::default();
    assert!(navigate(&mut lifecycle, 20, "https://docs.opencoven.ai"));
    assert!(record_visibility_intent(
        &mut lifecycle,
        LABEL,
        21,
        BrowserVisibility::Hidden,
    ));

    let effective = effective_browser_intent(&lifecycle, LABEL).expect("effective intent");
    assert_eq!(effective.visibility, BrowserVisibility::Hidden);
    assert_eq!(
        effective
            .navigation
            .expect("hidden navigation retained")
            .url,
        "https://docs.opencoven.ai",
    );
}

#[test]
fn close_during_creation_cannot_be_resurrected_by_late_bounds() {
    let mut lifecycle = BrowserLifecycleInner::default();
    assert!(navigate(&mut lifecycle, 20, "https://docs.opencoven.ai"));
    assert!(record_visibility_intent(
        &mut lifecycle,
        LABEL,
        21,
        BrowserVisibility::Closed,
    ));
    assert!(!record_bounds_intent(&mut lifecycle, LABEL, bounds(22)));

    let effective = effective_browser_intent(&lifecycle, LABEL).expect("effective intent");
    assert_eq!(effective.visibility, BrowserVisibility::Closed);
    assert!(effective.navigation.is_none());
}

#[test]
fn pane_barrier_rejects_late_worker_and_allows_new_navigation() {
    let mut lifecycle = BrowserLifecycleInner::default();
    assert!(navigate(&mut lifecycle, 20, "https://docs.opencoven.ai"));
    assert!(advance_scope_barrier(
        &mut lifecycle,
        "cave-browser-main-tab-",
        40,
        BrowserScopeAction::Hide,
        None,
    ));
    assert!(!navigate(&mut lifecycle, 39, "https://pod.opencoven.ai",));
    assert_eq!(
        effective_browser_intent(&lifecycle, LABEL)
            .expect("hidden effective intent")
            .visibility,
        BrowserVisibility::Hidden,
    );
    assert!(navigate(
        &mut lifecycle,
        41,
        "https://github.com/OpenCoven/coven-cave",
    ));
    assert_eq!(
        effective_browser_intent(&lifecycle, LABEL)
            .expect("reactivated effective intent")
            .visibility,
        BrowserVisibility::Visible,
    );
}

#[test]
fn delayed_scope_hide_cannot_override_newer_visible_label_intent() {
    let mut lifecycle = BrowserLifecycleInner::default();
    assert!(navigate(
        &mut lifecycle,
        101,
        "https://github.com/OpenCoven/coven-cave",
    ));
    assert!(record_scope_intent(
        &mut lifecycle,
        "cave-browser-main-tab-",
        100,
        BrowserScopeAction::Hide,
        None,
        [LABEL.to_string()],
    ));
    assert_eq!(
        effective_browser_intent(&lifecycle, LABEL)
            .expect("effective intent")
            .visibility,
        BrowserVisibility::Visible,
    );
}

#[test]
fn close_all_requires_a_new_navigation_before_bounds_can_reopen() {
    let mut lifecycle = BrowserLifecycleInner::default();
    assert!(navigate(&mut lifecycle, 20, "https://docs.opencoven.ai"));
    assert!(record_scope_intent(
        &mut lifecycle,
        "cave-browser-main-tab-",
        21,
        BrowserScopeAction::Close,
        None,
        [LABEL.to_string()],
    ));
    assert!(!record_bounds_intent(&mut lifecycle, LABEL, bounds(22)));
    let effective = effective_browser_intent(&lifecycle, LABEL).expect("effective intent");
    assert_eq!(effective.visibility, BrowserVisibility::Closed);
    assert!(effective.navigation.is_none());
    assert!(navigate(
        &mut lifecycle,
        23,
        "https://github.com/OpenCoven/coven-cave",
    ));
    assert_eq!(
        effective_browser_intent(&lifecycle, LABEL)
            .expect("reopened intent")
            .visibility,
        BrowserVisibility::Visible,
    );
}

#[test]
fn native_event_generations_distinguish_old_completion_from_new_redirect() {
    let mut tracker = BrowserEventTracker::default();
    let docs = Url::parse("https://docs.opencoven.ai").expect("docs URL");
    let github = Url::parse("https://github.com/OpenCoven/coven-cave").expect("github URL");
    tracker.expect_navigation(20, docs.as_str());
    assert_eq!(tracker.observe_navigation(&docs), 20);
    tracker.expect_navigation(21, github.as_str());
    assert_eq!(
        tracker.sequence_for_event(&docs, false, true),
        20,
        "old finish keeps its old generation"
    );
    assert_eq!(tracker.observe_navigation(&github), 21);

    let invite = Url::parse("https://discord.gg/opencoven").expect("invite URL");
    let redirect = Url::parse("https://discord.com/invite/opencoven").expect("redirect URL");
    tracker.expect_navigation(22, invite.as_str());
    assert_eq!(tracker.observe_navigation(&invite), 22);
    assert_eq!(tracker.observe_navigation(&redirect), 22);
    assert_eq!(tracker.sequence_for_event(&redirect, false, true), 22);

    let late_redirect =
        Url::parse("https://docs.opencoven.ai/late-redirect").expect("late redirect URL");
    assert_eq!(
        tracker.observe_navigation(&late_redirect),
        0,
        "an unknown redirect after the newest finish is not stamped as newest"
    );
    assert_eq!(
        tracker.sequence_for_event(&late_redirect, true, false),
        23,
        "once that page is on screen it is the newest one"
    );
    assert_eq!(tracker.sequence_for_event(&late_redirect, false, true), 23);

    let user_target = Url::parse("https://discord.com/channels/@me").expect("user target URL");
    assert_eq!(tracker.begin_user_navigation(&user_target, false), 24);
    assert_eq!(tracker.observe_navigation(&user_target), 24);
    assert_eq!(tracker.sequence_for_event(&user_target, true, false), 24);
    assert_eq!(tracker.sequence_for_event(&user_target, false, true), 24);

    tracker.expect_navigation(30, docs.as_str());
    assert_eq!(
        tracker.begin_user_navigation(&user_target, false),
        0,
        "a child report cannot supersede a pending main-renderer navigation"
    );
    assert_eq!(tracker.observe_navigation(&docs), 30);
}

#[test]
fn revisited_url_does_not_claim_pending_generation_until_navigation_starts() {
    let mut tracker = BrowserEventTracker::default();
    let first = Url::parse("https://docs.opencoven.ai").expect("first URL");
    let second = Url::parse("https://github.com/OpenCoven/coven-cave").expect("second URL");

    tracker.expect_navigation(20, first.as_str());
    assert_eq!(tracker.observe_navigation(&first), 20);
    assert_eq!(tracker.sequence_for_event(&first, false, true), 20);
    tracker.expect_navigation(21, second.as_str());
    assert_eq!(tracker.observe_navigation(&second), 21);
    assert_eq!(tracker.sequence_for_event(&second, false, true), 21);

    tracker.expect_navigation(22, first.as_str());
    assert_eq!(
        tracker.sequence_for_event(&first, false, false),
        20,
        "a delayed old title keeps the first visit's generation"
    );
    assert_eq!(
        tracker.sequence_for_event(&first, false, true),
        20,
        "a delayed old finish cannot activate the pending revisit"
    );
    assert_eq!(tracker.pending.as_ref().map(|pending| pending.0), Some(22));
    assert_eq!(tracker.sequence_for_event(&first, true, false), 22);
    assert_eq!(tracker.sequence_for_event(&first, false, true), 22);
}

#[test]
fn user_marker_is_destination_bound_expires_and_url_history_is_bounded() {
    let mut tracker = BrowserEventTracker::default();
    let current = Url::parse("https://docs.opencoven.ai").expect("current URL");
    let target = Url::parse("https://docs.opencoven.ai/search?q=coven").expect("target URL");
    let unrelated = Url::parse("https://pod.opencoven.ai/late").expect("unrelated URL");
    tracker.expect_navigation(40, current.as_str());
    assert_eq!(tracker.observe_navigation(&current), 40);
    assert_eq!(tracker.sequence_for_event(&current, false, true), 40);

    assert_eq!(tracker.begin_user_navigation(&target, false), 41);
    assert_eq!(
        tracker.observe_navigation(&unrelated),
        0,
        "an unrelated late redirect cannot consume a destination-bound marker"
    );
    assert_eq!(tracker.observe_navigation(&target), 41);
    assert_eq!(tracker.sequence_for_event(&target, false, true), 41);

    assert_eq!(tracker.begin_user_navigation(&unrelated, false), 42);
    tracker
        .pending_user_navigation
        .as_mut()
        .expect("pending user marker")
        .started = Instant::now() - USER_NAVIGATION_MARKER_TTL - Duration::from_millis(1);
    let expired_target = unrelated.clone();
    assert_eq!(tracker.observe_navigation(&expired_target), 0);

    for index in 0..(MAX_TRACKED_BROWSER_URLS * 3) {
        tracker.remember_sequence(format!("https://example.com/{index}"), 41);
    }
    assert!(tracker.sequence_by_url.len() <= MAX_TRACKED_BROWSER_URLS);
    assert_eq!(
        tracker
            .sequence_by_url
            .get(&BrowserEventTracker::normalized_url(target.as_str())),
        Some(&41),
        "pruning retains the active URL generation"
    );
}

#[test]
fn a_page_that_moves_itself_becomes_the_current_page() {
    let mut tracker = BrowserEventTracker::default();
    let first = Url::parse("https://example.com/start").expect("first URL");
    let moved = Url::parse("https://example.org/landed").expect("moved URL");
    tracker.expect_navigation(10, first.as_str());
    assert_eq!(tracker.sequence_for_event(&first, true, false), 10);
    assert_eq!(tracker.sequence_for_event(&first, false, true), 10);

    // `location.href = …` after the load finished.
    assert_eq!(tracker.observe_navigation(&moved), 0);
    assert_eq!(tracker.sequence_for_event(&moved, true, false), 11);
    assert_eq!(tracker.sequence_for_event(&moved, false, true), 11);
    // And back again: a page seen before must not keep its old generation.
    assert_eq!(tracker.sequence_for_event(&first, true, false), 12);
    assert_eq!(tracker.sequence_for_event(&first, false, true), 12);

    // A move without a load keeps the generation of the page it happened in.
    let within = Url::parse("https://example.com/start/next?tab=2").expect("in-page URL");
    assert_eq!(tracker.sequence_for_report(&within), 12);
    assert_eq!(tracker.sequence_for_title(&within), Some(12));
    assert_eq!(tracker.sequence_for_title(&moved), None, "not the page on screen");
    let elsewhere = Url::parse("https://example.net/").expect("other URL");
    assert_eq!(tracker.sequence_for_report(&elsewhere), 0);
}

#[test]
fn a_page_cannot_speak_for_a_site_that_has_not_arrived() {
    let mut tracker = BrowserEventTracker::default();
    let here = Url::parse("https://hostile.example/").expect("page URL");
    let bank = Url::parse("https://bank.example/").expect("other site URL");
    tracker.expect_navigation(10, here.as_str());
    assert_eq!(tracker.sequence_for_event(&here, true, true), 10);

    // The page announces a move to another site and starts it. Until that site
    // answers, the web view names it while this page is still on screen.
    tracker.begin_user_navigation(&bank, false);
    assert_eq!(tracker.observe_navigation(&bank), 11);
    assert_eq!(tracker.sequence_for_title(&bank), None);
    assert_eq!(tracker.sequence_for_report(&bank), 0);

    // Once it is on screen it speaks for itself.
    assert_eq!(tracker.sequence_for_event(&bank, true, false), 11);
    assert_eq!(tracker.sequence_for_title(&bank), Some(11));
    assert_eq!(tracker.sequence_for_report(&bank), 11);
}

#[test]
fn a_page_cannot_speak_over_a_load_cave_asked_for() {
    let mut tracker = BrowserEventTracker::default();
    let old = Url::parse("https://example.com/old").expect("old URL");
    let late = Url::parse("https://example.com/late").expect("late URL");
    let asked = Url::parse("https://example.org/asked").expect("asked URL");
    tracker.expect_navigation(10, old.as_str());
    assert_eq!(tracker.sequence_for_event(&old, true, false), 10);
    assert_eq!(tracker.sequence_for_event(&old, false, true), 10);

    tracker.expect_navigation(20, asked.as_str());
    assert_eq!(tracker.sequence_for_event(&late, true, false), 0);
    assert_eq!(tracker.sequence_for_report(&late), 0);
    assert_eq!(tracker.sequence_for_event(&asked, true, false), 20);
    assert_eq!(tracker.sequence_for_event(&asked, false, true), 20);

    // Refused: the page that stayed can move again.
    tracker.expect_navigation(30, "http://127.0.0.1:3020/");
    tracker.forget_pending();
    assert_eq!(tracker.sequence_for_event(&late, true, false), 21);
}

#[test]
fn browser_bounds_are_finite_and_contained_in_the_client() {
    assert_eq!(
        browser_bounds_within_client(1000.0, 700.0, 100.0, 50.0, 5000.0, 5000.0),
        Ok(BrowserBounds::Visible {
            x: 100.0,
            y: 50.0,
            w: 900.0,
            h: 650.0,
        }),
    );
    assert!(browser_bounds_within_client(1000.0, 700.0, f64::NAN, 0.0, 100.0, 100.0,).is_err());
    assert!(browser_bounds_within_client(f64::INFINITY, 700.0, 0.0, 0.0, 100.0, 100.0,).is_err());
    for value in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        assert!(BrowserBoundsIntent::checked(1, 0.0, 0.0, value, 100.0).is_err());
        assert!(offscreen_browser_position(1000.0, 700.0, 100.0, value).is_err());
    }
}

#[test]
fn offscreen_collapsed_and_edge_bounds_fail_closed() {
    assert_eq!(
        browser_bounds_within_client(1000.0, 700.0, -10000.0, -10000.0, 500.0, 400.0),
        Ok(BrowserBounds::Hidden { w: 500.0, h: 400.0 }),
    );
    assert!(matches!(
        browser_bounds_within_client(1000.0, 700.0, 0.0, 0.0, 1.0, 400.0),
        Ok(BrowserBounds::Hidden { .. })
    ));
    for x in [999.0, 1000.0, 1200.0] {
        assert!(matches!(
            browser_bounds_within_client(1000.0, 700.0, x, 10.0, 100.0, 100.0),
            Ok(BrowserBounds::Hidden { .. })
        ));
    }
}

#[test]
fn native_child_creation_is_always_realized_offscreen_at_full_size() {
    assert_eq!(
        offscreen_browser_creation_bounds(1000.0, 700.0, 800.0, 600.0),
        Ok((800.0, 600.0)),
    );
    assert_eq!(
        offscreen_browser_creation_bounds(1000.0, 700.0, 5000.0, 5000.0),
        Ok((1000.0, 700.0)),
    );
}

#[test]
fn offscreen_position_excludes_oversized_native_children() {
    assert_eq!(
        offscreen_browser_position(12_000.0, 8_000.0, 20_000.0, 9_000.0),
        Ok((-20_002.0, -9_002.0)),
    );
    assert_eq!(
        offscreen_browser_position(12_000.0, 8_000.0, 600.0, 400.0),
        Ok((-12_002.0, -8_002.0)),
    );
}

#[test]
fn environment_callback_timeout_retries_once_per_unchanged_revision() {
    let mut retry = EnvironmentCallbackTimeoutRetryState::default();

    assert_eq!(
        retry.action(41, false),
        EnvironmentCallbackTimeoutAction::RetryTimedOutIntent
    );
    assert_eq!(
        retry.action(41, false),
        EnvironmentCallbackTimeoutAction::Stop
    );

    assert_eq!(
        retry.action(42, false),
        EnvironmentCallbackTimeoutAction::RetryTimedOutIntent
    );
    assert_eq!(
        retry.action(42, false),
        EnvironmentCallbackTimeoutAction::Stop
    );
}

#[test]
fn environment_callback_timeout_prioritizes_a_newer_dirty_intent() {
    let mut retry = EnvironmentCallbackTimeoutRetryState::default();

    assert_eq!(
        retry.action(41, true),
        EnvironmentCallbackTimeoutAction::ReconcileNewestIntent
    );
    assert_eq!(
        retry.action(42, false),
        EnvironmentCallbackTimeoutAction::RetryTimedOutIntent
    );

    retry.reset();
    assert_eq!(retry, EnvironmentCallbackTimeoutRetryState::default());
}

#[test]
fn a_page_that_fails_to_open_leaves_the_one_on_screen_current() {
    let mut tracker = BrowserEventTracker::default();
    let shown = Url::parse("https://one.test/").expect("url");
    let missing = Url::parse("https://missing.test/").expect("url");
    tracker.expect_navigation(10, shown.as_str());
    tracker.observe_navigation(&shown);
    assert_eq!(tracker.sequence_for_event(&shown, true, false), 10);
    assert_eq!(tracker.sequence_for_event(&shown, false, true), 10);

    tracker.expect_navigation(20, missing.as_str());
    tracker.observe_navigation(&missing);
    assert_eq!(tracker.load_failed(Some(&missing)), 20);

    // The old page is still there, and what it says still counts.
    assert_eq!(tracker.sequence_for_title(&shown), Some(20));
    let within = Url::parse("https://one.test/next").expect("url");
    assert_eq!(tracker.sequence_for_report(&within), 20);

    // Trying again is a new request.
    tracker.expect_navigation(30, missing.as_str());
    tracker.observe_navigation(&missing);
    assert_eq!(tracker.sequence_for_event(&missing, true, false), 30);
    assert_eq!(tracker.sequence_for_title(&missing), Some(30));
}

#[test]
fn a_redirect_ends_on_the_page_that_opened() {
    let mut tracker = BrowserEventTracker::default();
    let asked = Url::parse("https://one.test/old").expect("url");
    let opened = Url::parse("https://two.test/new").expect("url");
    tracker.expect_navigation(10, asked.as_str());
    tracker.observe_navigation(&asked);
    tracker.observe_navigation(&opened);
    assert_eq!(tracker.sequence_for_event(&opened, true, false), 10);
    assert_eq!(tracker.sequence_for_title(&opened), Some(10));
}

#[test]
fn every_failure_has_a_plain_reason() {
    use super::browser_failures::{failure_for, BrowserFailure as Why};
    for (code, reason) in [
        (-1009, Why::Offline),
        (-1003, Why::NotFound),
        (-1004, Why::NoAnswer),
        (-1005, Why::NoAnswer),
        (-1001, Why::TooSlow),
        (-1202, Why::NotPrivate),
        (-1022, Why::NotSecure),
        (-1007, Why::Other),
    ] {
        assert_eq!(failure_for("NSURLErrorDomain", code), Some(reason), "{code}");
    }
    assert_eq!(failure_for("NSURLErrorDomain", -999), None, "replaced by another load");
    assert_eq!(failure_for("WebKitErrorDomain", 102), Some(Why::Stopped));
}
