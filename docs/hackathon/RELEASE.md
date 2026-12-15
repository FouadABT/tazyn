# Prepare a local TAZYN source archive

Use Python 3.12, Git and a local Gitleaks installation with the `dir` subcommand. Stop editing files while the archive is built. From the checkout root run

```sh
python tools/package_release.py
```

On Windows with the workspace virtual environment, use `.venv\Scripts\python.exe tools\package_release.py`. The command works offline. It leaves Git's index untouched and never uploads anything.

On success the tool prints two paths under the ignored `artifacts/release/` directory. Keep the matching `tazyn-source-<digest>.tar.gz` and `.tar.gz.sha256` together. Each name uses the first 16 characters of the archive SHA-256. Earlier snapshots can coexist. Use the paths printed by the latest **successful** invocation after your final edits.

## What goes into the archive

* Current working copies of tracked files plus untracked files listed by `git ls-files --others --exclude-standard`. Deleted files drop out. This includes unfinished edits, so review the file list before sharing anything.
* The root `.env.example`, repository `.claude` guidance and deliberately reviewed evidence are included. Private local settings, keys, SDKs, target images and personal footage have no place in a source release. A suspicious candidate blocks the build. Check ignore rules and remove sensitive material from the candidate list before retrying.
* Five binary assets are pinned by path and SHA-256 in [the packager](../../tools/package_release.py). They are the [Taza terrain grid](../../apps/command-center/public/taza/terrain.json), [CC0 demonstration video](../../apps/command-center/public/demo/SOURCE.md) and three reviewed QNX evidence screenshots. Review source, permissions and privacy before adding or replacing a binary.
* Conflicts, submodules, symlinks, Windows junctions and unsafe paths block packaging. Shell scripts and shebang files get LF line endings and mode 0755. Other files keep their working bytes with Git executable mode when tracked. Sorted paths, zero timestamps and fixed ownership make identical inputs reproducible with the same Python and compression stack.

## Verify the candidate

Gitleaks scans a temporary extraction with default rules, full redaction and inline suppressions disabled. A finding, scanner error or missing clean report prevents promotion. Exit 3 means Git or Gitleaks is missing. Other failures return 1. The packager discards temporary scan reports and prints no matching secret text. An automated scan cannot establish publication rights or detect all private information. Review screenshots, evidence and the [submission checklist](SUBMISSION_CHECKLIST.md) separately.

In a clean local directory with the two files, replace `<digest>` with the printed value. On a system with GNU coreutils and tar, verify the archive before extracting, then verify the individual files.

```sh
archive='tazyn-source-<digest>.tar.gz'
sha256sum -c "$archive.sha256"
tar -xzf "$archive"
cd TAZYN
sha256sum -c SHA256SUMS
```

The internal manifest covers every packaged source file. The separate digest covers the whole archive, including that manifest. These checks detect byte changes. They do not attest to the author's identity, controller behavior or QNX execution.

For the focused fixture checks, run `python -m pytest -q tests/test_package_release.py`. Those tests simulate scanner failures. A successful real packaging command is required for a clean snapshot scan.
