"""Create a deterministic local source snapshot without changing Git or publishing files."""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
DEST = Path("artifacts/release")
PREFIX = "TAZYN"
MANIFEST = "SHA256SUMS"
# Approved map data, CC0 demonstration footage and the three reviewed QNX captures.
# Pin bytes as well as paths so replacing a demo file with private footage blocks release.
# fmt: off
BINARY = {
    "apps/command-center/public/taza/terrain.bin":
        "929b3bcba0ca35098fd7098816d340dfabfa7795c31c023ce31d20914ce6a574",
    "apps/command-center/public/demo/roundabout.webm":
        "6e06519359cd198ce9d8aa51056c868db3264e9d55482f3262e94979e6daf488",
    "docs/qnx/evidence/2026-12-06_qnx-target/E9_dashboard_overview.png":
        "32a9148fd290b662606d1d5039090ab872bdbc2a6dbbb5a13c10f4728b16e9d6",
    "docs/qnx/evidence/2026-12-06_qnx-target/E9_dashboard_safety.png":
        "a1a626335d8e36c4c5023e8cd31473b666f4ab85daf2fc9f8052b605e5ad6b9f",
    "docs/qnx/evidence/2026-12-11_qnx-city/E10_dashboard_city.png":
        "a9e5df1d57ca5280deb0b2f17a8fe107444edd417a67c9371ba4aef65f0b0ace",
}
# fmt: on
PRIVATE = re.compile(
    r"(?<![\w.])(?:[a-z]:/+users/+|/(?:users|home|root|mnt/[a-z]/users)/+)[\w.-]+"
    r"|\bdesktop-[a-z0-9]{6,}\b",
    re.I,
)
UNSAFE = re.compile(
    r"(?:\.git|\.ssh|\.gnupg|\.qnx|qnx\d+|qnx[-_ ]?sdp.*|qnx_host|qnx_target|sdk|(?:secrets?|credentials?)(?:\..*)?"
    r"|\.env(?:\..*)?|\.netrc|\.npmrc|\.pypirc|id_(?:rsa|ed25519|ecdsa).*|settings\.local\.json|claude\.local\.md"
    r"|.*\.(?:pem|key|p12|pfx|lic|qlic|ifs|qcow2?|img|iso|vmdk|bin|exe|dll|so|a|lib|mov|mkv|webm|mp4|m4v|avi|zip|gz|7z))",
    re.I,
)


class ReleaseError(RuntimeError):
    """No output should be promoted."""


class Blocked(ReleaseError):
    """Required local tools are missing."""


def _git(root: Path, *args: str) -> list[str]:
    git = shutil.which("git")
    if not git:
        raise Blocked("Git is required.")
    result = subprocess.run([git, "--no-optional-locks", *args], cwd=root, capture_output=True, check=False)
    if result.returncode:
        raise ReleaseError(f"Git {args[0]} failed. Check the worktree and ignored release directory.")
    return result.stdout.decode("utf-8").rstrip("\0").split("\0") if result.stdout else []


def inventory(root: Path) -> dict[str, int]:
    _git(root, "check-ignore", "-q", "artifacts/release/source.tar.gz")
    files = {}
    for row in _git(root, "ls-files", "--stage", "-z"):
        header, name = row.split("\t", 1)
        mode, _, stage = header.split()
        if stage != "0" or mode not in {"100644", "100755"}:
            raise ReleaseError("Resolve conflicts, symlinks or submodules before packaging.")
        files[name] = int(mode, 8) & 0o777
    files.update(dict.fromkeys(_git(root, "ls-files", "-z", "--others", "--exclude-standard"), 0o644))
    for name in _git(root, "ls-files", "-z", "--deleted"):
        files.pop(name, None)
    if not files or len({n.casefold() for n in files} | {MANIFEST.casefold()}) != len(files) + 1:
        raise ReleaseError("Empty inventory or duplicate archive path.")
    return files


def _entry(root: Path, name: str, mode: int) -> tuple[bytes, int]:
    path = PurePosixPath(name)
    if (
        not path.parts
        or path.is_absolute()
        or str(path) != name
        or ".." in path.parts
        or any(ch in name for ch in "\\:")
        or not name.isprintable()
        or any(part.endswith((" ", ".")) for part in path.parts)
        or path.parts[0].casefold() == "artifacts"
    ):
        raise ReleaseError("Unsafe archive path.")
    if name not in BINARY and name != ".env.example" and any(UNSAFE.fullmatch(p) for p in path.parts):
        raise ReleaseError("Private, proprietary or unexpected media path in the release inventory.")
    file = root
    for part in path.parts:
        file /= part
        if file.is_symlink() or file.is_junction():
            raise ReleaseError("Links and directory junctions cannot enter the archive.")
    if not file.is_file() or not file.resolve().is_relative_to(root):
        raise ReleaseError("A selected file is missing or outside the checkout.")
    data = file.read_bytes()
    if name in BINARY:
        if hashlib.sha256(data).hexdigest() != BINARY[name]:
            raise ReleaseError(f"Review changed binary asset: {name}")
        return data, mode
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise ReleaseError("Unexpected binary content in the release inventory.") from None
    if "\0" in text or PRIVATE.search(text.replace("\\", "/")):
        raise ReleaseError(f"Review private path or binary content in {name}.")
    if path.suffix == ".sh" or data.startswith(b"#!"):
        return data.replace(b"\r\n", b"\n"), 0o755
    return data, mode


def _add(archive: tarfile.TarFile, name: str, data: bytes, mode: int) -> None:
    info = tarfile.TarInfo(f"{PREFIX}/{name}")
    info.mode, info.size = mode, len(data)
    archive.addfile(info, io.BytesIO(data))


def _scan(folder: Path) -> None:
    scanner = shutil.which("gitleaks")
    if not scanner:
        raise Blocked("Gitleaks with the dir subcommand is required.")
    work = folder.parent
    # An environment override, checkout allow-list or inline suppression cannot replace this scan.
    config, ignore, report = work / "scan.toml", work / ".gitleaksignore", work / "results.json"
    config.write_text("[extend]\nuseDefault = true\n", encoding="utf-8")
    ignore.touch()
    command = [
        scanner,
        "dir",
        "--no-color",
        "--no-banner",
        "--redact=100",
        "--ignore-gitleaks-allow",
        "--config",
        str(config),
        "--gitleaks-ignore-path",
        str(ignore),
        "--report-format",
        "json",
        "--report-path",
        str(report),
        "--exit-code",
        "42",
        str(folder),
    ]
    result = subprocess.run(
        command,
        cwd=work,
        capture_output=True,
        timeout=180,
        check=False,
        env={k: v for k, v in os.environ.items() if not k.upper().startswith("GITLEAKS_")},
    )
    if result.returncode == 42:
        raise ReleaseError("Gitleaks detected potential secrets. Archive blocked. No matching text was printed.")
    if result.returncode or not report.is_file() or json.loads(report.read_bytes()) != []:
        raise ReleaseError("Gitleaks did not return a clean report. Archive blocked.")


def package(root: Path) -> tuple[Path, int]:
    root = root.resolve()
    files = inventory(root)
    out = root / DEST
    if any(p.is_symlink() or p.is_junction() for p in (out.parent, out)):
        raise ReleaseError("The release directory must be local to this checkout.")
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as temp:
        stage = Path(temp)
        archive = stage / "source.tar.gz"
        checks = []
        with (
            archive.open("wb") as raw,
            gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as gz,
            tarfile.open(mode="w", fileobj=gz, format=tarfile.PAX_FORMAT) as tar,
        ):
            for name, mode in sorted(files.items()):
                data, mode = _entry(root, name, mode)
                _add(tar, name, data, mode)
                checks.append(f"{hashlib.sha256(data).hexdigest()}  {name}\n")
            _add(tar, MANIFEST, "".join(checks).encode(), 0o644)
        with tarfile.open(archive, "r:gz") as tar:
            tar.extractall(stage, filter="data")
        _scan(stage / PREFIX)
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        target = out / f"tazyn-source-{digest[:16]}.tar.gz"
        checksum = stage / "archive.sha256"
        checksum.write_text(f"{digest}  {target.name}\n", encoding="utf-8", newline="\n")
        checksum.replace(out / f"{target.name}.sha256")
        archive.replace(target)
        return target, len(files)


def main() -> int:
    try:
        archive, count = package(ROOT)
    except Blocked as exc:
        print(f"BLOCKED {exc}", file=sys.stderr)
        return 3
    except ReleaseError as exc:
        print(f"FAIL {exc}", file=sys.stderr)
        return 1
    except (OSError, ValueError, tarfile.TarError, subprocess.TimeoutExpired) as exc:
        print(f"FAIL {type(exc).__name__} during release. Check local files and tools.", file=sys.stderr)
        return 1
    print(f"PASS {count} source files and SHA256SUMS. Gitleaks directory scan clean.")
    print(archive.relative_to(ROOT).as_posix())
    print(archive.relative_to(ROOT).as_posix() + ".sha256")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
