"""PostToolUse(Edit|Write) check: secrets, generated-file edits, Python lint.

Read-only: it never modifies files. Problems are reported to Claude via stderr
with exit code 2; internal errors fail open (exit 0).
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

SECRET_PATTERNS = [
    (re.compile(r"-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----"), "private key"),
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), "AWS access key id"),
    (re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}\b"), "GitHub token"),
    (re.compile(r"\bsk-(ant-)?[A-Za-z0-9_-]{32,}\b"), "API secret key"),
    (re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}\b"), "Slack token"),
    (
        re.compile(r"(?i)\b(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*['\"][^'\"\s]{12,}['\"]"),
        "hard-coded credential",
    ),
]
GENERATED = {
    "packages/event-schemas/wire/v1/golden_session.txt": (
        "regenerate with `python tools/regen_golden.py` and review the diff"
    ),
}
SKIP_DIRS = {"node_modules", ".venv", "build", "dist", "artifacts", ".git"}


def main() -> int:
    try:
        data = json.load(sys.stdin)
        path = Path(str(data.get("tool_input", {}).get("file_path", "")))
        root = Path(os.environ.get("CLAUDE_PROJECT_DIR", data.get("cwd", "."))).resolve()
        path = path.resolve()
        rel = path.relative_to(root).as_posix()
    except Exception:  # outside the project or malformed input: nothing to check
        return 0
    if set(Path(rel).parts) & SKIP_DIRS or not path.is_file():
        return 0

    problems: list[str] = []
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        if path.suffix in {".py", ".ts", ".tsx", ".md", ".cpp", ".hpp", ".toml", ".json"}:
            problems.append(f"{rel}: not valid UTF-8 (write files as UTF-8)")
        text = ""
    except OSError:
        return 0

    if not rel.endswith((".env.example", "post_edit_check.py")):
        for pattern, label in SECRET_PATTERNS:
            if pattern.search(text):
                problems.append(f"{rel}: possible {label} - remove it; secrets never go in the repository")
    if rel in GENERATED:
        problems.append(f"{rel} is generated: {GENERATED[rel]}")

    if path.suffix == ".py":
        venv = root / ".venv" / ("Scripts/ruff.exe" if sys.platform == "win32" else "bin/ruff")
        ruff = str(venv) if venv.is_file() else shutil.which("ruff")
        if ruff:
            r = subprocess.run(
                [ruff, "check", "--quiet", str(path)], capture_output=True, text=True, cwd=root, timeout=20
            )
            if r.returncode not in (0,):
                problems.append(f"ruff findings in {rel}:\n{r.stdout.strip()[:2000]}")

    if problems:
        print("post-edit checks:\n- " + "\n- ".join(problems), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:  # fail open
        sys.exit(0)
