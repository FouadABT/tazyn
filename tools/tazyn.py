#!/usr/bin/env python3
"""TAZYN developer task runner (stdlib only; Windows, Linux, macOS).

    python tools/tazyn.py <command> [options]

Commands
  doctor        development-readiness audit (prerequisites, QNX environment, build state)
  bootstrap     install host dependencies (uv workspace + dashboard npm packages)
  build         build the portable C++ controller and its tests (host, NOT QNX)
  test          run all available tests (C++ ctest, pytest, vitest) — builds first
  lint          ruff, ruff format check, JSON-schema freshness, eslint, tsc
  sim           run one scenario: sim <scenario> [--strategy fixed-time|queue-weighted]
  bench         benchmark fixed-time vs adaptive: bench <scenario> | bench --all
  city          city twin (SUMO): city build|run|fetch-osm [taza], city compare [--hours 7-9]
  dev           start API (127.0.0.1:8000) + dashboard (127.0.0.1:5310) in the background
  stop          stop processes started by `dev`
  health        query the running API's health endpoint
  qnx-build     cross-compile for QNX 8.0 (requires a sourced QNX SDP environment)
  qnx-deploy    copy QNX binaries to a target and run on-target tests (requires QNX target)
  qnx-city      <ip> start|status|status-full|link-cut [s]|link-restore|stop: the 5 Taza crossroad
                controllers on a QNX target (lab network); link-cut blocks the gateway ports (E11 demo)

A missing prerequisite is reported as BLOCKED with instructions. Nothing is
skipped silently, and a missing QNX SDK is never reported as a passing QNX build.
"""

from __future__ import annotations

import json
import os
import platform
import shutil
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "apps" / "command-center"
CTRL = ROOT / "edge" / "qnx-controller"
BUILD_HOST = ROOT / "build" / "host"
BUILD_QNX = ROOT / "build" / "qnx-x86_64"
RUN_DIR = ROOT / "artifacts" / "run"
IS_WIN = sys.platform == "win32"
VENV_BIN = ROOT / ".venv" / ("Scripts" if IS_WIN else "bin")


class Blocked(RuntimeError):
    """An environment prerequisite is missing. Not a test pass, not a test failure."""


def say(status: str, msg: str) -> None:
    colors = {"OK": "32", "PASS": "32", "WARN": "33", "BLOCKED": "33", "FAIL": "31", "MISSING": "31", "INFO": "36"}
    tag = f"[{status}]"
    if sys.stdout.isatty() and not os.environ.get("NO_COLOR"):
        tag = f"\033[{colors.get(status, '0')}m{tag}\033[0m"
    print(f"{tag:>9} {msg}", flush=True)


def which(name: str) -> str | None:
    venv = VENV_BIN / (name + (".exe" if IS_WIN else ""))
    if venv.is_file():
        return str(venv)
    return shutil.which(name)


def run(cmd: list[str], cwd: Path = ROOT, check: bool = True, env: dict[str, str] | None = None) -> int:
    print(f"  $ {' '.join(cmd)}", flush=True)
    exe = which(cmd[0]) or cmd[0]
    rc = subprocess.call([exe, *cmd[1:]], cwd=cwd, env={**os.environ, **(env or {})})
    if check and rc != 0:
        raise SystemExit(rc)
    return rc


def version(cmd: list[str]) -> str | None:
    exe = which(cmd[0])
    if not exe:
        return None
    try:
        out = subprocess.run([exe, *cmd[1:]], capture_output=True, text=True, timeout=30)
        text = (out.stdout or out.stderr).strip().splitlines()
        return text[0] if text else "?"
    except (OSError, subprocess.TimeoutExpired):
        return None


def npm() -> str:
    exe = shutil.which("npm.cmd" if IS_WIN else "npm") or shutil.which("npm")
    if not exe:
        raise Blocked("npm not found — install Node.js 22 LTS (https://nodejs.org)")
    return exe


def host_binary() -> Path:
    return BUILD_HOST / ("tazyn-controller-host.exe" if IS_WIN else "tazyn-controller-host")


# --------------------------------------------------------------------------- doctor
def cmd_doctor(_: list[str]) -> int:
    print(f"TAZYN readiness audit — {platform.system()} {platform.release()} {platform.machine()}\n")
    checks = [
        ("git", ["git", "--version"], "https://git-scm.com"),
        ("python", [sys.executable, "--version"], "Python >= 3.12"),
        ("uv", ["uv", "--version"], "https://docs.astral.sh/uv/ (pip install uv)"),
        ("node", ["node", "--version"], "Node.js 22 LTS"),
        ("cmake", ["cmake", "--version"], "run `python tools/tazyn.py bootstrap` (installs cmake into .venv)"),
        ("ninja", ["ninja", "--version"], "run `python tools/tazyn.py bootstrap` (installs ninja into .venv)"),
        ("docker", ["docker", "--version"], "optional: Docker Desktop / Engine for Linux builds"),
        ("gitleaks", ["gitleaks", "version"], "optional: secret scanning (https://github.com/gitleaks/gitleaks)"),
    ]
    missing_required = 0
    for name, cmd, hint in checks:
        v = version(cmd) if cmd[0] != sys.executable else platform.python_version()
        if v:
            say("OK", f"{name:10} {v}")
        else:
            required = name in ("git", "python", "uv", "node", "cmake", "ninja")
            missing_required += required
            say("MISSING" if required else "WARN", f"{name:10} not found — {hint}")
    cxx = next((c for c in ("c++", "g++", "clang++", "cl") if shutil.which(c)), None)
    say("OK" if cxx else "MISSING", f"{'c++':10} {shutil.which(cxx) if cxx else 'no C++20 compiler on PATH'}")
    missing_required += cxx is None

    print()
    say(
        "OK" if host_binary().is_file() else "INFO",
        f"host controller {'built: ' + str(host_binary()) if host_binary().is_file() else 'not built (run: build)'}",
    )
    say(
        "OK" if (APP / "node_modules").is_dir() else "INFO",
        f"dashboard deps {'installed' if (APP / 'node_modules').is_dir() else 'not installed (run: bootstrap)'}",
    )
    say(
        "OK" if (ROOT / ".venv").is_dir() else "INFO",
        f"python venv {'present' if (ROOT / '.venv').is_dir() else 'missing (run: bootstrap)'}",
    )

    print("\nQNX 8.0 environment")
    qh, qt = os.environ.get("QNX_HOST"), os.environ.get("QNX_TARGET")
    qcc = shutil.which("qcc")
    if qh and qt and qcc:
        say("OK", f"QNX_HOST={qh}")
        say("OK", f"QNX_TARGET={qt}")
        say("OK", f"qcc={qcc} ({version(['qcc', '-V']) or 'version unknown'})")
    else:
        say("BLOCKED", "QNX SDP 8.0 environment not active (QNX_HOST/QNX_TARGET/qcc missing).")
        print("            Get a free non-commercial license at https://www.qnx.com/getqnx, install SDP 8.0 with")
        print("            QNX Software Center, then `source ~/qnx800/qnxsdp-env.sh` (Linux) or run")
        print("            qnxsdp-env.bat (Windows). See docs/qnx/QNX_SETUP.md.")
    if platform.system() == "Linux":
        kvm = Path("/dev/kvm").exists()
        say("OK" if kvm else "WARN", f"/dev/kvm {'present' if kvm else 'absent (QEMU will be slow or fail)'}")
        say(
            "OK" if shutil.which("qemu-system-x86_64") else "WARN",
            "qemu-system-x86_64 " + (shutil.which("qemu-system-x86_64") or "not found (see docs/qnx/QNX_QEMU.md)"),
        )
    else:
        say("INFO", "The official QNX QEMU quick-start image documents Ubuntu 22.04/24.04 hosts; see QNX_QEMU.md.")

    print()
    if missing_required:
        say("FAIL", f"{missing_required} required prerequisite(s) missing")
        return 1
    say("PASS", "host development prerequisites present (QNX status reported separately above)")
    return 0


# --------------------------------------------------------------------------- bootstrap / build
def cmd_bootstrap(_: list[str]) -> int:
    if not shutil.which("uv"):
        raise Blocked("uv not found — install with `pip install uv` or see https://docs.astral.sh/uv/")
    run(["uv", "sync", "--all-packages"])
    run([npm(), "ci" if (APP / "package-lock.json").is_file() else "install"], cwd=APP)
    say("OK", "bootstrap complete")
    return 0


def cmd_build(args: list[str]) -> int:
    for tool in ("cmake", "ninja"):
        if not which(tool):
            raise Blocked(f"{tool} not found — run `python tools/tazyn.py bootstrap` first")
    cfg = ["cmake", "-S", str(CTRL), "-B", str(BUILD_HOST), "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Release"]
    cxx = os.environ.get("CXX") or ("clang++" if IS_WIN and shutil.which("clang++") else None)
    if cxx and not (BUILD_HOST / "CMakeCache.txt").is_file():
        cfg.append(f"-DCMAKE_CXX_COMPILER={cxx}")
    cfg += args
    env = {"PATH": f"{VENV_BIN}{os.pathsep}{os.environ.get('PATH', '')}"}
    run(cfg, env=env)
    run(["cmake", "--build", str(BUILD_HOST)], env=env)
    say("OK", f"host build ready: {host_binary()}  (portable build — NOT a QNX build)")
    return 0


# --------------------------------------------------------------------------- test / lint
def cmd_test(args: list[str]) -> int:
    results: list[tuple[str, str]] = []
    env = {"PATH": f"{VENV_BIN}{os.pathsep}{os.environ.get('PATH', '')}"}
    try:
        cmd_build([])
        rc = run(["ctest", "--test-dir", str(BUILD_HOST), "--output-on-failure"], check=False, env=env)
        results.append(("C++ controller (ctest, host)", "PASS" if rc == 0 else "FAIL"))
    except Blocked as exc:
        results.append(("C++ controller (ctest, host)", f"BLOCKED: {exc}"))
    rc = run(["uv", "run", "pytest", "-rs", *args], check=False)  # -rs: show BLOCKED skip reasons
    results.append(("Python (pytest)", "PASS" if rc == 0 else "FAIL"))
    try:
        rc = run([npm(), "test"], cwd=APP, check=False)
        results.append(("Dashboard (vitest)", "PASS" if rc == 0 else "FAIL"))
    except Blocked as exc:
        results.append(("Dashboard (vitest)", f"BLOCKED: {exc}"))
    results.append(
        (
            "QNX on-target tests",
            "BLOCKED: run `qnx-deploy` against a QNX 8.0 target"
            if not os.environ.get("QNX_TARGET")
            else "NOT RUN: use `qnx-deploy`",
        )
    )
    print("\nSummary")
    for name, status in results:
        say(status.split(":")[0], f"{name}: {status}")
    return 1 if any(s == "FAIL" for _, s in results) else 0


def cmd_lint(_: list[str]) -> int:
    rcs = [
        run(["uv", "run", "ruff", "check", "."], check=False),
        run(["uv", "run", "ruff", "format", "--check", "."], check=False),
        run(["uv", "run", "python", "-m", "tazyn_contracts.schemas", "--check"], check=False),
        run([npm(), "run", "lint"], cwd=APP, check=False),
        run([npm(), "run", "typecheck"], cwd=APP, check=False),
    ]
    say("PASS" if not any(rcs) else "FAIL", "lint and type checks")
    return 1 if any(rcs) else 0


# --------------------------------------------------------------------------- simulation
def _need_binary() -> None:
    if not host_binary().is_file():
        say("INFO", "host controller not built yet — building")
        cmd_build([])


def cmd_sim(args: list[str]) -> int:
    _need_binary()
    if not args:
        return run(["uv", "run", "python", "-m", "tazyn_orchestrator", "list"], check=False)
    return run(["uv", "run", "python", "-m", "tazyn_orchestrator", "run", *args], check=False)


def cmd_bench(args: list[str]) -> int:
    _need_binary()
    return run(["uv", "run", "python", "-m", "tazyn_orchestrator", "bench", *(args or ["--all"])], check=False)


def cmd_city(args: list[str]) -> int:
    """City twin (Eclipse SUMO): `city build [taza]`, `city run [taza] --hours 6-10`, `city fetch-osm [taza]`,
    `city compare [--city taza] [--hours 7-9]` (SUMO programs vs TAZYN fixed vs TAZYN adaptive; modeled)."""
    if args and args[0] == "compare":
        return run(["uv", "run", "python", "-m", "tazyn_api.city_compare", *args[1:]], check=False)
    return run(["uv", "run", "python", "-m", "tazyn_city", *(args or ["--help"])], check=False)


# --------------------------------------------------------------------------- dev servers
def _spawn(name: str, cmd: list[str], cwd: Path, env: dict[str, str] | None = None) -> None:
    RUN_DIR.mkdir(parents=True, exist_ok=True)
    log = (RUN_DIR / f"{name}.log").open("w")
    flags = subprocess.CREATE_NEW_PROCESS_GROUP if IS_WIN else 0  # type: ignore[attr-defined]
    p = subprocess.Popen(
        cmd, cwd=cwd, env=env, stdout=log, stderr=subprocess.STDOUT, creationflags=flags, start_new_session=not IS_WIN
    )
    (RUN_DIR / f"{name}.pid").write_text(str(p.pid))
    say("OK", f"{name} started (pid {p.pid}), log: {RUN_DIR / (name + '.log')}")


def _dotenv_env() -> dict[str, str]:
    """This process's environment plus KEY=VALUE lines of the git-ignored .env (never printed).

    Returned as a separate mapping and given only to the API process, so secrets such as the Anthropic key do
    not reach the dashboard / npm process tree.
    """
    merged = dict(os.environ)
    env = ROOT / ".env"
    if env.is_file():
        for line in env.read_text(encoding="utf-8").splitlines():
            key, sep, value = line.strip().partition("=")
            if sep and key and not key.startswith("#"):
                merged.setdefault(key.strip(), value.strip().strip('"').strip("'"))
    return merged


def cmd_dev(_: list[str]) -> int:
    _need_binary()
    if not (APP / "node_modules").is_dir():
        raise Blocked("dashboard dependencies missing — run `python tools/tazyn.py bootstrap`")
    _spawn("api", [shutil.which("uv") or "uv", "run", "python", "-m", "tazyn_api"], ROOT, env=_dotenv_env())
    _spawn("dashboard", [npm(), "run", "dev"], APP)
    for _ in range(40):
        try:
            urllib.request.urlopen("http://127.0.0.1:8000/api/health", timeout=1)
            break
        except OSError:
            time.sleep(0.5)
    print("\n  Dashboard: http://127.0.0.1:5310   API: http://127.0.0.1:8000/docs")
    print("  Stop with: python tools/tazyn.py stop")
    return 0


def cmd_stop(_: list[str]) -> int:
    for pidfile in sorted(RUN_DIR.glob("*.pid")) if RUN_DIR.is_dir() else []:
        pid = int(pidfile.read_text())
        try:
            if IS_WIN:
                subprocess.call(["taskkill", "/PID", str(pid), "/T", "/F"], stdout=subprocess.DEVNULL)
            else:
                os.killpg(pid, signal.SIGTERM)
            say("OK", f"stopped {pidfile.stem} (pid {pid})")
        except (ProcessLookupError, PermissionError, OSError) as exc:
            say("WARN", f"{pidfile.stem} (pid {pid}): {exc}")
        pidfile.unlink()
    return 0


def cmd_health(_: list[str]) -> int:
    try:
        with urllib.request.urlopen("http://127.0.0.1:8000/api/health", timeout=3) as r:
            print(json.dumps(json.load(r), indent=2))
        return 0
    except OSError as exc:
        say("FAIL", f"API not reachable at 127.0.0.1:8000 ({exc}); start it with `dev`")
        return 1


# --------------------------------------------------------------------------- QNX
def _require_qnx() -> None:
    missing = [v for v in ("QNX_HOST", "QNX_TARGET") if not os.environ.get(v)]
    if missing or not shutil.which("qcc"):
        raise Blocked(
            "QNX SDP 8.0 environment not active (missing: "
            + ", ".join(missing + ([] if shutil.which("qcc") else ["qcc on PATH"]))
            + "). This is an environment blocker, NOT a QNX build result. See docs/qnx/QNX_SETUP.md."
        )


def cmd_qnx_build(_: list[str]) -> int:
    _require_qnx()
    env = {"PATH": f"{VENV_BIN}{os.pathsep}{os.environ.get('PATH', '')}"}
    run(
        [
            "cmake",
            "-S",
            str(CTRL),
            "-B",
            str(BUILD_QNX),
            "-G",
            "Ninja",
            "-DCMAKE_BUILD_TYPE=Release",
            f"-DCMAKE_TOOLCHAIN_FILE={CTRL / 'cmake' / 'qnx-x86_64.cmake'}",
        ],
        env=env,
    )
    run(["cmake", "--build", str(BUILD_QNX)], env=env)
    say("OK", f"QNX x86_64 binaries in {BUILD_QNX} — record evidence per docs/qnx/QNX_VALIDATION.md")
    return 0


def cmd_qnx_deploy(args: list[str]) -> int:
    _require_qnx()
    if not args:
        raise Blocked("usage: qnx-deploy <target-ip>  (find it with `mkqnximage --getip`)")
    script = ROOT / "edge" / "qnx-tests" / "deploy_and_test.sh"
    if IS_WIN:
        raise Blocked(f"run {script} from a POSIX shell (Linux host or Git Bash with ssh/scp)")
    return run(["sh", str(script), args[0], str(BUILD_QNX)], check=False)


def cmd_qnx_city(args: list[str]) -> int:
    """Start, query or stop the 5 Taza crossroad controllers on a QNX 8.0 target (lab network only);
    link-cut/link-restore block and unblock the gateway ports for the E11 link-loss demo."""
    subs = ("start", "status", "status-full", "link-cut", "link-restore", "stop")
    if len(args) < 2 or args[1] not in subs:
        raise Blocked("usage: qnx-city <target-ip> " + "|".join(subs) + " [seconds for link-cut]")
    if args[1] == "start":
        _require_qnx()
    script = ROOT / "edge" / "qnx-tests" / "deploy_city.sh"
    if IS_WIN:
        raise Blocked(f"run {script} from a POSIX shell on the lab host (ssh/scp to the target)")
    extra = (args[2] if len(args) > 2 else "30") if args[1] == "link-cut" else str(BUILD_QNX)
    return run(["sh", str(script), args[0], args[1], extra], check=False)


COMMANDS = {
    "doctor": cmd_doctor,
    "bootstrap": cmd_bootstrap,
    "build": cmd_build,
    "test": cmd_test,
    "lint": cmd_lint,
    "sim": cmd_sim,
    "bench": cmd_bench,
    "city": cmd_city,
    "dev": cmd_dev,
    "stop": cmd_stop,
    "health": cmd_health,
    "qnx-build": cmd_qnx_build,
    "qnx-deploy": cmd_qnx_deploy,
    "qnx-city": cmd_qnx_city,
}


def main() -> int:
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help", "help") or sys.argv[1] not in COMMANDS:
        print(__doc__)
        return 0 if len(sys.argv) >= 2 and sys.argv[1] in ("-h", "--help", "help") else 2
    try:
        return COMMANDS[sys.argv[1]](sys.argv[2:])
    except Blocked as exc:
        say("BLOCKED", str(exc))
        return 3


if __name__ == "__main__":
    sys.exit(main())
