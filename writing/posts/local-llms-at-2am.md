---
title: local LLMs at 2 AM: triaging logs without shipping them to a cloud
date: 2026-12-31
summary: A 3-billion-parameter model on the same box as your logs is not a magic engineer — but it is a decent explainer. What logwise asks the model, what it deliberately never does, and when to ignore it.
tags: local-ai, ollama, logs, privacy
draft: false
order: 3
---

Here's the uncomfortable question every "AI for ops" tool has to answer: what
happens to the logs?

Logs are the least glamorous and most sensitive data a company owns. They
contain hostnames, internal IPs, usernames, stack traces, sometimes tokens
that somebody debug-printed by accident. On a production fleet — the kind I
spent thirteen months keeping alive — shipping that to a third-party API to
get a summary is not a feature. It's an incident report you filed on purpose.

That's the whole reason [logwise](https://github.com/ebin-alex/logwise) is
built the way it is: the model, if you use one, runs on the same machine as
the logs. [Ollama](https://ollama.com) on the box, `qwen2.5-coder:3b` in about
**4 GB of VRAM**, and nothing — not a line, not a pattern, not a hostname —
leaves the machine. It's safe for production, datacenters and
privacy-sensitive environments by construction, not by a checkbox in a
vendor's compliance PDF.

## what actually goes to the model

Less than you'd think. The pipeline is:

1. logwise's **heuristics** read the raw log — journald or a plain file
2. they collapse it: same-shaped lines get folded into one pattern with a
   count, anomalies get flagged (`error_spike`, `new_error`, `crash_loop`)
3. only then does the model see anything — the *collapsed* patterns and the
   flagged anomalies, not the firehose

So the model's job is explanation, never detection. The deterministic layer
decides what matters; the LLM writes the paragraph about it. That split is
the entire design, and I think it's the difference between a tool you trust
at 2 AM and one you have to babysit.

## what a 3B model is actually good for

- **summarising** what it's handed — "php-fpm upstream is refusing
  connections, started around the 02:10 deploy" is exactly its weight class
- **guessing likely causes** from a pattern a human would recognise with
  three coffees
- **suggesting the commands** you were going to type anyway — `systemctl
  status`, `journalctl --since`, `ss -s`

And what it will happily get wrong:

- **specifics it never saw** — inventing a config path, a version number, or
  a log line that doesn't exist, with total confidence
- **deciding severity** — that's what the deterministic thresholds are for
- **being trusted unsupervised** — the suggested commands are suggestions.
  You read them, then you run them. Not the other way round.

A small local model is a well-read junior that never sleeps and never
escalates. Great at "explain this to me", dangerous at "fix it for me". The
tool should be built so it can only ever do the first.

## when to ignore the model entirely

logwise runs **heuristics-only** with no model at all — air-gapped boxes,
customer environments where nothing gets installed, or 3 AM brain-fog where
you just want the pattern counts. The AI step is optional plumbing, not the
product.

> If your log triage needs a model to tell you *that* something is wrong,
> your monitoring is broken. The model only earns its VRAM explaining *why*.

## the cost side, because someone will ask

~4 GB VRAM for `qwen2.5-coder:3b`. It runs on the GPU you already have, or
slowly on CPU if you don't have one. There's no per-token billing, no rate
limit at the worst possible moment, and no "the AI feature is temporarily
down" during your outage. Local also means the privacy argument and the
reliability argument are the same argument.

Nothing in this stack is exotic — a models directory, a systemd unit, a
Python CLI. The unglamorous local stuff is the part that survives contact
with a real night shift.
