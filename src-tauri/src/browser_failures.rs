//! Tells Cave when a page could not be opened, or stopped working.
//!
//! WebView2 and WebKitGTK draw their own page for this. WKWebView draws
//! nothing and Tauri has no event for it, so on macOS the two missing
//! navigation callbacks are added to the class that already receives the rest.

use super::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) enum BrowserFailure {
    Offline,
    NotFound,
    NoAnswer,
    TooSlow,
    NotPrivate,
    /// macOS only opens `http` pages on this computer.
    NotSecure,
    Crashed,
    Other,
    /// Nothing to report: the load ended early, for example as a download.
    Stopped,
}

#[derive(Debug, Serialize, Clone)]
struct BrowserFailedEvent {
    label: String,
    url: Option<String>,
    reason: BrowserFailure,
    sequence: u64,
}

pub(super) fn emit_failed(
    app: &AppHandle,
    owner: &BrowserOwner,
    url: Option<&Url>,
    reason: BrowserFailure,
    sequence: u64,
) {
    if let Some(window) = app.get_window(&owner.window_label) {
        let _ = window.emit(
            "browser:failed",
            BrowserFailedEvent {
                label: owner.client_label.clone(),
                url: url.map(Url::to_string),
                reason,
                sequence,
            },
        );
    }
}

/// The page's own process ended. The web view stays, with nothing in it.
#[cfg(target_os = "macos")]
pub(crate) fn page_process_ended(app: &AppHandle, native_label: &str) {
    if !native_label.starts_with(BROWSER_LABEL_PREFIX) {
        return;
    }
    let state = app.state::<BrowserLifecycleState>();
    let Ok(owner) = browser_owner(&state, native_label) else {
        return;
    };
    log::warn!("[cave] the page in {native_label} stopped working");
    emit_failed(app, &owner, None, BrowserFailure::Crashed, 0);
}

/// `None` means another load took this one's place, which is not a failure.
#[cfg(any(target_os = "macos", test))]
pub(super) fn failure_for(domain: &str, code: isize) -> Option<BrowserFailure> {
    use BrowserFailure::*;
    Some(match (domain, code) {
        ("NSURLErrorDomain", -999) => return None,
        ("NSURLErrorDomain", -1009 | -1018 | -1019 | -1020) => Offline,
        ("NSURLErrorDomain", -1003 | -1006) => NotFound,
        ("NSURLErrorDomain", -1004 | -1005) => NoAnswer,
        ("NSURLErrorDomain", -1001) => TooSlow,
        ("NSURLErrorDomain", -1206..=-1200) => NotPrivate,
        ("NSURLErrorDomain", -1022) => NotSecure,
        // Refused by policy, or handed over to a download or a media player.
        ("WebKitErrorDomain", 102 | 204) => Stopped,
        _ => Other,
    })
}

#[cfg(target_os = "macos")]
mod webkit {
    use super::{failure_for, BrowserFailure};
    use objc2::ffi::class_addMethod;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{msg_send, sel};
    use objc2_foundation::{ns_string, NSError, NSURL};
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::rc::Rc;
    use tauri::Url;

    type Report = Rc<dyn Fn(BrowserFailure, Option<Url>)>;

    enum Listener {
        Report(Report),
        /// Failed before anyone listened, which a refused local address can.
        Missed(BrowserFailure, Option<Url>),
    }

    thread_local! {
        // WebKit calls back on the main thread only.
        static LISTENERS: RefCell<HashMap<usize, Listener>> = RefCell::new(HashMap::new());
    }

    fn report(web_view: *mut AnyObject, failure: BrowserFailure, url: Option<Url>) {
        let key = web_view as usize;
        let listener = LISTENERS.with_borrow_mut(|listeners| match listeners.get(&key) {
            Some(Listener::Report(report)) => Some(Rc::clone(report)),
            _ => {
                listeners.insert(key, Listener::Missed(failure, url.clone()));
                None
            }
        });
        if let Some(listener) = listener {
            listener(failure, url);
        }
    }

    fn failed_address(error: &NSError) -> Option<Url> {
        let info = error.userInfo();
        let value = info.objectForKey(ns_string!("NSErrorFailingURLKey"))?;
        let address = value.downcast_ref::<NSURL>()?.absoluteString()?;
        Url::parse(&address.to_string()).ok()
    }

    unsafe extern "C-unwind" fn did_fail_before_showing(
        _: *mut AnyObject,
        _: Sel,
        web_view: *mut AnyObject,
        _: *mut AnyObject,
        error: *mut NSError,
    ) {
        let Some(error) = (unsafe { error.as_ref() }) else {
            return;
        };
        if let Some(failure) = failure_for(&error.domain().to_string(), error.code()) {
            report(web_view, failure, failed_address(error));
        }
    }

    /// The page is already on screen, so it stays with what it has.
    unsafe extern "C-unwind" fn did_fail_while_showing(
        _: *mut AnyObject,
        _: Sel,
        web_view: *mut AnyObject,
        _: *mut AnyObject,
        _: *mut NSError,
    ) {
        report(web_view, BrowserFailure::Stopped, None);
    }

    type Callback = unsafe extern "C-unwind" fn(
        *mut AnyObject,
        Sel,
        *mut AnyObject,
        *mut AnyObject,
        *mut NSError,
    );

    /// Add the callbacks to the class of `web_view`'s delegate. Every web view
    /// shares it, and WebKit looks for them when it is given a delegate, so
    /// this runs before a tab is created. A second call changes nothing.
    ///
    /// # Safety
    /// `web_view` must be a live `WKWebView`, on the main thread.
    pub(super) unsafe fn add_callbacks(web_view: *mut AnyObject) {
        let delegate: *mut AnyObject = unsafe { msg_send![web_view, navigationDelegate] };
        let Some(delegate) = (unsafe { delegate.as_ref() }) else {
            return;
        };
        let class = std::ptr::from_ref::<AnyClass>(delegate.class()).cast_mut();
        let callbacks: [(Sel, Callback); 2] = [
            (
                sel!(webView:didFailProvisionalNavigation:withError:),
                did_fail_before_showing,
            ),
            (
                sel!(webView:didFailNavigation:withError:),
                did_fail_while_showing,
            ),
        ];
        for (selector, callback) in callbacks {
            // Returns void; takes the delegate, the selector and three objects.
            unsafe {
                let callback = std::mem::transmute::<Callback, Imp>(callback);
                class_addMethod(class, selector, callback, c"v@:@@@".as_ptr());
            }
        }
    }

    pub(super) fn listen(web_view: usize, report: Report) {
        let missed = LISTENERS.with_borrow_mut(|listeners| {
            listeners.insert(web_view, Listener::Report(Rc::clone(&report)))
        });
        if let Some(Listener::Missed(failure, url)) = missed {
            report(failure, url);
        }
    }

    pub(super) fn forget(web_view: usize) {
        LISTENERS.with_borrow_mut(|listeners| listeners.remove(&web_view));
    }
}

/// Call before creating a tab in `owner_window`.
#[cfg(target_os = "macos")]
pub(super) fn prepare_failure_reports(app: &AppHandle, window_label: &str) {
    if let Some(main) = app.get_webview(window_label) {
        let _ = main.with_webview(|web_view| unsafe { webkit::add_callbacks(web_view.inner().cast()) });
    }
}

/// Call once the tab exists.
#[cfg(target_os = "macos")]
pub(super) fn report_failures(
    webview: &tauri::Webview,
    owner: &BrowserOwner,
    tracker: Arc<Mutex<BrowserEventTracker>>,
) {
    let app = webview.app_handle().clone();
    let owner = owner.clone();
    let _ = webview.with_webview(move |web_view| {
        webkit::listen(
            web_view.inner() as usize,
            std::rc::Rc::new(move |failure, url| {
                let sequence = tracker
                    .lock()
                    .map_or(0, |mut tracker| tracker.load_failed(url.as_ref()));
                emit_failed(&app, &owner, url.as_ref(), failure, sequence);
            }),
        );
    });
}

/// Call before closing the tab, so its place can be used by another.
#[cfg(target_os = "macos")]
pub(super) fn stop_failure_reports(webview: &tauri::Webview) {
    let _ = webview.with_webview(|web_view| webkit::forget(web_view.inner() as usize));
}
