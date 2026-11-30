from pathlib import Path
import gzip, hashlib, json, os, shutil, subprocess, sys, tarfile, tempfile

mode = os.environ["MODE"]
server = Path("src-tauri/resources/server").resolve()
archive = server.parent/"server-archive"/"server.tar.zst"
if os.name == "nt":
    server = Path(tempfile.mkdtemp())
    subprocess.run(["tar", "-xf", archive, "-C", server], check=True)

def files(root):
    return sorted(p for p in root.rglob("*") if p.is_file() and not p.is_symlink())

def hashes(root):
    return {p.relative_to(root):hashlib.sha256(p.read_bytes()).digest() for p in files(root)}

def normalize(entry):
    entry.uid = entry.gid = entry.mtime = 0
    entry.uname = entry.gname = ""
    entry.pax_headers = {}
    return entry

staged = files(server)
(Path(os.environ["RUNNER_TEMP"])/"6597-inventory.json").write_text(json.dumps([p.relative_to(server).as_posix() for p in staged]))
assert subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip() == os.environ["SOURCE"]
if os.name == "nt":
    size = archive.stat().st_size
else:
    with tempfile.TemporaryFile() as output:
        with gzip.GzipFile(fileobj=output, mode="wb", mtime=0, compresslevel=6) as stream:
            with tarfile.open(fileobj=stream, mode="w|") as tar:
                tar.add(server, arcname="server", filter=normalize)
        size = output.tell()
print("METRICS", json.dumps(dict(files=len(staged), unpacked=sum(p.stat().st_size for p in staged), archive=size)), flush=True)
aliases = sorted((server/".next/node_modules").glob("sharp-*"))
assert aliases, "no sharp aliases"
for alias in aliases:
    chunks = [p.relative_to(server).as_posix() for p in (server/".next/server").rglob("*.js") if alias.name.encode() in p.read_bytes()]
    assert chunks
    print("ALIAS", alias.relative_to(server), "CHUNKS", sorted(chunks), flush=True)
    if mode == "baseline":
        assert hashes(alias) == hashes(server/"node_modules/sharp")
    else:
        assert {p.name for p in files(alias)} == {"package.json","index.cjs","index.mjs"} and len(files(alias)) == 3
    probe = """
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const alias = process.argv[1];
for (const [sharp, canonical] of [[require(alias), require('sharp')], [(await import(alias)).default, (await import('sharp')).default]]) {
  if (process.env.MODE === 'candidate') assert.equal(sharp, canonical);
  const rgba = Buffer.alloc(4 * 4 * 4, 153);
  const png = await sharp(rgba, {raw:{width:4,height:4,channels:4}}).png().toBuffer();
  assert.deepEqual(await sharp(png).raw().toBuffer(), rgba);
}
console.log('ESM and CommonJS PNG round trips passed');
"""
    subprocess.run(["node","--input-type=module","-e",probe,alias.name], cwd=server/".next",check=True)
