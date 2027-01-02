"""Check locally staged #6404 release inputs. Never starts a client or daemon."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import stat

ARTIFACTS = {
    "Coven.Chat_0.1.12_aarch64.dmg": "88a922d901fa65449a3f3c5ed595555fda07500b6c9376285a39421c87bc16a4",
    "CovenCave-v0.5.28-aarch64.dmg": "1d12442e43bfe857f08a03a347170cad80672b974824dd4f9e533c1e2d12f610",
    "coven-v0.5.3-macos-aarch64.tar.gz": "6cebbdd6cf25f615b4deddfb8a0ce34a3c6cdc63bf1699bf41774646b2d189b8",
    "coven-code-macos-aarch64.tar.gz": "6f8fa0c0c7a2b910046dc793b86b217c81817409ca819e3c065aea34c03bb266",
    "opencoven-research-0.2.6.tgz": "c1c7a4c1dc1c8bd5cbdd1b1ff1ee62af32ef4b9c53d8961ac9eba93bca634864",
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
