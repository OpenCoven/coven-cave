//! Linux WebKitGTK rendering defaults.
//!
//! On Linux, Tauri draws Cave's interface with WebKitGTK. Its DMA-BUF GPU
//! renderer is known to cause severe lag, frozen frames, or blank windows on
//! Wayland sessions and with the NVIDIA driver. The usual workaround is to set
//! `WEBKIT_DISABLE_DMABUF_RENDERER=1` (and, for NVIDIA on Wayland,
//! `WEBKIT_DISABLE_COMPOSITING_MODE=1`) before launch. This module applies
//! those settings automatically so users don't have to.
//!
//! Rules:
//! - A variable the user already set (to any value, including `0`) is never
//!   changed.
//! - `COVEN_CAVE_WEBKIT_DEFAULTS=0` (or `false`/`off`/`no`) turns this off.
//! - It must run before GTK or WebKit start, and before any thread spawns,
//!   because it changes the process environment.

use std::path::Path;

pub(crate) const DMABUF_VAR: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
pub(crate) const COMPOSITING_VAR: &str = "WEBKIT_DISABLE_COMPOSITING_MODE";
pub(crate) const OPT_OUT_VAR: &str = "COVEN_CAVE_WEBKIT_DEFAULTS";

/// What the machine looks like, as far as this decision cares.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct LinuxGraphics {
    pub wayland: bool,
    pub nvidia: bool,
}

/// Decide which variables to set. `env` reads the current environment.
pub(crate) fn webkit_env_defaults(
    env: impl Fn(&str) -> Option<String>,
    graphics: LinuxGraphics,
) -> Vec<(&'static str, &'static str)> {
    if let Some(value) = env(OPT_OUT_VAR) {
        let value = value.trim().to_ascii_lowercase();
        if matches!(value.as_str(), "0" | "false" | "off" | "no") {
            return Vec::new();
        }
    }

    let mut wanted = Vec::new();
    if graphics.wayland || graphics.nvidia {
        wanted.push((DMABUF_VAR, "1"));
    }
    if graphics.wayland && graphics.nvidia {
        wanted.push((COMPOSITING_VAR, "1"));
    }
    wanted.retain(|(name, _)| env(name).is_none());
    wanted
}

/// Detect a Wayland session from the environment.
pub(crate) fn is_wayland_session(env: impl Fn(&str) -> Option<String>) -> bool {
    let non_empty = |name: &str| env(name).is_some_and(|value| !value.trim().is_empty());
    if non_empty("WAYLAND_DISPLAY") {
        return true;
    }
    env("XDG_SESSION_TYPE").is_some_and(|value| value.trim().eq_ignore_ascii_case("wayland"))
}

/// Detect the NVIDIA kernel driver (proprietary or open kernel module).
pub(crate) fn has_nvidia_driver(root: &Path) -> bool {
    root.join("proc/driver/nvidia/version").exists() || root.join("sys/module/nvidia").exists()
}

/// Apply the defaults to this process. Returns the variables it set.
#[cfg(target_os = "linux")]
pub(crate) fn apply_linux_webkit_env_defaults() -> Vec<(&'static str, &'static str)> {
    let env = |name: &str| std::env::var_os(name).map(|v| v.to_string_lossy().into_owned());
    let graphics = LinuxGraphics {
        wayland: is_wayland_session(env),
        nvidia: has_nvidia_driver(Path::new("/")),
    };
    let defaults = webkit_env_defaults(env, graphics);
    for (name, value) in &defaults {
        // Safe here: called at the top of `run()`, before GTK/WebKit init
        // and before any thread is spawned.
        std::env::set_var(name, value);
    }
    if !defaults.is_empty() {
        eprintln!(
            "[cave] Linux rendering defaults applied ({graphics:?}): {}. Set {OPT_OUT_VAR}=0 to disable.",
            defaults
                .iter()
                .map(|(name, value)| format!("{name}={value}"))
                .collect::<Vec<_>>()
                .join(" ")
        );
    }
    defaults
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env_from(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |name: &str| map.get(name).cloned()
    }

    const WAYLAND: LinuxGraphics = LinuxGraphics {
        wayland: true,
        nvidia: false,
    };
    const NVIDIA_X11: LinuxGraphics = LinuxGraphics {
        wayland: false,
        nvidia: true,
    };
    const NVIDIA_WAYLAND: LinuxGraphics = LinuxGraphics {
        wayland: true,
        nvidia: true,
    };
    const PLAIN_X11: LinuxGraphics = LinuxGraphics {
        wayland: false,
        nvidia: false,
    };

    #[test]
    fn wayland_disables_dmabuf_only() {
        assert_eq!(
            webkit_env_defaults(env_from(&[]), WAYLAND),
            vec![(DMABUF_VAR, "1")]
        );
    }

    #[test]
    fn nvidia_on_x11_disables_dmabuf_only() {
        assert_eq!(
            webkit_env_defaults(env_from(&[]), NVIDIA_X11),
            vec![(DMABUF_VAR, "1")]
        );
    }

    #[test]
    fn nvidia_on_wayland_disables_dmabuf_and_compositing() {
        assert_eq!(
            webkit_env_defaults(env_from(&[]), NVIDIA_WAYLAND),
            vec![(DMABUF_VAR, "1"), (COMPOSITING_VAR, "1")]
        );
    }

    #[test]
    fn plain_x11_without_nvidia_changes_nothing() {
        assert!(webkit_env_defaults(env_from(&[]), PLAIN_X11).is_empty());
    }

    #[test]
    fn user_values_are_never_overridden() {
        let env = env_from(&[(DMABUF_VAR, "0")]);
        assert_eq!(
            webkit_env_defaults(env, NVIDIA_WAYLAND),
            vec![(COMPOSITING_VAR, "1")]
        );
    }

    #[test]
    fn opt_out_disables_everything() {
        for value in ["0", "false", "OFF", " no "] {
            let env = env_from(&[(OPT_OUT_VAR, value)]);
            assert!(
                webkit_env_defaults(env, NVIDIA_WAYLAND).is_empty(),
                "{value}"
            );
        }
        let env = env_from(&[(OPT_OUT_VAR, "1")]);
        assert_eq!(webkit_env_defaults(env, WAYLAND), vec![(DMABUF_VAR, "1")]);
    }

    #[test]
    fn detects_wayland_from_display_or_session_type() {
        assert!(is_wayland_session(env_from(&[(
            "WAYLAND_DISPLAY",
            "wayland-0"
        )])));
        assert!(is_wayland_session(env_from(&[(
            "XDG_SESSION_TYPE",
            "Wayland"
        )])));
        assert!(!is_wayland_session(env_from(&[(
            "XDG_SESSION_TYPE",
            "x11"
        )])));
        assert!(!is_wayland_session(env_from(&[("WAYLAND_DISPLAY", "")])));
        assert!(!is_wayland_session(env_from(&[])));
    }

    #[test]
    fn detects_nvidia_driver_from_proc_or_sys() {
        let root = std::env::temp_dir().join(format!("cave-nvidia-probe-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        assert!(!has_nvidia_driver(&root));
        std::fs::create_dir_all(root.join("sys/module/nvidia")).unwrap();
        assert!(has_nvidia_driver(&root));
        std::fs::remove_dir_all(root.join("sys")).unwrap();
        std::fs::create_dir_all(root.join("proc/driver/nvidia")).unwrap();
        std::fs::write(root.join("proc/driver/nvidia/version"), "NVRM").unwrap();
        assert!(has_nvidia_driver(&root));
        let _ = std::fs::remove_dir_all(&root);
    }
}
