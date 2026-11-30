"""Exercise the installed writer and the existing native Windows extraction test with full boundary archives."""
import json
import os
import shutil
import subprocess
from pathlib import Path

root = Path.cwd()
tmp = Path(os.environ["RUNNER_TEMP"]) / "sidecar-boundary"
tmp.mkdir()
source = tmp / "input"
source.mkdir()
writer = root / "scripts/sidecar-archive-manifest.mjs"
budget = json.loads((writer.parent / "sidecar-runtime-budget.json").read_text())["fileCount"]
required = ["server.mjs", ".next/required-server-files.json", ".next/BUILD_ID",
            "node_modules/@next/env/package.json", "node_modules/@swc/helpers/package.json",
            "node_modules/node-pty/package.json", "node_modules/sharp/package.json"]
for name in required:
    p = source / name
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(b"fixture")
for i in range(budget - len(required)):
    (source / f"file-{i:05d}").write_bytes(b"x")
fixtures = root / "src-tauri/resources/server-archive"
backup = tmp / "original"
fixtures.rename(backup)
fixtures.mkdir()
archive = fixtures / "server.tar.zst"
manifest = fixtures / "manifest.json"
def run(args, expected=0, message=None):
    result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",errors="replace")
    print(result.stdout[-12000:], flush=True)
    if (result.returncode == 0) != (expected == 0) or (message and message not in result.stdout):
        raise RuntimeError(f"unexpected result for {args}: exit {result.returncode}")
native = ["cargo","test","--release","--locked","--manifest-path","src-tauri/Cargo.toml","--lib",
          "sidecar_archive::tests::extracts_the_built_windows_archive_when_available","--","--exact","--nocapture"]
try:
    run(["node",writer,source,archive,manifest])
    assert archive.is_file() and json.loads(manifest.read_text())["fileCount"] == budget
    run(native, message="1 passed; 0 failed")
    print(f"BOUNDARY reader extracted {budget} regular files with verified manifest and runtime entry points", flush=True)
    (source/"one-more").write_bytes(b"x")
    temporary = tmp/"over.tar.zst"
    run(["node",writer,source,temporary,tmp/"over.json"],1,f"fileCount {budget+1} exceeds budget {budget}")
    assert not temporary.exists() and not (tmp/"over.json").exists()
    # A valid archive from the original higher-budget writer exercises reader admission independently.
    old = tmp/"old"
    old.mkdir()
    for name in ["sidecar-runtime-budget.json", "sidecar-runtime-closure.mjs", "sidecar-archive-manifest.mjs", "bundled-dependency-floor.mjs"]:
        with (old/name).open("wb") as out:
            subprocess.run(["git","show",f"85679229ec45c0799f975f9e892831d00fe3d69e:scripts/{name}"],stdout=out,check=True)
    run(["node",old/writer.name,source,archive,manifest])
    assert json.loads(manifest.read_text())["fileCount"] == budget+1
    run(native,1,f"sidecar file count {budget+1} is outside the supported range")
    print(f"BOUNDARY candidate writer and reader both rejected {budget+1} regular files", flush=True)
finally:
    shutil.rmtree(fixtures)
    backup.rename(fixtures)
