"""Check locally staged #6404 release inputs. Never starts a client or daemon."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import stat

ARTIFACTS = {
    "Coven.Chat_0.1.5_aarch64.dmg": "cb5240e53f55cceafa85a64081d5903f257f70c75100468709bc8f77c506fe31",
    "CovenCave-v0.5.24-aarch64.dmg": "29e79a8f6239900f354aaa408dbea98d4f5fd84529de6abc1f6e499f06859ce2",
    "coven-v0.5.2-macos-aarch64.tar.gz": "c73e5e1076ea2865e5bcd27ed91f7dbf86ad368ca801e34b0529abcdf36273d6",
    "coven-code-macos-aarch64.tar.gz": "a433f3e5766c328c4e57699166fee9043e8d59aba5671797e0906f6cac3b1a5f",
    "opencoven-research-0.2.0.tgz": "47f97f8f4b961b4f3695ffdb608dfefa7490e2ea7806993fc4b6ec1db3880a01",
    "opencoven-sdk-core-0.0.1.tgz": "5f41291d303cf25e5ff4a3c40d0169f025f7e218da8637fc905935524b5e4e2b",
    "opencoven-coven-client-0.0.1.tgz": "43ea917c8b9930b999373db63c07dd048a2ca1a5e3c1e4817389697821e305ec",
}


def inspect_file(path, expected):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode):
                return {"status": "not_regular"}
            digest = hashlib.sha256()
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(block)
            observed = digest.hexdigest()
            return {"status": "match" if observed == expected else "mismatch",
                    "sha256": observed, "expected": expected}
    except FileNotFoundError:
        return {"status": "missing"}
    except OSError as error:
        return {"status": "unreadable", "errno": error.errno}


def inspect(directory, system, machine, artifacts=ARTIFACTS):
    rows = {name: inspect_file(directory / name, expected)
            for name, expected in artifacts.items()}
    compatible = (system, machine) == ("Darwin", "arm64")
    return {"host": [system, machine], "nativePlatformMatches": compatible,
            "artifacts": rows,
            "inputPreflight": "pass" if compatible and all(
                row["status"] == "match" for row in rows.values()) else "blocked",
            "installedClients": "unverified", "stageA": "unrun", "stageB": "gated"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Directory containing the pinned archives")
    receipt = inspect(parser.parse_args().directory, platform.system(), platform.machine())
    print(json.dumps(receipt, indent=2))
    raise SystemExit(0 if receipt["inputPreflight"] == "pass" else 1)
