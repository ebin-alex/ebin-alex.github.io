---
title: how i job-hunted with a python pipeline and didn't get blacklisted
date: 2026-12-31
summary: jobhunt scrapes public boards, scores every posting against my profile, drafts one tailored email per match — and sends nothing until a human clicks approve. Rate-limited, deduplicated, one follow-up per application.
tags: python, jobhunt, automation, career
draft: false
order: 4
---

There are two ways to job-hunt with automation. The first is the one you've
seen: a script that applies to 500 jobs a night with the same PDF, gets your
email address domain-filtered within a week, and produces interviews with
nobody. The second is the one I wanted: a pipeline that applies to the
**right twenty a day**, with a subject line and body a human recruiter will
actually read, and never gets me blacklisted doing it.

So I built [jobhunt](https://github.com/ebin-alex/jobhunt) — a job-application
pipeline for Linux / systems-administration roles in India. It scrapes public
job boards and company careers pages, scores every posting against a profile
I define, drafts a tailored email per match, and sends it through Gmail SMTP —
slowly, with approval, and never to the same company twice.

```text
scrape ──> score ──> queue ──> compose ──> approve ──> send ──> replies ──> followup
 (boards)   (0-100)   (shortlist) (.eml)    (human)   (SMTP)   (IMAP)     (1 per app)
```

## the pipeline, stage by stage

| Stage | What happens |
|---|---|
| Scrape | Live postings from two Kerala IT-park boards (Technopark, Infopark) and a pan-India company registry |
| Score | Hard-drops off-profile and senior postings, then scores 0–100 on title family, skill overlap and experience fit |
| Compose | Picks a role-family template, injects 3–4 achievement bullets whose keywords actually appear in that job description, attaches a resume |
| Approve | **Nothing is sent until you approve it** |
| Send | Throttled SMTP with warm-up caps, a business-hours window, Sent-folder dedupe and random gaps between sends |
| Replies | IMAP classifies every application as `replied` / `auto-ack` / `bounced` / `silent` |
| Follow up | One threaded follow-up, only after 5 business days, only if the employer stayed silent |

Every stage is a separate command, every stage is inspectable, and the whole
database is a single SQLite file. It even imports Gmail's Sent folder so the
applications I sent by hand are protected by the same duplicate guard.

## the safety model is the product

If you remember one thing from this post: **the rate limits are not a
constraint on the tool, they are the tool.**

- a hard daily send cap — twenty good applications, not 500 random ones
- a per-company cooldown of 60 days — never the same company twice
- a human approval gate before any message leaves the machine
- `send` is a dry run unless you explicitly pass `--go`
- bounce suppression — a hard-bounced address is never reused
- it emails **published HR mailboxes**, never a scraped personal address

The mass-blast approach doesn't just fail ethically; it fails operationally.
Recruiter inboxes have spam filters, and spam filters talk to each other. The
cheapest way to never get blacklisted is to never behave like something that
should be blacklisted.

## what it deliberately does not do

- **No scraping LinkedIn, Naukri, Instahyre or Hirist.** No public job API,
  scraping breaches their terms, and it puts *your* account at risk. Those
  sites get a manual "portal lane" instead.
- **No invented experience, no fake referrals.** The compose step injects
  real bullets whose keywords match the posting — it never writes fiction.
- **No unattended sending.** If I'm not awake to click approve, nothing goes
  out.

## did it work

The honest, non-numeric answer: it kept the job hunt inside the hours I was
willing to spend on it. Mornings became "read the queue, approve the good
ones" instead of "open eleven tabs and despair". That alone paid for the
project.

---

The repo is MIT-licensed with the safety model documented in
`docs/safety.md` — every rate limit and duplicate guard, and why it exists.
Clone it, adapt the profile, and send twenty good emails a day.

