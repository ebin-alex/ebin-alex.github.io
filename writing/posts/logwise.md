---
title: i run 2,000 servers and still grep logs by hand — so i built logwise
date: 2026-12-31
summary: logwise watches journald and plain log files, collapses ~50,000 lines into ~40 patterns with plain heuristics, and — only if you want — asks a local Ollama model for a plain-English root cause. Nothing leaves the machine.
tags: logwise, python, logs, local-ai
draft: false
order: 2
---

The 2 AM page is almost never an interesting problem. It's usually the *same*
problem wearing a different hostname. And yet there I was, on a fleet of
2,000+ servers, doing this:

```
$ journalctl -u php-fpm --since "30 min ago" | grep -i error | less
```

Five hundred lines of `Connection refused`, three lines that matter. The
signal-to-noise ratio is the actual enemy at 2 AM — not the bug.

So I built [logwise](https://github.com/ebin-alex/logwise): local-AI log
triage for sysadmins. It watches your logs, spots anomalies, and asks a local
LLM (via [Ollama](https://ollama.com)) for a plain-English root-cause analysis
with suggested fix commands. **Nothing ever leaves the machine.**

## what it looks like

Instead of grepping 500 lines, you get:

```
severity: high
summary: nginx is failing to connect to its php-fpm upstream on 127.0.0.1:9000
root cause guess: php-fpm pool exhausted or crashed after the 02:10 deploy
suggested commands:
  $ systemctl status php-fpm
  $ ss -s | grep -i 9000
  $ journalctl -u php-fpm --since "30 min ago"
anomalies detected:
  [error_spike] 143x high-severity lines: 'connect() failed (111: Connection refused) while ...'
```

That's a real output shape from the project's README, and it's the whole
pitch: severity, a one-line story, the commands you were going to type
anyway, and the anomalies behind them.

## the boring part is the good part

The interesting engineering is not the LLM. It's the **heuristics layer**
that runs first, with or without any model:

- pattern collapse — repeated lines with the same shape get folded into one
  entry with a count. In practice, ~50,000 lines of raw log boil down to
  around **~40 patterns**.
- `error_spike` — a sudden burst of high-severity lines
- `new_error` — a pattern that has never appeared on this host before
- `crash_loop` — a service that keeps dying and restarting

That layer is deterministic Python. It works with no model at all, on an
air-gapped box, and it's the part that decides what's worth looking at. The
LLM only gets to *explain* what the heuristics found — never to decide.

## the AI part, honestly

If you want the analysis step, logwise talks to Ollama locally:

```
# AI brain (optional but recommended — tool works without it)
sudo pacman -S ollama && sudo systemctl enable --now ollama
ollama pull qwen2.5-coder:3b         # runs in ~4 GB VRAM
```

A 3B model on the same box as your logs is not a staff engineer. It's a
well-read junior that never gets tired: good at summarising what it's handed,
decent at guessing likely causes, and perfectly capable of confidently
hallucinating a config path that doesn't exist. Which is why the suggested
commands are *suggestions*, and why I keep the detection in deterministic
code where it belongs.

I wrote a whole follow-up post about that split —
[local LLMs at 2 AM](../local-llms-at-2am/) — because it's the part people
get wrong.

## install

```
# from the repo
pipx install /path/to/logwise        # or: pip install --user .
```

Point it at journald or a plain log file, and it works. MIT licensed, no
cloud, no telemetry — safe for production and datacenter use by
construction, not by policy.

## why this exists

Every monitoring stack I've used tells you *that* something is wrong. Zabbix
gives me the red dot; logwise gives me the five lines under the red dot and a
guess at the fix. At 2 AM, on a fleet where something is always dying, the
second thing is what lets you go back to bed.

