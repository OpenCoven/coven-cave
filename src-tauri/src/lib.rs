#[cfg(desktop)]
use rand::{rngs::OsRng, RngCore};
#[cfg(all(desktop, any(target_os = "windows", test)))]
use serde::Serialize;
#[cfg(desktop)]
use std::net::TcpListener;
#[cfg(all(desktop, target_os = "windows"))]
use std::os::windows::process::CommandExt;
#[cfg(desktop)]
use std::path::{Path, PathBuf};
#[cfg(not(target_os = "windows"))]
use std::process::Command;
#[cfg(desktop)]
use std::process::{Child, Stdio};
#[cfg(all(desktop, any(target_os = "windows", test)))]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(desktop)]
use std::sync::{Arc, Mutex};
#[cfg(desktop)]
use std::thread;
#[cfg(desktop)]
use std::time::{Duration, Instant};
#[cfg(desktop)]
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Listener, Manager, Url, WebviewUrl, WebviewWindowBuilder,
};
pub use tauri_setup::run;
#[cfg(all(desktop, target_os = "windows"))]
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE, HWND, LPARAM, LRESULT, WAIT_OBJECT_0, WPARAM},
    System::Threading::{
        CreateEventW, GetCurrentProcess, SetEvent, TerminateProcess, WaitForSingleObject, INFINITE,
    },
    UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{SC_CLOSE, WM_CLOSE, WM_NCDESTROY, WM_SYSCOMMAND},
    },
};

#[cfg(all(test, desktop))]
#[path = "app_lifecycle_tests.rs"]
mod app_lifecycle_tests;
#[cfg(desktop)]
pub mod browser;
#[cfg(desktop)]
mod desktop_reachability;
#[cfg(desktop)]
mod desktop_reachability_policy;
#[cfg(desktop)]
mod discord_presence;
#[cfg(all(desktop, any(target_os = "linux", test)))]
mod linux_webkit_env;
#[cfg(desktop)]
mod main_window;
#[cfg(all(desktop, target_os = "macos"))]
mod microphone;
#[cfg(desktop)]
mod offline_cache;
#[cfg(desktop)]
mod platform_lifecycle;
#[cfg(all(desktop, any(target_os = "windows", test)))]
mod windows_instance_activation;
#[cfg(all(desktop, any(target_os = "windows", test)))]
mod startup_failure_dialog;
#[cfg(desktop)]
mod pty;
#[cfg(desktop)]
mod quick_chat_shortcut;
#[cfg(desktop)]
mod reliability_metrics;
#[cfg(desktop)]
mod secret_path_acl;
#[cfg(desktop)]
mod shell_open_commands;
#[cfg(desktop)]
mod shell_open_helpers;
#[cfg(all(desktop, target_os = "windows"))]
mod sidecar_archive;
#[cfg(desktop)]
mod sidecar_auth;
#[cfg(desktop)]
mod sidecar_discovery;
#[cfg(desktop)]
mod sidecar_heap;
#[cfg(desktop)]
mod sidecar_diagnostics;
#[cfg(desktop)]
mod sidecar_lifecycle;
#[cfg(desktop)]
mod sidecar_port_lock;
#[cfg(desktop)]
mod sidecar_ports;
#[cfg(all(desktop, any(target_os = "windows", test)))]
mod sidecar_runtime_retention;
#[cfg(desktop)]
mod sidecar_startup;
#[cfg(desktop)]
mod sidecar_supervisor;
#[cfg(desktop)]
mod speech;
mod tauri_setup;
#[cfg(desktop)]
mod window_geometry;
#[cfg(desktop)]
mod wall_clock;
#[cfg(all(desktop, any(target_os = "windows", test)))]
mod window_placement;
#[cfg(all(desktop, any(target_os = "windows", test)))]
mod windows_window_state;
#[cfg(all(desktop, any(target_os = "windows", test)))]
mod windows_tray;
#[cfg(all(desktop, target_os = "windows"))]
mod windows_command;
#[cfg(all(desktop, target_os = "windows"))]
mod windows_process_job;
#[cfg(all(desktop, any(target_os = "windows", test)))]
mod windows_folder_confirmation;
#[cfg(all(desktop, any(target_os = "windows", test)))]
mod windows_update_recovery;

#[cfg(desktop)]
use desktop_reachability::*;
#[cfg(desktop)]
use main_window::*;
#[cfg(desktop)]
use platform_lifecycle::*;
#[cfg(desktop)]
use quick_chat_shortcut::*;
#[cfg(desktop)]
use reliability_metrics::*;
#[cfg(all(test, desktop))]
use shell_open_commands::{launch_update_release_url_with, launch_x_oauth_url_with_window};
#[cfg(desktop)]
use shell_open_commands::{
    open_tailscale_app, open_update_release_url, open_x_oauth_url, shell_open,
    shell_pick_directory, shell_reveal_path,
};
#[cfg(desktop)]
use shell_open_helpers::{
    normalize_picked_directory, validate_shell_open_url,
    reveal_opens_as_folder, validate_shell_reveal_path, validate_update_release_url,
    validate_x_oauth_url, windows_system32_binary,
};
#[cfg(desktop)]
use sidecar_auth::*;
#[cfg(desktop)]
use sidecar_discovery::*;
#[cfg(desktop)]
use sidecar_lifecycle::*;
#[cfg(desktop)]
use sidecar_startup::*;
#[cfg(desktop)]
use sidecar_supervisor::*;
#[cfg(desktop)]
use window_geometry::*;
