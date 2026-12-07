"""PreToolUse(Bash) guard: blocks a small set of destructive or out-of-policy commands.

Exit 2 blocks the command and returns the reason to Claude. Any internal error
fails OPEN (exit 0) so a broken hook never blocks normal work.
Policy: CLAUDE.md "Security rules". Publishing (push/repo create) is handled by
permission "ask" rules in .claude/settings.json, not here.
"""

from __future__ import annotations

import json
import re
import sys

RULES: list[tuple[re.Pattern[str], str]] = [
    (
        re.compile(r"\bgit\s+push\b.*(\s--force\b|\s-f\b|\s--force-with-lease\b)"),
        "force-push is not allowed from an agent session; ask the maintainer",
    ),
    (
        re.compile(r"\bgit\s+clean\s+-[a-z]*f[a-z]*d|\bgit\s+clean\s+-[a-z]*d[a-z]*f"),
        "git clean -fd deletes untracked work; remove specific paths instead",
    ),
    (re.compile(r"\bgit\s+reset\s+--hard\b"), "git reset --hard discards work; ask the maintainer"),
    (
        re.compile(r"\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+(/|~|\$HOME|\.|\*)(\s|$)"),
        "recursive delete of a root, home or repository directory is blocked",
    ),
    (
        re.compile(r"(curl|wget)[^|]*\|\s*(sudo\s+)?(sh|bash|zsh|python)\b"),
        "piping downloaded scripts into a shell is blocked; download, review, then run",
    ),
    (
        re.compile(r"\bqnx800\b.*\b(rm|mv|cp)\b|\b(rm|mv)\b.*\bqnx800\b"),
        "do not modify or copy the QNX SDP installation; it must never enter the repository",
    ),
    (
        # Only the arguments of `git add` itself (stop at a pipe or command separator).
        re.compile(r"\bgit\s+add\b[^|;&\n]*(qnx800|\.qlic\b|(^|[\s/])\.env(\s|$))"),
        "QNX SDK files, license files and .env files must never be committed",
    ),
]


def main() -> int:
    try:
        data = json.load(sys.stdin)
        cmd = str(data.get("tool_input", {}).get("command", ""))
    except Exception:  # fail open
        return 0
    for pattern, reason in RULES:
        if pattern.search(cmd):
            print(f"Blocked by .claude/hooks/pre_bash_guard.py: {reason}", file=sys.stderr)
            return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
