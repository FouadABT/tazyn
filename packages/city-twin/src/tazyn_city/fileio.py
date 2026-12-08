"""Safe writes for files shared between concurrent city runs (live dashboard, comparisons, tests).

Several processes read the same build directory (``artifacts/city/<slug>``). A file is rewritten only if its content
changed, and then atomically (temporary file + ``os.replace``), so a reader never sees a half-written file.
"""

from __future__ import annotations

import os
import time
from pathlib import Path


def write_if_changed(path: Path, text: str) -> None:
    try:
        if path.read_text(encoding="utf-8") == text:
            return
    except FileNotFoundError:
        pass
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    tmp.write_text(text, encoding="utf-8")
    for attempt in range(20):  # Windows: the target may be open in another process for a moment
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if attempt == 19:
                tmp.unlink(missing_ok=True)
                raise
            time.sleep(0.1)
