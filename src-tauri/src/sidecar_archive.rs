use fs2::FileExt as Fs2FileExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::Manager;
use windows_sys::Win32::Foundation::{ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION};

use crate::sidecar_runtime_retention::{
    acquire_runtime_lease, retire_complete_generations, RuntimeLease, LEASE_DIR_NAME,
};

// `sidecar_archive` is itself a file module. Keep the extracted siblings at
// `src/` so the native-host module layout stays flat on every target.
#[path = "sidecar_archive_cache.rs"]
mod sidecar_archive_cache;
#[path = "sidecar_archive_cleanup.rs"]
mod sidecar_archive_cleanup;
#[path = "sidecar_archive_extraction.rs"]
mod sidecar_archive_extraction;
#[path = "sidecar_archive_manifest.rs"]
mod sidecar_archive_manifest;
#[path = "sidecar_archive_preparation.rs"]
mod sidecar_archive_preparation;

use sidecar_archive_cache::{
    acquire_cache_lock, cleanup_staging_before_extraction, create_staging_directory,
    remove_cache_path, remove_cache_path_io, required_free_space, try_acquire_cache_lock,
};
pub(crate) use sidecar_archive_cleanup::cleanup_stale_sidecar_runtimes;
use sidecar_archive_extraction::extract_archive;
#[cfg(test)]
use sidecar_archive_extraction::tree_metrics;
#[cfg(test)]
use sidecar_archive_manifest::ARCHIVE_FORMAT;
use sidecar_archive_manifest::{
    cache_key, is_sha256, read_manifest, SidecarArchiveManifest, MANIFEST_SCHEMA_VERSION,
    MAX_FILE_COUNT, MAX_UNPACKED_BYTES,
};
use sidecar_archive_preparation::prepare_leased_runtime_from_files;
#[cfg(test)]
use sidecar_archive_preparation::{
    activate_extracted_cache_with, prepare_runtime_from_files,
    prepare_runtime_from_files_with_space, ACTIVATION_RETRY_DELAYS,
};

const MIN_FREE_SPACE_RESERVE_BYTES: u64 = 64 * 1024 * 1024;
const CACHE_LOCK_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const CACHE_LOCK_RETRY: Duration = Duration::from_millis(100);
const STALE_EXTRACTION_AGE: Duration = Duration::from_secs(24 * 60 * 60);
// Each entry must also be a required regular file in `verifySidecarRuntime`
// (scripts/sidecar-runtime-closure.mjs), so the bundler never prunes a path the
// extractor demands. The closure test pins that.
const REQUIRED_RUNTIME_PATHS: [&str; 7] = [
    "server.mjs",
    ".next/required-server-files.json",
    ".next/BUILD_ID",
    "node_modules/@next/env/package.json",
    "node_modules/@swc/helpers/package.json",
    "node_modules/node-pty/package.json",
    "node_modules/sharp/package.json",
];

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CompletionMarker {
    schema_version: u32,
    payload_sha256: String,
    tree_sha256: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredCompletionMarker {
    schema_version: u32,
    #[serde(default)]
    payload_sha256: Option<String>,
    #[serde(default)]
    tree_sha256: Option<String>,
    #[serde(default)]
    package_version: Option<String>,
    #[serde(default)]
    archive_sha256: Option<String>,
}

struct HashingReader<R> {
    inner: R,
    hasher: Sha256,
}

impl<R> HashingReader<R> {
    fn new(inner: R) -> Self {
        Self {
            inner,
            hasher: Sha256::new(),
        }
    }

    fn finish(self) -> String {
        hex_digest(self.hasher.finalize())
    }

    fn finish_with_inner(self) -> (String, R) {
        (hex_digest(self.hasher.finalize()), self.inner)
    }
}

impl<R: Read> Read for HashingReader<R> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let read = self.inner.read(buffer)?;
        self.hasher.update(&buffer[..read]);
        Ok(read)
    }
}

fn hex_digest(digest: impl AsRef<[u8]>) -> String {
    digest
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[cfg(test)]
fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path)
        .map_err(|error| format!("could not open sidecar archive {}: {error}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| format!("could not hash sidecar archive: {error}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hex_digest(hasher.finalize()))
}

fn runtime_has_required_files(root: &Path) -> bool {
    REQUIRED_RUNTIME_PATHS
        .iter()
        .all(|relative| root.join(relative).exists())
}

fn cache_is_ready(destination: &Path, manifest: &SidecarArchiveManifest) -> bool {
    // The marker is written only after extraction has passed a full tree hash
    // and is moved into this content-addressed destination atomically. Trust
    // that durable commit record on later launches: re-hashing the runtime here
    // makes every Windows startup read thousands of files before the sidecar can
    // start (and is especially expensive under real-time antivirus scanning).
    // Required entrypoints are still checked so common partial-cache damage is
    // repaired automatically.
    //
    // Deep-verify consideration (cave-7kay): this warm-path trust lives in
    // user-writable LocalAppData, which is acceptable because the
    // authoritative archive sits in admin-protected Program Files and any
    // failed check funnels back into the fully verified extraction path. For
    // paranoid/enterprise installs an opt-in deep-verify mode would slot in
    // here — re-hash the cached tree against manifest.tree_sha256 before
    // trusting the marker — at the cost of exactly the full-tree read this
    // fast path exists to avoid. Weigh it against real-time AV overhead
    // before wiring such a flag.
    if !runtime_has_required_files(destination) {
        return false;
    }
    let marker = match fs::read_to_string(destination.join(".complete.json")) {
        Ok(contents) => contents,
        Err(_) => return false,
    };
    match serde_json::from_str::<CompletionMarker>(&marker) {
        Ok(marker) => {
            marker.schema_version == MANIFEST_SCHEMA_VERSION
                && marker.payload_sha256 == manifest.payload_sha256
                && marker.tree_sha256 == manifest.tree_sha256
        }
        Err(_) => false,
    }
}

static PROCESS_RUNTIME_LEASES: std::sync::Mutex<Vec<RuntimeLease>> =
    std::sync::Mutex::new(Vec::new());

pub(crate) fn prepare_sidecar_runtime(
    app: &tauri::AppHandle,
    resource_dir: &Path,
) -> Result<PathBuf, String> {
    let archive_dir = resource_dir.join("resources").join("server-archive");
    let archive_path = archive_dir.join("server.tar.zst");
    let manifest_path = archive_dir.join("manifest.json");
    let cache_root = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("could not resolve sidecar cache directory: {error}"))?
        .join("sidecar-runtime");
    let started = Instant::now();
    let (runtime, lease) =
        prepare_leased_runtime_from_files(&archive_path, &manifest_path, &cache_root)?;
    // Hold the lease until this process exits so another app's startup
    // cleanup cannot retire the generation this one serves. Sidecar revival
    // re-prepares and adds a lease; the extra handles are released at exit.
    PROCESS_RUNTIME_LEASES
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .push(lease);
    log::info!(
        "[cave] Windows sidecar runtime ready at {} in {:.2?}",
        runtime.display(),
        started.elapsed()
    );
    Ok(runtime)
}

#[cfg(test)]
#[path = "sidecar_archive_tests.rs"]
mod tests;
