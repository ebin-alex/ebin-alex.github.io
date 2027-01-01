---
title: logwise v0.2 — what it took to make a weekend tool production-useful
date: 2027-01-01
summary: The first release was never tested. A review turned up broken time windows, watch mode that missed ongoing outages, and an AI layer that could print a command one letter at a time. Here is what changed, why, and what is still not solved.
tags: logwise, python, logs, local-ai, testing
draft: false
order: 5
---

I shipped [logwise](../logwise/) v0.1 without ever running it. It had a README,
a roadmap, and four passing test files. What it did not have was a single
end-to-end run against a real log file.

So before calling it anything close to useful, I did the least glamorous thing
in software: I read my own README, ran every example, and wrote down where the
tool disagreed with the story I had told about it.

## the README was lying

Almost every headline feature had a hole in it:

- **`--since` and `--baseline` did nothing for files.** `read_file()` just returned the last 5,000 lines. Worse, the baseline read the exact same tail as the current window, so `new_error` could never fire — not for files, and not for journald either, because its baseline also included the present.
- **`spike_threshold` was dead config.** Detection had a hardcoded `10`.
- **Severity scoring matched substrings.** `"room service started"` contains `"oom"`, so it scored as an out-of-memory event. `"0 errors reported"` scored as an error.
- **Timestamps were wrong.** Syslog lines were parsed as UTC instead of local time, and always with the current year — a December 31 line read on January 1 sorted into the future.
- **`journalctl` failures vanished.** A permissions problem looked identical to "there are no logs".
- **The AI response was not validated.** If the model returned `fix_commands` as a single string instead of a list, the output printed one command per letter. `"needs_human": "false"` was truthy.
- **Watch mode missed the outage you cared about.** The first poll marked every fingerprint as "seen" and only alerted on brand-new ones. A crash loop already in progress when you started watching stayed silent forever.
- **The test suite wrote to my real runbook.** Eleven tests, not hermetic, no CI.

None of those were subtle design problems. They were the gap between a README
and a binary that had never been executed.

## what changed in v0.2

The interesting fixes were in the boring places.

**Time windows are real now.** File collection parses timestamps (ISO and
syslog, local time, year rollover) and filters `[since, until)`. Baseline
excludes the current window, so `new_error` means what it says. Journald is
read as JSON with cursors, and its errors are surfaced with a hint about the
`systemd-journal` group.

**Detection stopped guessing.** Severity uses word-boundary patterns and
ignores negations like `no errors`. `spike_threshold` comes from config.
Fingerprints are case-insensitive and strip ANSI codes.

**Watch mode was rebuilt around state.** Each poll re-scans the window and
compares findings to the last alert state: new findings alert, findings that
double *and* grow by `spike_threshold` re-alert after a cooldown, resolved ones
are forgotten so a recurrence alerts again. `--once` runs a single poll for
cron or a systemd timer, there is a user unit template in
`contrib/logwise-watch@.service`, SIGTERM exits cleanly, and alerts are saved to
the runbook. AI explanations stay opt-in (`--ai` or `ai_on_alert = true`) so
polling remains cheap and deterministic by default.

**The AI layer is on a leash.** The model still only explains what heuristics
found, but now:

- failures are typed and specific: Ollama unreachable, model not pulled (with the `ollama pull` command), HTTP error, timeout, invalid JSON
- every field is validated and normalized; commands are capped at four and stripped of shell noise
- obvious footguns (`rm -rf /`, `mkfs`, `dd`, `shutdown`) are flagged as destructive
- secrets are redacted before excerpts go into the prompt or the runbook
- the prompt explicitly treats log contents as untrusted data, not instructions

**The boring infrastructure.** Config moved to `tomllib` with validation and
clean errors. The runbook uses XDG paths, a file lock, and 5 MB rotation. The
CLI gained `--fail-on` exit codes, `--tail`, `--timeout`, structured JSON, and
`history --limit`.

## testing the thing

The test suite went from 11 tests to 118, all hermetic — temp directories for
config and runbooks, no network, mocked journald and Ollama. CI runs ruff, the
tests, and a wheel build on Python 3.11 through 3.14.

The first CI run failed, naturally: a newer ruff enabled style and bugbear rules
I had not run locally. Fixed the 19 findings, pinned the ruff version, pushed
again, green.

I also checked the paths unit tests cannot fully cover:

- a real file with old and new lines: `--since "1 hour ago" --baseline "24 hours ago"` produced a `new_error` for the new failure only
- a live watch loop: alert on the initial 10-line spike, a second alert after it grew to 25, clean exit on SIGTERM, two records in the runbook
- real journald reads with cursor pagination

## what is still not solved

- **Baseline storage is in-memory per run.** Persisting fingerprints between runs is still on the roadmap.
- **Redaction is regex-based.** Good for labelled secrets, not a guarantee against unlabelled ones.
- **The model is still a 3B model.** It is a well-read junior that can confidently invent a config path. Detection stays in Python; the model only explains.
- **Multi-host, a bar widget, weekly digests** — still roadmap items.

The lesson was less about the specific bugs and more about the order of
operations: a README is a hypothesis until something actually executes it. The
tool is still small, still stdlib-only, still local — just honest about what it
does now.

Install, read the code, or open an issue at
[github.com/ebin-alex/logwise](https://github.com/ebin-alex/logwise). If you
want the background on why detection stays deterministic and the model only
explains, read [local LLMs at 2 AM](../local-llms-at-2am/).
