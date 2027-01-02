//! Which addresses a Browser tab may open.
//!
//! Every page is untrusted. A page can ask its own tab to go anywhere, so the
//! check runs in Rust on each move, not only on what the person types.

use std::net::{Ipv4Addr, Ipv6Addr};

use super::*;

/// Why the Browser refused an address. The name is sent to Cave's own view,
/// which owns the wording.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum BrowserRefusal {
    /// Cave's own server on this computer.
    Cave,
    /// An app, file or other scheme that isn't a web page.
    NotWeb,
}

#[derive(Debug, Serialize, Clone)]
pub(super) struct BrowserRefusedEvent {
    pub(super) label: String,
    pub(super) reason: BrowserRefusal,
}

pub(super) fn emit_refused(app: &AppHandle, window: &str, label: &str, reason: BrowserRefusal) {
    log::info!("[cave] Browser refused an address in {label}: {reason:?}");
    if let Some(window) = app.get_window(window) {
        let _ = window.emit(
            "browser:refused",
            BrowserRefusedEvent {
                label: label.to_string(),
                reason,
            },
        );
    }
}

/// Whether the host always means this computer. Browsers and the system treat
/// all of `127.0.0.0/8`, `0.0.0.0` and `*.localhost` that way.
fn is_this_computer(url: &Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    let is_local = |ip: Ipv4Addr| ip.is_loopback() || ip.is_unspecified();
    if let Ok(ip) = host.parse::<Ipv4Addr>() {
        return is_local(ip);
    }
    if let Some(ip) = host
        .strip_prefix('[')
        .and_then(|host| host.strip_suffix(']'))
        .and_then(|host| host.parse::<Ipv6Addr>().ok())
    {
        return ip.is_loopback() || ip.is_unspecified() || ip.to_ipv4_mapped().is_some_and(is_local);
    }
    let name = host.trim_end_matches('.').to_ascii_lowercase();
    name == "localhost" || name.ends_with(".localhost")
}

fn is_cave(url: &Url, cave_port: Option<u16>) -> bool {
    is_this_computer(url)
        && cave_port.is_some()
        && url.port_or_known_default() == cave_port
}

/// Check an address the person or Cave asked for.
pub(super) fn refuse_requested(url: &Url, cave_port: Option<u16>) -> Option<BrowserRefusal> {
    if !matches!(url.scheme(), "http" | "https") {
        return Some(BrowserRefusal::NotWeb);
    }
    is_cave(url, cave_port).then_some(BrowserRefusal::Cave)
}

/// Check a move the page itself started. Frames inside a page come through here
/// too, and those ordinarily use `about:`, `blob:` and `data:`. None of the
/// three can reach Cave: they hold only what the page already had.
pub(super) fn refuse_from_page(url: &Url, cave_port: Option<u16>) -> Option<BrowserRefusal> {
    match url.scheme() {
        "about" | "data" => None,
        "blob" => match Url::parse(url.path()) {
            Ok(inner) if is_cave(&inner, cave_port) => Some(BrowserRefusal::Cave),
            _ => None,
        },
        _ => refuse_requested(url, cave_port),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CAVE: Option<u16> = Some(3020);

    fn url(raw: &str) -> Url {
        Url::parse(raw).unwrap_or_else(|error| panic!("{raw}: {error}"))
    }

    #[test]
    fn a_tab_never_opens_cave_itself() {
        for raw in [
            "http://127.0.0.1:3020/",
            "http://localhost:3020/api/config",
            "http://LOCALHOST.:3020/",
            "http://cave.localhost:3020/",
            "http://127.9.9.9:3020/",
            "http://2130706433:3020/",
            "http://0x7f.1:3020/",
            "http://0.0.0.0:3020/",
            "http://[::1]:3020/",
            "http://[::]:3020/",
            "http://[::ffff:127.0.0.1]:3020/",
            "https://localhost:3020/",
        ] {
            assert_eq!(refuse_requested(&url(raw), CAVE), Some(BrowserRefusal::Cave), "{raw}");
            assert_eq!(refuse_from_page(&url(raw), CAVE), Some(BrowserRefusal::Cave), "{raw}");
        }
        assert_eq!(
            refuse_from_page(&url("blob:http://127.0.0.1:3020/6f1c"), CAVE),
            Some(BrowserRefusal::Cave)
        );
    }

    #[test]
    fn a_tab_never_opens_an_app_or_file_address() {
        for raw in [
            "tauri://localhost/",
            "ipc://localhost/browser_navigate",
            "asset://localhost/etc/hosts",
            "file:///etc/hosts",
            "javascript:alert(1)",
            "x-apple.systempreferences:",
            "mailto:someone@example.com",
        ] {
            assert_eq!(refuse_requested(&url(raw), CAVE), Some(BrowserRefusal::NotWeb), "{raw}");
            assert_eq!(refuse_from_page(&url(raw), CAVE), Some(BrowserRefusal::NotWeb), "{raw}");
        }
    }

    #[test]
    fn ordinary_pages_and_other_local_servers_still_open() {
        for raw in [
            "https://opencoven.ai/",
            "http://example.com:3020/",
            "http://192.168.1.20:3020/",
            // A project's own dev server, opened from a chat preview.
            "http://127.0.0.1:5173/demo",
            "http://localhost/",
        ] {
            assert_eq!(refuse_requested(&url(raw), CAVE), None, "{raw}");
            assert_eq!(refuse_from_page(&url(raw), CAVE), None, "{raw}");
        }
        for raw in ["about:blank", "about:srcdoc", "data:text/html,hi", "blob:https://example.com/1"] {
            assert_eq!(refuse_from_page(&url(raw), CAVE), None, "{raw}");
        }
        assert_eq!(
            refuse_requested(&url("data:text/html,hi"), CAVE),
            Some(BrowserRefusal::NotWeb),
            "Cave itself only ever asks for web addresses"
        );
    }
}
