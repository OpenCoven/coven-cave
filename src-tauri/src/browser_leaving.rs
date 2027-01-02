//! What a page may start outside its own tab: another tab, or a download.
//!
//! Neither opens a window. Cave hears about it and decides what to show.

use super::*;
use std::path::{Path, PathBuf};

const NEW_TAB_INTERVAL: Duration = Duration::from_secs(1);
const MAX_SHOWN_NAME: usize = 120;

#[derive(Debug, Serialize, Clone)]
struct BrowserNewTabEvent {
    label: String,
    url: String,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "kebab-case")]
enum DownloadStep {
    Started,
    Saved,
    Failed,
}

#[derive(Debug, Serialize, Clone)]
struct BrowserDownloadEvent {
    label: String,
    url: String,
    name: String,
    path: Option<String>,
    step: DownloadStep,
}

fn emit<P: Serialize + Clone>(app: &AppHandle, owner: &BrowserOwner, event: &str, payload: P) {
    if let Some(window) = app.get_window(&owner.window_label) {
        let _ = window.emit(event, payload);
    }
}

/// At most one new tab a second, so a page cannot fill the Browser with them.
fn may_open_tab(last: &mut Option<Instant>, now: Instant) -> bool {
    if last.is_some_and(|last| now.duration_since(last) < NEW_TAB_INTERVAL) {
        return false;
    }
    *last = Some(now);
    true
}

/// The name to show. A site chooses it, so drop what could disguise its ending.
fn shown_name(path: &Path) -> String {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    name.chars()
        .filter(|c| {
            !c.is_control()
                && !matches!(c, '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
        })
        .take(MAX_SHOWN_NAME)
        .collect()
}

pub(super) fn with_new_tabs_and_downloads(
    builder: WebviewBuilder<tauri::Wry>,
    app: &AppHandle,
    owner: &BrowserOwner,
) -> WebviewBuilder<tauri::Wry> {
    let (app_for_tab, owner_for_tab) = (app.clone(), owner.clone());
    let last_tab = Mutex::new(None);
    let (app, owner) = (app.clone(), owner.clone());
    // macOS does not say where a finished download went, so remember it.
    let saving: Mutex<Vec<(Url, PathBuf)>> = Mutex::new(Vec::new());
    builder
        .on_new_window(move |url, _| {
            let (app, owner) = (&app_for_tab, &owner_for_tab);
            if let Some(reason) = refuse_requested(&url, crate::pty::trusted_main_port()) {
                emit_refused(app, &owner.window_label, &owner.client_label, reason);
            } else if last_tab
                .lock()
                .is_ok_and(|mut last| may_open_tab(&mut last, Instant::now()))
            {
                let event = BrowserNewTabEvent {
                    label: owner.client_label.clone(),
                    url: url.to_string(),
                };
                emit(app, owner, "browser:new-tab", event);
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .on_download(move |_, event| {
            use tauri::webview::DownloadEvent::{Finished, Requested};
            let (url, path, step) = match event {
                Requested { url, destination } => {
                    // A download link doesn't pass the check for moves.
                    if let Some(reason) = refuse_from_page(&url, crate::pty::trusted_main_port()) {
                        emit_refused(&app, &owner.window_label, &owner.client_label, reason);
                        return false;
                    }
                    if let Ok(mut saving) = saving.lock() {
                        saving.push((url.clone(), destination.clone()));
                    }
                    (url, Some(destination.clone()), DownloadStep::Started)
                }
                Finished { url, path, success } => {
                    let known = saving.lock().ok().and_then(|mut saving| {
                        let at = saving.iter().position(|(asked, _)| *asked == url)?;
                        Some(saving.remove(at).1)
                    });
                    let step = if success {
                        DownloadStep::Saved
                    } else {
                        DownloadStep::Failed
                    };
                    (url, path.or(known), step)
                }
                _ => return true,
            };
            let event = BrowserDownloadEvent {
                label: owner.client_label.clone(),
                url: url.to_string(),
                name: path.as_deref().map(shown_name).unwrap_or_default(),
                path: path.map(|path| path.to_string_lossy().into_owned()),
                step,
            };
            emit(&app, &owner, "browser:download", event);
            true
        })
}

/// WebKit on macOS lets scripts open windows whenever they like. Allow it only
/// after a click or a key press, as it does elsewhere.
#[cfg(target_os = "macos")]
pub(super) fn require_a_click_for_new_tabs(webview: &tauri::Webview) {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    let _ = webview.with_webview(|web_view| unsafe {
        let web_view = web_view.inner().cast::<AnyObject>();
        let configuration: *mut AnyObject = msg_send![web_view, configuration];
        let preferences: *mut AnyObject = msg_send![configuration, preferences];
        let _: () = msg_send![preferences, setJavaScriptCanOpenWindowsAutomatically: false];
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_opens_at_most_one_tab_a_second() {
        let start = Instant::now();
        let mut last = None;
        assert!(may_open_tab(&mut last, start));
        assert!(!may_open_tab(&mut last, start + Duration::from_millis(900)));
        assert!(may_open_tab(&mut last, start + Duration::from_millis(1000)));
    }

    #[test]
    fn a_download_name_cannot_hide_its_ending() {
        assert_eq!(shown_name(Path::new("/tmp/report.pdf")), "report.pdf");
        assert_eq!(shown_name(Path::new("/tmp/invoice\u{202E}fdp.app")), "invoicefdp.app");
        assert_eq!(shown_name(Path::new("/tmp/a\nb.txt")), "ab.txt");
        assert_eq!(shown_name(Path::new(&"x".repeat(300))).len(), MAX_SHOWN_NAME);
    }
}
