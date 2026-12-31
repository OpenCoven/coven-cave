use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, Runtime, Webview};

pub(super) const PRIMARY_MAIN_WINDOW_LABEL: &str = "main";
const SECONDARY_MAIN_WINDOW_PREFIX: &str = "main-";
const SECONDARY_MAIN_WINDOW_PERMISSIONS: &[&str] = &[
    "allow-pty-start",
    "allow-pty-write",
    "allow-pty-resize",
    "allow-pty-stop",
    "allow-pty-list",
    "allow-pty-diagnose",
    "allow-browser-navigate",
    "allow-browser-set-bounds",
    "allow-browser-hide",
    "allow-browser-close",
    "allow-browser-deactivate-all",
    "allow-browser-close-all",
    "allow-browser-reload",
    "allow-browser-read-selection",
    "allow-browser-take-picture",
    "allow-open-chat-window",
    "allow-shell-reveal-path",
    "core:event:allow-listen",
    "core:event:allow-unlisten",
    #[cfg(target_os = "macos")]
    "core:window:allow-is-fullscreen",
    #[cfg(target_os = "windows")]
    "core:window:allow-set-theme",
];

#[derive(Default)]
struct MainWindowRegistryInner {
    labels: BTreeSet<String>,
    retired_labels: BTreeSet<String>,
    generations: BTreeMap<String, u64>,
    next_generation: u64,
    focused: Option<String>,
}

#[derive(Default)]
pub(super) struct MainWindowRegistry(Mutex<MainWindowRegistryInner>);

/// Process-wide count of live main windows (registered and not yet destroyed).
///
/// Mirrors `MainWindowRegistryInner::labels` but is a lock-free atomic so the
/// Windows native-close subclass — which must not lock, log, allocate, spawn,
/// or enter Tauri — can decide whether closing the primary main window should
/// tear down the whole Cave runtime or just that one window. The registry
/// keeps the count in step with `labels` on every desktop platform.
static LIVE_MAIN_WINDOW_COUNT: AtomicUsize = AtomicUsize::new(0);

/// Lock-free count of live main windows, safe to read from the Win32
/// window-proc subclass that cannot touch the registry's `Mutex`.
#[cfg(target_os = "windows")]
pub(super) fn live_main_window_count() -> usize {
    LIVE_MAIN_WINDOW_COUNT.load(Ordering::SeqCst)
}

pub(super) fn is_main_window_label(label: &str) -> bool {
    if label == PRIMARY_MAIN_WINDOW_LABEL {
        return true;
    }
    let Some(identity) = label.strip_prefix(SECONDARY_MAIN_WINDOW_PREFIX) else {
        return false;
    };
    let boundary_is_alphanumeric = identity
        .chars()
        .next()
        .is_some_and(|character| character.is_ascii_alphanumeric())
        && identity
            .chars()
            .next_back()
            .is_some_and(|character| character.is_ascii_alphanumeric());
    !identity.is_empty()
        && identity.len() <= 64
        && boundary_is_alphanumeric
        && !identity.contains("--")
        && identity
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
}

impl MainWindowRegistry {
    pub(super) fn register(&self, label: &str) -> Result<(), String> {
        if !is_main_window_label(label) {
            return Err(format!("'{label}' is not a valid main-window label"));
        }
        let mut inner = self
            .0
            .lock()
            .map_err(|_| "main-window registry lock is poisoned".to_string())?;
        if inner.retired_labels.contains(label) {
            return Err(format!(
                "main-window label '{label}' was retired and cannot be reused"
            ));
        }
        if inner.labels.insert(label.to_string()) {
            LIVE_MAIN_WINDOW_COUNT.fetch_add(1, Ordering::SeqCst);
            inner.next_generation = inner
                .next_generation
                .checked_add(1)
                .ok_or_else(|| "main-window generation overflow".to_string())?;
            let generation = inner.next_generation;
            inner.generations.insert(label.to_string(), generation);
        }
        inner.focused = Some(label.to_string());
        Ok(())
    }

    pub(super) fn note_focused(&self, label: &str) {
        if let Ok(mut inner) = self.0.lock() {
            if inner.labels.contains(label) {
                inner.focused = Some(label.to_string());
            }
        }
    }

    pub(super) fn is_registered(&self, label: &str) -> bool {
        self.0
            .lock()
            .is_ok_and(|inner| inner.labels.contains(label))
    }

    pub(super) fn generation(&self, label: &str) -> Option<u64> {
        self.0
            .lock()
            .ok()
            .and_then(|inner| inner.generations.get(label).copied())
    }

    pub(super) fn remove(&self, label: &str) -> Option<u64> {
        if let Ok(mut inner) = self.0.lock() {
            if inner.labels.remove(label) {
                LIVE_MAIN_WINDOW_COUNT.fetch_sub(1, Ordering::SeqCst);
            }
            let generation = inner.generations.remove(label);
            if generation.is_some() {
                inner.retired_labels.insert(label.to_string());
            }
            if inner.focused.as_deref() == Some(label) {
                inner.focused = None;
            }
            return generation;
        }
        None
    }

    fn preferred_label(&self, live_labels: &BTreeSet<String>) -> Option<String> {
        let inner = self.0.lock().ok()?;
        inner
            .focused
            .as_ref()
            .filter(|label| live_labels.contains(*label))
            .cloned()
            .or_else(|| {
                live_labels
                    .contains(PRIMARY_MAIN_WINDOW_LABEL)
                    .then(|| PRIMARY_MAIN_WINDOW_LABEL.to_string())
            })
            .or_else(|| live_labels.first().cloned())
    }
}

pub(super) fn register_main_window(app: &AppHandle, label: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let window = app.get_webview_window(label).ok_or("main window is missing")?;
        let hwnd = window.hwnd().map_err(|error| error.to_string())?.0;
        crate::windows_instance_activation::mark_main_window_port(
            hwnd as _, crate::sidecar_ports::dedicated_port(),
        )?;
        if let Err(error) = crate::windows_tray::observe(&window) {
            log::warn!("[cave] could not schedule taskbar appearance observer: {error}");
        }
    }
    let registry = app.state::<MainWindowRegistry>();
    let was_registered = registry.is_registered(label);
    registry.register(label)?;
    if label != PRIMARY_MAIN_WINDOW_LABEL && !was_registered {
        if let Err(error) = grant_secondary_main_window_capabilities(app, label) {
            registry.remove(label);
            return Err(error);
        }
    }
    Ok(())
}

fn grant_secondary_main_window_capabilities(app: &AppHandle, label: &str) -> Result<(), String> {
    let capabilities = secondary_main_window_capabilities(label)?;
    let serialized = serde_json::to_string(&capabilities)
        .map_err(|error| format!("could not serialize main-window capabilities: {error}"))?;
    app.add_capability(serialized)
        .map_err(|error| format!("could not grant '{label}' main-window authority: {error}"))
}

fn secondary_main_window_capabilities(label: &str) -> Result<Vec<serde_json::Value>, String> {
    if !is_main_window_label(label) || label == PRIMARY_MAIN_WINDOW_LABEL {
        return Err(format!(
            "'{label}' is not a valid secondary main-window label"
        ));
    }
    Ok(vec![serde_json::json!({
        "identifier": format!("secondary-main-runtime-{label}"),
        "webviews": [label],
        "permissions": SECONDARY_MAIN_WINDOW_PERMISSIONS,
    })])
}

pub(super) fn is_registered_main_window(app: &AppHandle, label: &str) -> bool {
    app.state::<MainWindowRegistry>().is_registered(label)
}

pub(super) fn registered_main_window_generation(app: &AppHandle, label: &str) -> Option<u64> {
    app.state::<MainWindowRegistry>().generation(label)
}

/// Cave's own view in every live main window, in label order.
///
/// Do not look these up with `get_webview_window` or `webview_windows`. Tauri
/// calls a window a "webview window" only while it holds a single view, so both
/// stop finding a main window as soon as a Browser tab opens inside it (#7313).
pub(super) fn main_webviews<R: Runtime>(app: &AppHandle<R>) -> Vec<Webview<R>> {
    let registry = app.state::<MainWindowRegistry>();
    let mut webviews = app
        .webviews()
        .into_values()
        .filter(|webview| registry.is_registered(webview.label()))
        .collect::<Vec<_>>();
    webviews.sort_by(|left, right| left.label().cmp(right.label()));
    webviews
}

pub(super) fn preferred_main_webview<R: Runtime>(app: &AppHandle<R>) -> Option<Webview<R>> {
    let webviews = main_webviews(app);
    if let Some(webview) = webviews
        .iter()
        .find(|webview| webview.window().is_focused().unwrap_or(false))
    {
        app.state::<MainWindowRegistry>()
            .note_focused(webview.label());
        return Some(webview.clone());
    }

    let live_labels = webviews
        .iter()
        .map(|webview| webview.label().to_string())
        .collect::<BTreeSet<_>>();
    let preferred = app
        .state::<MainWindowRegistry>()
        .preferred_label(&live_labels)?;
    webviews
        .into_iter()
        .find(|webview| webview.label() == preferred)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn main_window_labels_are_narrow_and_explicit() {
        assert!(is_main_window_label("main"));
        assert!(is_main_window_label("main-2"));
        assert!(is_main_window_label("main-project_alpha"));
        assert!(!is_main_window_label("quick-chat"));
        assert!(!is_main_window_label("main-"));
        assert!(!is_main_window_label("main--alpha"));
        assert!(!is_main_window_label("main-alpha--beta"));
        assert!(!is_main_window_label("main-alpha-"));
        assert!(!is_main_window_label("main-project.alpha"));
        assert!(!is_main_window_label("main-project/alpha"));
    }

    #[test]
    fn secondary_capabilities_target_only_the_exact_registered_label() {
        let capabilities =
            secondary_main_window_capabilities("main-2").expect("secondary capabilities");
        assert_eq!(capabilities.len(), 1);
        for capability in capabilities {
            assert_eq!(capability["webviews"], serde_json::json!(["main-2"]));
            assert!(capability["identifier"]
                .as_str()
                .is_some_and(|identifier| identifier == "secondary-main-runtime-main-2"));
            let permissions = capability["permissions"]
                .as_array()
                .expect("secondary permissions");
            assert!(permissions
                .iter()
                .any(|permission| permission == "allow-pty-start"));
            assert!(permissions
                .iter()
                .any(|permission| permission == "allow-browser-navigate"));
            for forbidden in [
                "updater:default",
                "process:default",
                "allow-open-x-oauth-url",
            ] {
                assert!(!permissions.iter().any(|permission| permission == forbidden));
            }
        }
        assert!(secondary_main_window_capabilities("main--unmanaged").is_err());
        assert!(secondary_main_window_capabilities(PRIMARY_MAIN_WINDOW_LABEL).is_err());
    }

    #[test]
    fn registry_prefers_last_focused_live_window_then_primary() {
        let registry = MainWindowRegistry::default();
        registry.note_focused("main-2");
        assert!(!registry.is_registered("main-2"));
        registry.register("main").expect("register primary");
        registry.register("main-2").expect("register secondary");
        assert!(registry.is_registered("main-2"));
        let first_generation = registry
            .generation("main-2")
            .expect("registered secondary generation");

        let both = BTreeSet::from(["main".to_string(), "main-2".to_string()]);
        assert_eq!(registry.preferred_label(&both).as_deref(), Some("main-2"));

        let primary_only = BTreeSet::from(["main".to_string()]);
        assert_eq!(
            registry.preferred_label(&primary_only).as_deref(),
            Some("main")
        );

        registry.remove("main-2");
        assert!(!registry.is_registered("main-2"));
        let error = registry
            .register("main-2")
            .expect_err("retired native labels must never inherit permanent capabilities");
        assert!(error.contains("cannot be reused"));
        assert_eq!(registry.generation("main-2"), None);
        assert!(first_generation > 0);
    }

    #[test]
    fn closing_a_non_last_main_window_keeps_the_rest_registered() {
        let registry = MainWindowRegistry::default();
        registry.register("main").expect("register primary");
        registry.register("main-2").expect("register secondary");

        // Closing the primary window while a secondary remains open must not
        // retire the secondary: the Cave runtime still has a window to serve.
        registry.remove("main");
        assert!(
            registry.is_registered("main-2"),
            "the still-open secondary window must survive the primary closing"
        );
        assert!(!registry.is_registered("main"));

        // Closing the final window empties the registry — the signal the
        // destruction teardown uses to stop the sidecar and supervisor.
        registry.remove("main-2");
        assert!(!registry.is_registered("main"));
        assert!(!registry.is_registered("main-2"));
    }
}

/// Needs Tauri's mock runtime, which Windows test programs cannot load.
#[cfg(all(test, not(target_os = "windows")))]
mod browser_tab_tests {
    use super::*;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::{
        webview::WebviewBuilder, LogicalPosition, LogicalSize, WebviewUrl,
        WebviewWindowBuilder,
    };

    /// A main window as Cave creates it, with one Browser tab open inside it.
    fn app_with_browser_tab_open() -> tauri::App<MockRuntime> {
        let app = mock_builder()
            .manage(MainWindowRegistry::default())
            .build(mock_context(noop_assets()))
            .expect("mock app");
        WebviewWindowBuilder::new(&app, "main", WebviewUrl::default())
            .build()
            .expect("main window");
        app.state::<MainWindowRegistry>()
            .register("main")
            .expect("register primary");
        app.get_window("main")
            .expect("main window")
            .add_child(
                WebviewBuilder::new("cave-browser-window-main--main-tab-1", WebviewUrl::default()),
                LogicalPosition::new(0.0, 0.0),
                LogicalSize::new(100.0, 100.0),
            )
            .expect("browser tab");
        app
    }

    #[test]
    fn an_open_browser_tab_does_not_hide_its_main_window() {
        let app = app_with_browser_tab_open();
        let labels = main_webviews(app.handle())
            .iter()
            .map(|webview| webview.label().to_string())
            .collect::<Vec<_>>();
        assert_eq!(labels, ["main"], "Cave's own view is found, and the page is not");
        assert_eq!(
            preferred_main_webview(app.handle()).map(|webview| webview.label().to_string()),
            Some("main".to_string()),
            "the tray and recovery still have a window to use"
        );
    }
}
