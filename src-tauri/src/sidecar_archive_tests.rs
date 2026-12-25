use super::*;
use std::os::windows::fs::OpenOptionsExt;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Barrier,
};
use zstd::stream::{read::Decoder as TestZstdDecoder, write::Encoder as ZstdEncoder};

fn test_root(name: &str) -> PathBuf {
    let root = std::env::temp_dir().join(format!(
        "covencave-sidecar-{name}-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("test clock")
            .as_nanos()
    ));
    fs::create_dir_all(&root).expect("create test root");
    root
}

fn fixture_files() -> Vec<(&'static str, &'static [u8])> {
    fixture_files_with_build(b"fixture-build")
}

fn fixture_files_with_build(build_id: &'static [u8]) -> Vec<(&'static str, &'static [u8])> {
    vec![
        ("server.mjs", b"console.log('fixture')"),
        (".next/required-server-files.json", b"{}"),
        (".next/BUILD_ID", build_id),
        ("node_modules/@next/env/package.json", b"{}"),
        ("node_modules/@swc/helpers/package.json", b"{}"),
        (
            "node_modules/@swc/helpers/cjs/_interop_require_default.cjs",
            b"fixture",
        ),
        ("node_modules/node-pty/package.json", b"{}"),
        ("node_modules/sharp/package.json", b"{}"),
    ]
}

fn write_fixture(root: &Path) -> (PathBuf, PathBuf, SidecarArchiveManifest) {
    write_fixture_with_build(root, b"fixture-build")
}

fn write_fixture_with_build(
    root: &Path,
    build_id: &'static [u8],
) -> (PathBuf, PathBuf, SidecarArchiveManifest) {
    let source = root.join("source");
    fs::create_dir(&source).expect("create fixture source");
    let files = fixture_files_with_build(build_id);
    for (path, contents) in &files {
        let destination = source.join(path);
        fs::create_dir_all(destination.parent().expect("fixture parent"))
            .expect("create fixture parent");
        fs::write(destination, contents).expect("write fixture file");
    }

    let archive_path = root.join("server.tar.zst");
    let archive_file = File::create(&archive_path).expect("create archive");
    let encoder = ZstdEncoder::new(archive_file, 3).expect("create zstd encoder");
    let mut archive = tar::Builder::new(encoder);
    archive
        .append_dir_all(".", &source)
        .expect("append fixture tree");
    let encoder = archive.into_inner().expect("finish tar");
    encoder.finish().expect("finish zstd");
    let archive_file = File::open(&archive_path).expect("open archive for payload digest");
    let decoder = TestZstdDecoder::new(archive_file).expect("open fixture zstd stream");
    let mut payload_reader = HashingReader::new(decoder);
    io::copy(&mut payload_reader, &mut io::sink()).expect("hash fixture payload");
    let payload_sha256 = payload_reader.finish();
    let (file_count, directory_count, unpacked_bytes, tree_sha256) =
        tree_metrics(&source).expect("fixture metrics");
    let manifest = SidecarArchiveManifest {
        schema_version: MANIFEST_SCHEMA_VERSION,
        archive_format: ARCHIVE_FORMAT.to_string(),
        payload_sha256,
        tree_sha256,
        archive_sha256: sha256_file(&archive_path).expect("fixture digest"),
        archive_bytes: fs::metadata(&archive_path).expect("archive metadata").len(),
        unpacked_bytes,
        file_count,
        directory_count,
    };
    let manifest_path = root.join("manifest.json");
    fs::write(
        &manifest_path,
        serde_json::to_vec(&serde_json::json!({
            "schemaVersion": manifest.schema_version,
            "archiveFormat": manifest.archive_format.clone(),
            "payloadSha256": manifest.payload_sha256.clone(),
            "treeSha256": manifest.tree_sha256.clone(),
            "archiveSha256": manifest.archive_sha256.clone(),
            "archiveBytes": manifest.archive_bytes,
            "unpackedBytes": manifest.unpacked_bytes,
            "fileCount": manifest.file_count,
            "directoryCount": manifest.directory_count,
        }))
        .expect("serialize manifest"),
    )
    .expect("write manifest");
    (archive_path, manifest_path, manifest)
}

fn create_required_runtime(root: &Path) {
    for relative in REQUIRED_RUNTIME_PATHS {
        let target = root.join(relative);
        if relative.ends_with("/_") {
            fs::create_dir_all(target).expect("create required runtime directory");
        } else {
            fs::create_dir_all(target.parent().expect("required runtime parent"))
                .expect("create required runtime parent");
            fs::write(target, b"fixture").expect("write required runtime file");
        }
    }
}

fn create_ready_runtime(root: &Path, manifest: &SidecarArchiveManifest) {
    create_required_runtime(root);
    let marker = CompletionMarker {
        schema_version: MANIFEST_SCHEMA_VERSION,
        payload_sha256: manifest.payload_sha256.clone(),
        tree_sha256: manifest.tree_sha256.clone(),
    };
    fs::write(
        root.join(".complete.json"),
        serde_json::to_vec(&marker).expect("serialize completion marker"),
    )
    .expect("write completion marker");
}

fn activation_fixture(name: &str) -> (PathBuf, PathBuf, PathBuf, SidecarArchiveManifest) {
    let root = test_root(name);
    let (_, _, manifest) = write_fixture(&root);
    let cache = root.join("cache");
    let staging = cache.join(".extract-test");
    let destination = cache.join(cache_key(&manifest));
    create_ready_runtime(&staging, &manifest);
    fs::write(staging.join("extraction-id"), b"verified-once").expect("write extraction identity");
    (root, staging, destination, manifest)
}

#[test]
fn extracts_atomically_and_reuses_complete_cache() {
    let root = test_root("extract");
    let (archive, manifest, _) = write_fixture(&root);
    let cache = root.join("cache");
    let runtime = prepare_runtime_from_files(&archive, &manifest, &cache).expect("extract runtime");
    assert!(runtime.join("server.mjs").is_file());
    assert!(runtime.join(".complete.json").is_file());

    fs::remove_file(&archive).expect("remove archive after first extraction");
    assert_eq!(
        prepare_runtime_from_files(&archive, &manifest, &cache).expect("reuse cache"),
        runtime
    );
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn same_payload_is_reused_across_package_versions() {
    let root = test_root("cross-version");
    let version_a = root.join("version-a");
    let version_b = root.join("version-b");
    fs::create_dir_all(&version_a).expect("create version a");
    fs::create_dir_all(&version_b).expect("create version b");
    let (archive_a, manifest_a, manifest) = write_fixture(&version_a);
    let archive_b = version_b.join("server.tar.zst");
    let manifest_b = version_b.join("manifest.json");
    fs::copy(&archive_a, &archive_b).expect("copy archive to version b");
    fs::copy(&manifest_a, &manifest_b).expect("copy manifest to version b");
    let cache = root.join("cache");

    let runtime_a = prepare_runtime_from_files(&archive_a, &manifest_a, &cache)
        .expect("prepare version a runtime");
    fs::remove_file(&archive_b).expect("remove version b archive to prove cache reuse");
    let runtime_b = prepare_runtime_from_files(&archive_b, &manifest_b, &cache)
        .expect("reuse payload cache for version b");

    assert_eq!(runtime_b, runtime_a);
    assert_eq!(
        runtime_a.file_name().and_then(|name| name.to_str()),
        Some(cache_key(&manifest).as_str())
    );
    assert!(!runtime_a.to_string_lossy().contains("version-a"));
    assert!(!runtime_a.to_string_lossy().contains("version-b"));
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn concurrent_preparations_extract_once_under_the_process_lock() {
    let root = test_root("concurrent");
    let (archive, manifest, _) = write_fixture(&root);
    let cache = root.join("cache");
    let barrier = Arc::new(Barrier::new(8));
    let probes = Arc::new(AtomicUsize::new(0));
    let mut workers = Vec::new();
    for _ in 0..8 {
        let archive = archive.clone();
        let manifest = manifest.clone();
        let cache = cache.clone();
        let barrier = Arc::clone(&barrier);
        let probes = Arc::clone(&probes);
        workers.push(thread::spawn(move || {
            barrier.wait();
            prepare_runtime_from_files_with_space(&archive, &manifest, &cache, &|_| {
                probes.fetch_add(1, Ordering::SeqCst);
                Ok(u64::MAX)
            })
        }));
    }

    let runtimes: Vec<PathBuf> = workers
        .into_iter()
        .map(|worker| {
            worker
                .join()
                .expect("join preparation worker")
                .expect("prepare runtime")
        })
        .collect();
    assert!(runtimes.iter().all(|runtime| runtime == &runtimes[0]));
    assert_eq!(
        probes.load(Ordering::SeqCst),
        1,
        "only the lock winner may extract"
    );
    // Exactly one generation; the lease directory is cache metadata.
    assert_eq!(
        fs::read_dir(&cache)
            .expect("read cache")
            .filter_map(Result::ok)
            .filter(|entry| entry.path().is_dir()
                && entry.file_name() != crate::sidecar_runtime_retention::LEASE_DIR_NAME)
            .count(),
        1
    );
    assert!(
        cache
            .join(crate::sidecar_runtime_retention::LEASE_DIR_NAME)
            .is_dir(),
        "every preparation must lease its generation"
    );
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn activation_retries_transient_access_denied_without_reextracting() {
    let (root, staging, destination, manifest) = activation_fixture("activation-retry-once");
    let mut attempts = 0;
    let mut waited = Vec::new();

    activate_extracted_cache_with(
        &staging,
        &destination,
        &manifest,
        |source, destination| {
            attempts += 1;
            if attempts == 1 {
                Err(io::Error::from_raw_os_error(ERROR_ACCESS_DENIED as i32))
            } else {
                fs::rename(source, destination)
            }
        },
        |delay| waited.push(delay),
    )
    .expect("retry transient access denial");

    assert_eq!(attempts, 2);
    assert_eq!(waited, vec![ACTIVATION_RETRY_DELAYS[0]]);
    assert_eq!(
        fs::read(destination.join("extraction-id")).expect("read moved extraction identity"),
        b"verified-once"
    );
    assert!(!staging.exists());
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn activation_retries_multiple_sharing_violations_within_bound() {
    let (root, staging, destination, manifest) = activation_fixture("activation-retry-many");
    let mut attempts = 0;
    let mut waited = Vec::new();

    activate_extracted_cache_with(
        &staging,
        &destination,
        &manifest,
        |source, destination| {
            attempts += 1;
            if attempts <= 3 {
                Err(io::Error::from_raw_os_error(ERROR_SHARING_VIOLATION as i32))
            } else {
                fs::rename(source, destination)
            }
        },
        |delay| waited.push(delay),
    )
    .expect("retry bounded sharing violations");

    assert_eq!(attempts, 4);
    assert_eq!(waited.as_slice(), &ACTIVATION_RETRY_DELAYS[..3]);
    assert!(cache_is_ready(&destination, &manifest));
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn activation_exhausts_bounded_access_denied_retries() {
    let (root, staging, destination, manifest) = activation_fixture("activation-exhausted");
    let mut attempts = 0;
    let mut waited = Vec::new();

    let error = activate_extracted_cache_with(
        &staging,
        &destination,
        &manifest,
        |_, _| {
            attempts += 1;
            Err(io::Error::from_raw_os_error(ERROR_ACCESS_DENIED as i32))
        },
        |delay| waited.push(delay),
    )
    .expect_err("permanent access denial must remain an error");

    assert_eq!(attempts, ACTIVATION_RETRY_DELAYS.len() + 1);
    assert_eq!(waited.as_slice(), &ACTIVATION_RETRY_DELAYS);
    assert!(error.contains("after 6 attempt(s)"));
    assert!(error.contains("raw OS error: Some(5)"));
    assert!(!staging.exists(), "failed staging should be cleaned");
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn activation_does_not_retry_unrelated_errors() {
    let (root, staging, destination, manifest) = activation_fixture("activation-unrelated");
    let mut attempts = 0;
    let mut waited = Vec::new();

    let error = activate_extracted_cache_with(
        &staging,
        &destination,
        &manifest,
        |_, _| {
            attempts += 1;
            Err(io::Error::from_raw_os_error(2))
        },
        |delay| waited.push(delay),
    )
    .expect_err("unrelated errors must fail immediately");

    assert_eq!(attempts, 1);
    assert!(waited.is_empty());
    assert!(error.contains("raw OS error: Some(2)"));
    assert!(!staging.exists(), "failed staging should be cleaned");
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn activation_reuses_a_valid_concurrent_destination() {
    let (root, staging, destination, manifest) = activation_fixture("activation-concurrent");
    let mut attempts = 0;
    let mut waited = Vec::new();

    activate_extracted_cache_with(
        &staging,
        &destination,
        &manifest,
        |_, _| {
            attempts += 1;
            create_ready_runtime(&destination, &manifest);
            Err(io::Error::from_raw_os_error(ERROR_SHARING_VIOLATION as i32))
        },
        |delay| waited.push(delay),
    )
    .expect("reuse a concurrently completed destination");

    assert_eq!(attempts, 1);
    assert!(waited.is_empty());
    assert!(cache_is_ready(&destination, &manifest));
    assert!(!staging.exists(), "redundant staging should be retired");
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn activation_never_trusts_an_incomplete_concurrent_destination() {
    let (root, staging, destination, manifest) = activation_fixture("activation-incomplete");
    let mut attempts = 0;

    let error = activate_extracted_cache_with(
        &staging,
        &destination,
        &manifest,
        |_, _| {
            attempts += 1;
            if attempts == 1 {
                fs::create_dir(&destination).expect("create incomplete destination");
                fs::write(destination.join("partial"), b"partial")
                    .expect("write incomplete destination");
            }
            Err(io::Error::from_raw_os_error(ERROR_SHARING_VIOLATION as i32))
        },
        |_| {},
    )
    .expect_err("an incomplete destination must never be reused");

    assert_eq!(attempts, ACTIVATION_RETRY_DELAYS.len() + 1);
    assert!(error.contains("after 6 attempt(s)"));
    assert!(!cache_is_ready(&destination, &manifest));
    assert!(destination.join("partial").is_file());
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn activation_surfaces_staging_cleanup_failure() {
    let (root, staging, destination, manifest) = activation_fixture("activation-cleanup");
    let held_child = OpenOptions::new()
        .read(true)
        .share_mode(0x0000_0001 | 0x0000_0002)
        .open(staging.join("server.mjs"))
        .expect("hold extracted child without delete sharing");

    let error = activate_extracted_cache_with(
        &staging,
        &destination,
        &manifest,
        |_, _| Err(io::Error::from_raw_os_error(ERROR_ACCESS_DENIED as i32)),
        |_| {},
    )
    .expect_err("permanent contention must fail");

    assert!(error.contains("staging cleanup also failed"));
    assert!(error.contains("raw OS error: Some(5)"));
    let cleanup_detail = error
        .split("staging cleanup also failed")
        .nth(1)
        .expect("cleanup detail should be present");
    assert!(
        !cleanup_detail.contains(root.to_string_lossy().as_ref()),
        "cleanup diagnostics must not include the full cache path"
    );
    assert!(staging.exists(), "failed cleanup must not be hidden");
    drop(held_child);
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn native_activation_recovers_after_no_delete_share_handle_releases() {
    let (root, staging, destination, manifest) = activation_fixture("activation-native-handle");
    let held_child = OpenOptions::new()
        .read(true)
        .share_mode(0x0000_0001 | 0x0000_0002)
        .open(staging.join("server.mjs"))
        .expect("hold extracted child without delete sharing");
    let mut held_child = Some(held_child);
    let mut attempts = 0;
    let mut raw_errors = Vec::new();

    activate_extracted_cache_with(
        &staging,
        &destination,
        &manifest,
        |source, destination| {
            attempts += 1;
            let result = fs::rename(source, destination);
            if let Err(error) = &result {
                raw_errors.push(error.raw_os_error());
            }
            result
        },
        |_| drop(held_child.take()),
    )
    .expect("recover after the external handle is released");

    assert_eq!(attempts, 2);
    assert_eq!(raw_errors, vec![Some(ERROR_ACCESS_DENIED as i32)]);
    assert!(cache_is_ready(&destination, &manifest));
    assert!(!staging.exists());
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn low_space_preflight_fails_before_creating_staging() {
    let root = test_root("low-space");
    let (archive, manifest_path, manifest) = write_fixture(&root);
    let cache = root.join("cache");
    let required = required_free_space(&manifest).expect("required space");
    let error = prepare_runtime_from_files_with_space(&archive, &manifest_path, &cache, &|_| {
        Ok(required - 1)
    })
    .expect_err("low free space must fail");

    assert!(error.contains("not enough free space"));
    assert!(
        error.contains("MB available"),
        "available space must use readable units: {error}"
    );
    assert!(
        error.contains("MB required"),
        "required space must use readable units: {error}"
    );
    assert!(
        !error.contains("bytes"),
        "raw bytes are not useful recovery guidance: {error}"
    );
    assert!(!cache.join(cache_key(&manifest)).exists());
    assert!(!fs::read_dir(&cache)
        .expect("read cache")
        .filter_map(Result::ok)
        .any(|entry| entry.file_name().to_string_lossy().starts_with(".extract-")));
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn replaces_an_incomplete_destination() {
    let root = test_root("incomplete");
    let (archive, manifest_path, manifest) = write_fixture(&root);
    let cache = root.join("cache");
    fs::create_dir_all(&cache).expect("create cache");
    let destination = cache.join(cache_key(&manifest));
    fs::create_dir(&destination).expect("create incomplete destination");
    fs::write(destination.join("partial"), b"partial").expect("write partial file");

    let runtime = prepare_runtime_from_files(&archive, &manifest_path, &cache)
        .expect("replace incomplete cache");
    assert!(!runtime.join("partial").exists());
    assert!(runtime.join("server.mjs").is_file());
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn recovers_a_damaged_cache_and_cleans_orphaned_staging() {
    let root = test_root("recovery");
    let (archive, manifest_path, manifest) = write_fixture(&root);
    let cache = root.join("cache");
    let runtime = prepare_runtime_from_files(&archive, &manifest_path, &cache)
        .expect("prepare initial runtime");
    fs::remove_file(runtime.join("server.mjs")).expect("damage cached runtime");
    let orphan = cache.join(format!(".extract-{}-orphan", cache_key(&manifest)));
    fs::create_dir(&orphan).expect("create orphaned staging directory");
    fs::write(orphan.join("partial"), b"partial").expect("write orphaned staging file");

    let recovered = prepare_runtime_from_files(&archive, &manifest_path, &cache)
        .expect("recover damaged runtime");
    assert_eq!(recovered, runtime);
    assert!(recovered.join("server.mjs").is_file());
    assert!(!orphan.exists());
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn cache_hit_trusts_verified_marker_without_rehashing_runtime_tree() {
    let root = test_root("constant-time-cache-hit");
    let (archive, manifest_path, _) = write_fixture(&root);
    let cache = root.join("cache");
    let runtime = prepare_runtime_from_files(&archive, &manifest_path, &cache)
        .expect("prepare initial runtime");
    let helper = runtime.join("node_modules/@swc/helpers/cjs/_interop_require_default.cjs");
    fs::write(&helper, b"corrupt").expect("corrupt non-sentinel file with same byte length");
    fs::remove_file(&archive).expect("remove archive to require a cache hit");

    let reused = prepare_runtime_from_files(&archive, &manifest_path, &cache)
        .expect("reuse runtime from its verified completion marker");
    assert_eq!(reused, runtime);
    assert_eq!(
        fs::read(reused.join("node_modules/@swc/helpers/cjs/_interop_require_default.cjs"))
            .expect("read untouched helper"),
        b"corrupt",
        "cache hits must not traverse and re-hash unrelated runtime files"
    );
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn tree_digest_matches_the_archive_writer_contract() {
    let root = test_root("tree-digest-contract");
    fs::create_dir_all(root.join("a-first")).expect("create digest fixture directory");
    fs::write(root.join("a-first/entry.txt"), b"first\n").expect("write first fixture");
    fs::write(root.join("z-last.txt"), b"last\n").expect("write last fixture");

    let (_, _, _, digest) = tree_metrics(&root).expect("hash fixture tree");
    assert_eq!(
        digest,
        "8b1ba9bbae7c87757dcb92c97532285d679785504c65a52af139e5457ca203a7"
    );
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn rejects_a_corrupt_archive_without_activating_it() {
    let root = test_root("corrupt");
    let (archive, manifest, _) = write_fixture(&root);
    fs::write(&archive, b"not a zstd archive").expect("corrupt archive");
    let cache = root.join("cache");
    let error = prepare_runtime_from_files(&archive, &manifest, &cache)
        .expect_err("corrupt archive must fail");
    assert!(error.contains("size does not match") || error.contains("SHA-256"));
    assert!(
        !cache.exists()
            || !fs::read_dir(&cache)
                .expect("read cache")
                .filter_map(Result::ok)
                .any(|entry| entry.path().is_dir())
    );
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn rejects_a_payload_digest_mismatch_without_activation() {
    let root = test_root("payload-digest");
    let (archive, manifest_path, _) = write_fixture(&root);
    let mut manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_path).expect("read manifest"))
            .expect("parse manifest");
    manifest["payloadSha256"] = serde_json::json!("0".repeat(64));
    fs::write(
        &manifest_path,
        serde_json::to_vec(&manifest).expect("serialize mismatched manifest"),
    )
    .expect("write mismatched manifest");
    let cache = root.join("cache");

    let error = prepare_runtime_from_files(&archive, &manifest_path, &cache)
        .expect_err("payload digest mismatch must fail");
    assert!(error.contains("payload SHA-256"));
    assert!(!fs::read_dir(&cache)
        .expect("read cache")
        .filter_map(Result::ok)
        .any(|entry| entry.path().is_dir()));

    // Single-pass archive verification must also reject a mismatched archiveSha256
    // without leaving staging or activating the cache.
    let root_b = root.join("archive-digest");
    fs::create_dir_all(&root_b).expect("create archive digest root");
    let (archive_b, manifest_path_b, _) = write_fixture(&root_b);
    let mut manifest_b: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_path_b).expect("read manifest"))
            .expect("parse manifest");
    manifest_b["archiveSha256"] = serde_json::json!("f".repeat(64));
    fs::write(
        &manifest_path_b,
        serde_json::to_vec(&manifest_b).expect("serialize mismatched manifest"),
    )
    .expect("write mismatched manifest");
    let cache_b = root.join("cache-archive-digest");
    let error_b = prepare_runtime_from_files(&archive_b, &manifest_path_b, &cache_b)
        .expect_err("archive digest mismatch must fail");
    assert!(error_b.contains("archive SHA-256"));
    assert!(!fs::read_dir(&cache_b)
        .expect("read cache")
        .filter_map(Result::ok)
        .any(|entry| entry.path().is_dir()));
    fs::remove_dir_all(root).expect("remove test root");
}

fn write_complete_marker(runtime: &Path, payload: char, tree: char) {
    fs::write(
        runtime.join(".complete.json"),
        serde_json::to_vec(&CompletionMarker {
            schema_version: MANIFEST_SCHEMA_VERSION,
            payload_sha256: payload.to_string().repeat(64),
            tree_sha256: tree.to_string().repeat(64),
        })
        .expect("serialize marker"),
    )
    .expect("write marker");
}

#[test]
fn two_updates_leave_two_runtime_generations() {
    let root = test_root("two-updates");
    let cache = root.join("cache");
    let mut generations = Vec::new();
    let builds: [&'static [u8]; 3] = [b"build-1", b"build-2", b"build-3"];
    for (index, build_id) in builds.into_iter().enumerate() {
        let version = root.join(format!("version-{index}"));
        fs::create_dir_all(&version).expect("create version");
        let (archive, manifest, _) = write_fixture_with_build(&version, build_id);
        let (runtime, lease) = prepare_leased_runtime_from_files(&archive, &manifest, &cache)
            .expect("prepare version runtime");
        // Record activity explicitly so the rollback choice does not depend
        // on wall-clock resolution between back-to-back preparations.
        drop(lease);
        let name = runtime
            .file_name()
            .and_then(|name| name.to_str())
            .expect("generation name")
            .to_string();
        let lease = crate::sidecar_runtime_retention::acquire_runtime_lease_at(
            &cache,
            &name,
            1_000 * (index as u128 + 1),
        )
        .expect("record version activity");
        // Startup cleanup runs after the sidecar is ready, then the app
        // exits for the next update.
        cleanup_stale_sidecar_runtimes(&runtime);
        generations.push(runtime);
        if index < 2 {
            drop(lease);
        } else {
            let remaining: Vec<_> = fs::read_dir(&cache)
                .expect("list cache")
                .filter_map(Result::ok)
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .filter(|name| !name.starts_with('.'))
                .collect();
            assert_eq!(remaining.len(), 2, "remaining generations: {remaining:?}");
            assert!(
                !generations[0].exists(),
                "a generation two updates old must be reclaimed"
            );
            assert!(
                generations[1].exists(),
                "the previous generation is the rollback copy"
            );
            assert!(
                generations[2].exists(),
                "the current generation must survive"
            );
            drop(lease);
        }
    }
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn cleanup_retains_leased_generations_beyond_the_rollback_copy() {
    let root = test_root("rollback");
    let current = root.join("v2-current");
    create_required_runtime(&current);
    write_complete_marker(&current, 'a', 'c');
    let older = root.join("v2-older");
    create_required_runtime(&older);
    write_complete_marker(&older, 'b', 'd');
    let legacy = root.join("legacy");
    create_required_runtime(&legacy);
    fs::write(
        legacy.join(".complete.json"),
        serde_json::to_vec(&serde_json::json!({
            "schemaVersion": 1,
            "packageVersion": "0.0.173",
            "archiveSha256": "c".repeat(64),
        }))
        .expect("serialize legacy marker"),
    )
    .expect("write legacy marker");
    let incomplete = root.join("incomplete");
    fs::create_dir(&incomplete).expect("create incomplete cache");

    let running_older_copy =
        crate::sidecar_runtime_retention::acquire_runtime_lease_at(&root, "v2-older", 1_000)
            .expect("lease older generation");
    drop(
        crate::sidecar_runtime_retention::acquire_runtime_lease_at(&root, "legacy", 2_000)
            .expect("record legacy activity"),
    );
    let current_lease =
        crate::sidecar_runtime_retention::acquire_runtime_lease_at(&root, "v2-current", 3_000)
            .expect("lease current generation");

    cleanup_stale_sidecar_runtimes(&current);
    assert!(
        !incomplete.exists(),
        "incomplete generations are still removed"
    );
    assert!(
        legacy.exists(),
        "the newest other generation is the rollback copy"
    );
    assert!(
        older.exists(),
        "a generation a running app holds must never be retired"
    );
    assert!(
        root.join(crate::sidecar_runtime_retention::LEASE_DIR_NAME)
            .join("v2-current")
            .exists(),
        "cleanup must not treat the lease directory as an incomplete generation"
    );

    drop(running_older_copy);
    cleanup_stale_sidecar_runtimes(&current);
    assert!(
        !older.exists(),
        "an unleased generation beyond the rollback copy is retired"
    );
    assert!(legacy.exists());
    assert!(current.exists());
    drop(current_lease);
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn cleanup_skips_retirement_while_cache_lock_is_held() {
    let root = test_root("cleanup-lock");
    let current = root.join("current");
    let incomplete = root.join("incomplete");
    create_required_runtime(&current);
    fs::create_dir(&incomplete).expect("create incomplete cache");
    let lock = acquire_cache_lock(&root).expect("hold cache lock");

    cleanup_stale_sidecar_runtimes(&current);
    assert!(
        incomplete.exists(),
        "contended cleanup must not mutate caches"
    );

    drop(lock);
    cleanup_stale_sidecar_runtimes(&current);
    assert!(
        !incomplete.exists(),
        "coordinated cleanup should resume after unlock"
    );
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn manifest_limits_are_enforced_before_extraction() {
    let root = test_root("limits");
    let (_, manifest_path, _) = write_fixture(&root);
    let mut value: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_path).expect("read manifest"))
            .expect("parse manifest");
    value["fileCount"] = serde_json::json!(MAX_FILE_COUNT + 1);
    fs::write(
        &manifest_path,
        serde_json::to_vec(&value).expect("serialize oversized manifest"),
    )
    .expect("write oversized manifest");
    assert!(read_manifest(&manifest_path)
        .expect_err("oversized manifest must fail")
        .contains("file count"));
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn manifest_accepts_the_current_runtime_file_count_budget() {
    let root = test_root("file-count-budget");
    let (_, manifest_path, _) = write_fixture(&root);
    let mut value: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_path).expect("read manifest"))
            .expect("parse manifest");
    value["fileCount"] = serde_json::json!(5_250);
    fs::write(
        &manifest_path,
        serde_json::to_vec(&value).expect("serialize budget manifest"),
    )
    .expect("write budget manifest");
    assert_eq!(
        read_manifest(&manifest_path)
            .expect("current runtime file-count budget should be accepted")
            .file_count,
        5_250
    );
    fs::remove_dir_all(root).expect("remove test root");
}

#[test]
fn extracts_the_built_windows_archive_when_available() {
    let archive_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("server-archive");
    let archive = archive_dir.join("server.tar.zst");
    let manifest = archive_dir.join("manifest.json");
    if !archive.is_file() || !manifest.is_file() {
        // Plain cargo test/check runs do not build release resources. The
        // Windows sidecar-runtime CI leg builds them before this test.
        return;
    }
    let root = test_root("built-archive");
    let runtime = prepare_runtime_from_files(&archive, &manifest, &root)
        .expect("extract built Windows archive with production code");
    assert!(runtime_has_required_files(&runtime));
    fs::remove_dir_all(root).expect("remove built archive fixture");
}
