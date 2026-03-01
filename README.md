# cc-monthly

> Monthly Claude Code activity report — hours, commits, Ghost Days, week-by-week breakdown in Markdown.

```
# February 2026 — Claude Code Monthly Report
*Generated 2026-03-01 via cc-monthly*

---

## Summary

| | |
|---|---|
| **Hours with Claude Code** | **23.2h** |
| Sessions | 84 |
| Active days | 8 / 28 (29%) |
| Commits | 529 |
| Lines added | +383,987 |
| Lines removed | -92,535 |
| **Net lines** | **+291,452** |
| Active repos | 24 |
| Ghost Days | 19 *(committed code, no CC session)* |

## Week by Week

| Week | Hours | Sessions | Commits | Efficiency |
|------|-------|---------|---------|------------|
| Feb 2 | 1.0h | 22 | 28 | 28.3/h |
| Feb 9 | 0.2h | 7 | 74 | 353.8/h |
| Feb 16 | 17.3h | 39 | 366 | 21.2/h |
| Feb 23 | 4.8h | 16 | 69 | 14.5/h |

## Most Active Repos

- **spell-cascade** ██████████ 276 commits, +123.4k lines
- **nursery-shift** ██ 65 commits, +33.9k lines

## Ghost Days (19)
*Days I committed code but had no Claude Code sessions*

- 2026-02-01
- 2026-02-02
...
```

## Usage

```bash
npx cc-monthly              # Last complete month
npx cc-monthly --current    # Current month to date
npx cc-monthly --month 2026-01  # Specific month
npx cc-monthly --json       # JSON output for piping
npx cc-monthly > feb-2026.md    # Save to file
```

## What it measures

- **Hours** — Claude Code session hours (sessions >8h excluded as autonomous runs)
- **Sessions** — number of JSONL session files
- **Commits / Lines** — scans `~/projects`, `~/aetheria`, `~/draemorth` for git repos
- **Ghost Days** — days you committed code but had no Claude Code sessions
- **Week by Week** — Monday-aligned weekly breakdown with efficiency (commits/hour)

## Why this exists

Your monthly retrospective, auto-generated. Copy the Markdown output and paste it into your blog, Zenn article, or note. The `--json` flag lets you pipe into dashboards or other tools.

## Part of cc-toolkit

One of [35 free tools](https://yurukusa.github.io/cc-toolkit/) for understanding your Claude Code usage.

## License

MIT
