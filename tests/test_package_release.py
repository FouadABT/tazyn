"""Local source release checks. Neither a Git index nor a scanner installation is needed for these fixtures."""

import hashlib
import os
import subprocess
import tarfile
from pathlib import Path

import pytest

from tools import package_release as release


def test_inventory_merges_untracked_and_retains_executable_mode(tmp_path, monkeypatch):
    commands = {
        ("check-ignore", "-q", "artifacts/release/source.tar.gz"): [],
        ("ls-files", "--stage", "-z"): ["100755 hash 0\tbin/run", "100644 hash 0\tremoved"],
        ("ls-files", "-z", "--others", "--exclude-standard"): [".claude/guide.md", "new file.md"],
        ("ls-files", "-z", "--deleted"): ["removed"],
    }
    monkeypatch.setattr(release, "_git", lambda root, *args: commands[args])
    assert release.inventory(tmp_path) == {"bin/run": 0o755, ".claude/guide.md": 0o644, "new file.md": 0o644}


@pytest.mark.parametrize("entry", ["120000 hash 0\talias", "160000 hash 0\tsub", "100644 hash 2\tconflict"])
def test_unsupported_index_entries_block(entry, tmp_path, monkeypatch):
    monkeypatch.setattr(release, "_git", lambda root, *args: [entry] if "--stage" in args else [])
    with pytest.raises(release.ReleaseError):
        release.inventory(tmp_path)


def test_reproducible_bytes_manifest_modes_and_scan_on_extracted_files(tmp_path, monkeypatch):
    files = {"run.sh": 0o644, ".env.example": 0o644, ".claude/guide.md": 0o644, "run": 0o755}
    for name in files:
        path = tmp_path / name
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(b"example\r\n")
    monkeypatch.setattr(release, "inventory", lambda root: files)
    scanned = []

    def inspect(folder: Path):
        scanned.append(folder)
        assert (folder / "run.sh").read_bytes() == b"example\n"
        assert (folder / ".env.example").read_bytes() == b"example\r\n"
        manifest = (folder / "SHA256SUMS").read_text().splitlines()
        assert manifest == [f"{hashlib.sha256((folder / n).read_bytes()).hexdigest()}  {n}" for n in sorted(files)]

    monkeypatch.setattr(release, "_scan", inspect)
    archive, count = release.package(tmp_path)
    first = archive.read_bytes()
    os.utime(tmp_path / "run.sh", (12345678, 12345678))
    files = dict(reversed(list(files.items())))
    assert release.package(tmp_path) == (archive, count)
    assert archive.read_bytes() == first and count == 4
    assert len(scanned) == 2 and not any(folder.exists() for folder in scanned)
    with tarfile.open(archive) as tar:
        assert tar.getmember("TAZYN/run.sh").mode == tar.getmember("TAZYN/run").mode == 0o755
        assert tar.getmember("TAZYN/.claude/guide.md").mode == 0o644
        assert all(m.isfile() and m.mtime == 0 and not m.uname for m in tar.getmembers())
    assert Path(f"{archive}.sha256").read_text() == f"{hashlib.sha256(first).hexdigest()}  {archive.name}\n"


@pytest.mark.parametrize(
    "name",
    [
        ".env",
        ".env.local",
        ".claude/settings.local.json",
        ".ssh/id_ed25519",
        "private.key",
        "qnx800/header.h",
        "host.qlic",
        "board.ifs",
        "phone.mp4",
        "unknown.webm",
        "tmp.bin",
        "../outside",
        "/absolute",
        "x\\jump",
    ],
)
def test_sensitive_and_unsafe_names_are_rejected_before_read(tmp_path, name):
    with pytest.raises(release.ReleaseError, match=r"Private|Unsafe"):
        release._entry(tmp_path, name, 0o644)


def test_links_private_paths_and_disguised_binary_are_rejected(tmp_path, monkeypatch):
    path = tmp_path / "guide.md"
    for value in [b"\0", b"\xff", b"C:" + b"\\Users" + b"\\somebody", b"/" + b"home" + b"/somebody/repo"]:
        path.write_bytes(value)
        with pytest.raises(release.ReleaseError):
            release._entry(tmp_path, path.name, 0o644)
    path.write_text("ordinary content")
    monkeypatch.setattr(Path, "is_symlink", lambda p: p == path)
    with pytest.raises(release.ReleaseError, match="Links"):
        release._entry(tmp_path, path.name, 0o644)


def test_terrain_requires_approved_content(tmp_path):
    name = "apps/command-center/public/taza/terrain.bin"
    target = tmp_path / name
    target.parent.mkdir(parents=True)
    target.write_bytes(b"substitution")
    with pytest.raises(release.ReleaseError, match="changed binary"):
        release._entry(tmp_path, name, 0o644)
    data, _ = release._entry(release.ROOT, name, 0o644)
    assert len(data) > 0


@pytest.mark.parametrize("code", [1, 42, 0])
def test_scan_finding_failure_or_missing_report_never_publishes(tmp_path, monkeypatch, code, capsys):
    (tmp_path / "readme.md").write_text("public")
    monkeypatch.setattr(release, "ROOT", tmp_path)
    monkeypatch.setattr(release, "inventory", lambda root: {"readme.md": 0o644})
    monkeypatch.setattr(release.shutil, "which", lambda name: "gitleaks")

    def scanner(command, **kwargs):
        assert command[:2] == ["gitleaks", "dir"] and "--redact=100" in command
        assert kwargs["capture_output"] and (Path(command[-1]) / "readme.md").read_text() == "public"
        return subprocess.CompletedProcess(command, code, stderr=b"must stay hidden")

    monkeypatch.setattr(release.subprocess, "run", scanner)
    assert release.main() == 1
    assert "must stay hidden" not in capsys.readouterr().err
    assert not list((tmp_path / release.DEST).iterdir())


def test_missing_scanner_is_blocked(tmp_path, monkeypatch):
    monkeypatch.setattr(release.shutil, "which", lambda name: None)
    with pytest.raises(release.Blocked):
        release._scan(tmp_path)
