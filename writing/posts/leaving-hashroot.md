---
title: leaving hashroot: what a 2,000-server fleet taught me
date: 2026-12-31
summary: Thirteen months as a server admin on 2,000+ bare-metal machines at a 99.9% SLA — what the fleet taught me about monitoring, automation, and knowing when it's time to move on.
tags: fleet, hashroot, sysadmin, career
draft: false
order: 1
---

My last shift at HashRoot ended on 28 December 2026. Thirteen months, one very
large fleet, and a handover document I'm weirdly proud of. I started as the
junior-most person in the room and left as the one writing the runbooks other
people follow.

## the fleet, in numbers

The job was administration, monitoring and security of the external network,
cloud infrastructure, servers and digital assets. In practice that meant:

- **2,000+ bare-metal servers** plus their cloud instances
- a **99.9% SLA** — about 43 minutes of allowed downtime a month, per thing
- Zabbix watching all of it, and me watching Zabbix
- incidents that refused to stay in one lane: OS, network, hardware, sometimes
  all three before lunch

Two thousand servers sounds like an abstraction until you've swapped the same
failing part in the same rack twice in one quarter. At that count, statistics
stop being theory. Something is *always* dying; the job is making sure it's
never the same something twice in a way that hurts.

## what the day actually looked like

The honest version of L1/server-admin work is a loop:

1. something pages
2. you triage: is it noise, is it one box, is it forty boxes
3. you fix or escalate
4. you write down what happened so future-you doesn't re-derive it at 2 AM

Step 4 is the step most people skip. It's also the only step that compounds.

## what 2,000 servers taught me

**Checklists beat memory.** Past a few hundred machines you cannot hold state
in your head. Every recurring task I did more than twice became a script or a
checklist, because on night four of a bad week my memory is not a reliable
system.

**Automate the second occurrence, not the first.** The first time is
information. The second time is a pattern. I wrote Python and systemd
automation for the patterns — triage that used to be manual shrank by about
**40%**. That number is from my own before/after on the ticket queue, not a
vendor slide.

**Monitoring is a signal-to-noise budget.** A 99.9% SLA with flappy alerts is
unprotectable — you acclimate and then you miss the real one. The most useful
thing I did to Zabbix was *deleting* checks nobody acted on.

**Hardware fails in patterns.** Disks go in cohorts, PSUs go in bursts, and
memory errors announce themselves weeks before they become outages if you're
actually reading the logs. Which is half the reason I later built
[logwise](https://github.com/ebin-alex/logwise).

**SSH discipline is security.** Keys, least privilege, and no shared root on
2,000 boxes — not because anyone audited it, but because the blast radius when
you're tired is yourself.

## the handover

I left the fleet better documented than I found it: runbooks for the recurring
incidents, the automation in version control, Zabbix templates someone else
can read. Handing that over cleanly mattered more to me than the last week's
tickets.

## what's next

From 29 December 2026 I'm a **DevOps Engineer at Lumea**, working hands-on
with cloud platforms including AWS — and currently learning **OTG (On the
Go)**. Same instincts, different toolchain: less "catch it when it breaks",
more "make it not break".

The fleet taught me the second job. Now I get to do it.

> 2,000 servers, 43 minutes, and a runbook. That's the whole job.

