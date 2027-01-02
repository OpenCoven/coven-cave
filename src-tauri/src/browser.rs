// Embedded browser pane for CovenCave.
//
// Ports the design from BunsDev/comux/native/macos/comux-tauri: a real
// Chromium child webview is added to the main window via
// `tauri::webview::WebviewBuilder`, positioned with viewport-relative
// PhysicalPosition/PhysicalSize. The frontend converts its CSS-pixel bounds
// into native physical pixels before it calls these commands, so a child
// WebView remains aligned when the renderer and OS use HiDPI scaling.
// The frontend keeps the webview's bounds
// in sync with a placeholder <div> via ResizeObserver +
// getBoundingClientRect, calling browser_set_bounds whenever its layout
// changes.
//
// Commands:
//   browser_navigate(label, url, x, y, w, h)
//   browser_set_bounds(label, x, y, w, h)
//   browser_hide(label)
//   browser_hide_all_except(label)
//   browser_close(label)
//   browser_deactivate_all(pane_label)
//   browser_close_all(pane_label)
//   browser_read_selection(label) -> text, macOS only
//   browser_take_picture(label) -> JPEG, macOS only
//
// Events:
//   browser:page-load { label, url, phase: "started" | "finished" }
//   browser:refused { label, reason: "cave" | "not-web" }
//   browser:new-tab { label, url }
//   browser:download { label, url, name, path, step: "started" | "saved" | "failed" }
//   browser:failed { label, url, reason, sequence } (reasons: browser_failures.rs)

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, MutexGuard,
};
use std::time::{Duration, Instant};
use tauri::webview::{PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, Url, WebviewUrl};

use crate::main_window::is_registered_main_window;

const BROWSER_LABEL_PREFIX: &str = "cave-browser-";
const OFFSCREEN_X: f64 = -10000.0;
const OFFSCREEN_Y: f64 = -10000.0;
const USER_NAVIGATION_MARKER_TTL: Duration = Duration::from_secs(2);
const MAX_TRACKED_BROWSER_URLS: usize = 64;

#[path = "browser_address.rs"]
mod browser_address;
#[path = "browser_bounds.rs"]
mod browser_bounds;
#[path = "browser_commands.rs"]
pub(crate) mod browser_commands;
#[path = "browser_events.rs"]
mod browser_events;
#[path = "browser_failures.rs"]
mod browser_failures;
#[path = "browser_leaving.rs"]
mod browser_leaving;
#[path = "browser_native.rs"]
mod browser_native;
#[cfg(target_os = "macos")]
#[path = "browser_reading.rs"]
mod browser_reading;
#[path = "browser_reconciliation.rs"]
mod browser_reconciliation;
#[path = "browser_state.rs"]
mod browser_state;

use browser_address::{emit_refused, refuse_from_page, refuse_requested};
use browser_bounds::{
    browser_bounds_within_client, offscreen_browser_creation_bounds, offscreen_browser_position,
    BrowserBounds,
};
pub use browser_commands::*;
use browser_events::{emit_title, BrowserEventTracker};
#[cfg(target_os = "macos")]
pub(crate) use browser_failures::page_process_ended;
use browser_failures::{emit_failed, BrowserFailure};
#[cfg(target_os = "macos")]
use browser_failures::{prepare_failure_reports, report_failures, stop_failure_reports};
#[cfg(target_os = "macos")]
use browser_leaving::require_a_click_for_new_tabs;
use browser_leaving::with_new_tabs_and_downloads;
use browser_native::{hide_webview, show_webview_at};
pub use browser_state::BrowserLifecycleState;
use browser_state::{
    advance_scope_barrier, browser_owner, effective_browser_intent, record_bounds_intent,
    record_navigation_intent, record_reload_intent, record_scope_intent, record_visibility_intent,
    register_browser_owner, remove_browser_owner_resources, BrowserBoundsIntent,
    BrowserLifecycleInner, BrowserOwner, BrowserScopeAction, BrowserVisibility,
    BrowserWorkerSignal,
};

pub(crate) fn retire_window_resources(app: &AppHandle, window_label: &str) {
    let native_labels = match app.state::<BrowserLifecycleState>().lock() {
        Ok(mut lifecycle) => remove_browser_owner_resources(&mut lifecycle, window_label),
        Err(error) => {
            log::warn!(
                "[cave] could not retire browser resources for destroyed window '{window_label}': {error}"
            );
            return;
        }
    };

    for native_label in native_labels {
        if let Some(webview) = app.get_webview(&native_label) {
            if let Err(error) = hide_webview(&webview) {
                log::warn!(
                    "[cave] could not hide browser webview '{native_label}' during window teardown: {error}"
                );
            }
            if let Err(error) = webview.close() {
                log::warn!(
                    "[cave] could not close browser webview '{native_label}' during window teardown: {error}"
                );
            }
        }
    }
}

use browser_reconciliation::{
    ensure_browser_controller, event_sequence_for_label_url, event_tracker_for_label,
    schedule_browser_reconcile, schedule_scope_reconcile, BrowserTitleEvent,
    EnvironmentCallbackTimeoutAction, EnvironmentCallbackTimeoutRetryState,
};

fn safe_browser_label(label: Option<String>) -> String {
    let raw = label.unwrap_or_else(|| "default".to_string());
    let safe: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(64)
        .collect();
    format!(
        "{}{}",
        BROWSER_LABEL_PREFIX,
        if safe.is_empty() { "default" } else { &safe }
    )
}

fn native_browser_owner_prefix(window_label: &str) -> String {
    format!("{BROWSER_LABEL_PREFIX}window-{window_label}--")
}

fn native_browser_label(window_label: &str, client_label: &str) -> String {
    let resource = client_label
        .strip_prefix(BROWSER_LABEL_PREFIX)
        .unwrap_or("default");
    format!("{}{resource}", native_browser_owner_prefix(window_label))
}

fn native_browser_scope_prefix(window_label: &str, client_prefix: &str) -> String {
    let resource_prefix = client_prefix
        .strip_prefix(BROWSER_LABEL_PREFIX)
        .unwrap_or_default();
    format!(
        "{}{resource_prefix}",
        native_browser_owner_prefix(window_label)
    )
}

#[cfg(test)]
#[path = "browser_lifecycle_tests.rs"]
mod lifecycle_tests;
