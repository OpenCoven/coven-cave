//! What a person shares from the page on screen: the text they selected, or a
//! picture of it. Cave asks once for each click, and a page can't ask.
//!
//! macOS only. Elsewhere the Browser offers copied text instead.

use super::*;
use std::sync::mpsc::{sync_channel, SyncSender};

const ANSWER_LIMIT: Duration = Duration::from_secs(5);

/// Ask the page's web view for something, on the main thread, and wait.
pub(super) async fn ask_page<T: Send + 'static>(
    page: tauri::Webview,
    ask: impl FnOnce(tauri::webview::PlatformWebview, SyncSender<Option<T>>) + Send + 'static,
) -> Result<T, String> {
    let (sender, receiver) = sync_channel(1);
    page.with_webview(move |web_view| ask(web_view, sender))
        .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || receiver.recv_timeout(ANSWER_LIMIT))
        .await
        .map_err(|error| error.to_string())?
        .ok()
        .flatten()
        .ok_or_else(|| "the page gave no answer".to_string())
}

pub(super) mod webkit {
    use super::SyncSender;
    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_foundation::{ns_string, NSData, NSDictionary, NSNumber, NSString};
    use tauri::webview::PlatformWebview;

    /// One character more than a message takes, so Cave can say it was cut.
    /// Broken halves of characters are replaced.
    const SELECTION: &str =
        r"String(getSelection() ?? '').slice(0, 8001).replace(/[\uD800-\uDFFF]/gu, '\uFFFD')";
    const JPEG: usize = 3;

    /// Runs apart from the page's own scripts, so a page can't fake what
    /// `getSelection` answers, or answer with something that isn't text.
    pub(in super::super) fn read_selection(
        web_view: PlatformWebview,
        answer: SyncSender<Option<String>>,
    ) {
        let done = RcBlock::new(move |result: *mut AnyObject, _: *mut AnyObject| {
            let text = unsafe { result.as_ref() }
                .and_then(|result| result.downcast_ref::<NSString>())
                .map(NSString::to_string);
            let _ = answer.try_send(text);
        });
        let Some(worlds) = AnyClass::get(c"WKContentWorld") else {
            return;
        };
        // SAFETY: a live `WKWebView` on the main thread. WebKit copies the block.
        unsafe {
            let web_view: &AnyObject = &*web_view.inner().cast();
            let world: Retained<AnyObject> = msg_send![worlds, defaultClientWorld];
            let _: () = msg_send![
                web_view,
                evaluateJavaScript: &*NSString::from_str(SELECTION),
                inFrame: std::ptr::null_mut::<AnyObject>(),
                inContentWorld: &*world,
                completionHandler: &*done
            ];
        }
    }

    /// The part of the page that is on screen, as a JPEG.
    pub(in super::super) fn take_picture(
        web_view: PlatformWebview,
        answer: SyncSender<Option<Vec<u8>>>,
    ) {
        let done = RcBlock::new(move |image: *mut AnyObject, _: *mut AnyObject| {
            let _ = answer.try_send(unsafe { image.as_ref() }.and_then(jpeg));
        });
        // SAFETY: a live `WKWebView` on the main thread. WebKit copies the block.
        unsafe {
            let web_view: &AnyObject = &*web_view.inner().cast();
            let _: () = msg_send![
                web_view,
                takeSnapshotWithConfiguration: std::ptr::null_mut::<AnyObject>(),
                completionHandler: &*done
            ];
        }
    }

    fn jpeg(image: &AnyObject) -> Option<Vec<u8>> {
        let bitmaps = AnyClass::get(c"NSBitmapImageRep")?;
        let quality = NSDictionary::from_slices(
            &[ns_string!("NSImageCompressionFactor")],
            &[&*NSNumber::new_f64(0.85)],
        );
        // SAFETY: `image` is the `NSImage` WebKit answered with. Each call may
        // return nil, which ends here.
        unsafe {
            let tiff: Option<Retained<NSData>> = msg_send![image, TIFFRepresentation];
            let bitmap: Option<Retained<AnyObject>> = msg_send![bitmaps, imageRepWithData: &*tiff?];
            let data: Option<Retained<NSData>> =
                msg_send![&*bitmap?, representationUsingType: JPEG, properties: &*quality];
            Some(data?.to_vec())
        }
    }
}
