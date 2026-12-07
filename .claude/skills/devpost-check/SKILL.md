---
name: devpost-check
description: Check the QNX hackathon submission against the official Devpost rules and the project checklist, and list what is missing before the deadline. Use when preparing or reviewing the hackathon submission.
allowed-tools: Read Grep Glob WebFetch Bash(git *)
---
# Devpost submission check

**Trigger:** submission preparation or review. **Scope:** docs/hackathon/, README.md, repository state.

## Inputs
- Official pages: https://qnx.devpost.com/ and https://qnx.devpost.com/rules (automated fetch returned HTTP 403 on 2026-12-05 - if blocked again, ask the user to paste the rules; do not reconstruct them from memory).
- docs/hackathon/SUBMISSION_CHECKLIST.md, EVIDENCE_CHECKLIST.md, DEMO_VIDEO_PLAN.md, docs/qnx/QNX_VALIDATION.md.

## Steps
1. Fetch the rules; extract every hard requirement (deadline and timezone, category, repo/licence, video length/platform, QNX version, judging criteria).
2. Compare with SUBMISSION_CHECKLIST.md; update statuses only with evidence paths.
3. Verify the repository: LICENSE present, no QNX SDK files or binaries (`git ls-files`), README build instructions, QNX evidence present.
4. Check the video plan duration is under the limit and the dashboard banner will show the real controller source.
5. Compute time remaining to the deadline (December 15, 2026, 2:00 PM EST per project brief - confirm against the rules).

## Output
A checklist table (requirement, source, status DONE/IN PROGRESS/BLOCKED/NOT STARTED, evidence, owner) and the top three actions by risk.
