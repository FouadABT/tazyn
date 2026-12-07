# GitHub repository setup (proposed — not executed)

Nothing has been pushed and no remote exists. Publishing requires the maintainer's explicit approval.

## Proposed repository

| Setting | Proposal |
|---|---|
| Name | `tazyn` |
| Visibility | **Public** (QNX hackathon requires a public open-source repository — verify in the official rules) |
| Description | "TAZYN Flow — real-time adaptive traffic-signal controller prototype (QNX 8.0 + simulation). Research prototype; never connect to real signals." |
| Topics | `qnx`, `real-time`, `traffic-signal-control`, `smart-city`, `simulation`, `cpp20`, `fastapi`, `react` |
| Licence | Apache-2.0 (LICENSE + NOTICE present) |
| Default branch | `main` |
| Features | Issues on; Discussions optional; Wiki off (docs live in `docs/`) |
| Security | Private vulnerability reporting on; Dependabot alerts + security updates on; secret scanning + push protection on |

## Branch protection for `main` (after the first push)

- Require pull requests; require status checks `ci / *` (hygiene, cpp matrix, qnx-preflight, python, frontend) and `security / secrets`.
- Require linear history; block force pushes and deletions.
- `qnx-build` is manual and self-hosted, so it is **not** a required check.

## Steps for the maintainer

```bash
# 1. Repository-local identity (choose the identity for the public TAZYN history;
#    consider the GitHub "noreply" address to avoid publishing a personal e-mail)
git config user.name  "<name>"
git config user.email "<id>+<user>@users.noreply.github.com"
# Optionally rewrite the author of the initial commit before the first push:
git commit --amend --reset-author --no-edit

# 2. Create the remote (GitHub web UI, or gh after `gh auth login`)
gh repo create <owner>/tazyn --public --source . --description "..."   # requires explicit approval

# 3. Pin the account used for this repository (machines with several GitHub accounts in Git Credential Manager)
git remote set-url origin https://<account>@github.com/<owner>/tazyn.git
git config --local credential.https://github.com.username <account>

# 4. Push
GCM_INTERACTIVE=never GIT_TERMINAL_PROMPT=0 git push -u origin main
```

Then replace the placeholder handles in `.github/CODEOWNERS` and enable the settings above.
