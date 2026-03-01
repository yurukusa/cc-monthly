#!/usr/bin/env node
/**
 * cc-monthly — Monthly Claude Code activity report
 *
 * Generates a Markdown summary of last month (or any specified month):
 * hours, sessions, commits, lines, Ghost Days, week-by-week breakdown.
 *
 * Zero dependencies. Node.js 18+. ESM.
 *
 * Usage:
 *   npx cc-monthly              # Last complete month
 *   npx cc-monthly --month 2026-01  # Specific month
 *   npx cc-monthly --json       # JSON output
 *   npx cc-monthly --current    # Current month to date
 */

import { readdir, stat, open } from 'node:fs/promises';
import { readdirSync, statSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { homedir } from 'node:os';

const HOME = homedir();
const MAX_SESSION_HOURS = 8;

// ── CLI args ──────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const helpFlag    = args.includes('--help') || args.includes('-h');
const jsonFlag    = args.includes('--json');
const currentFlag = args.includes('--current');
const monthArg    = args.find(a => a.startsWith('--month=')) || (args[args.indexOf('--month') + 1] !== undefined && !args[args.indexOf('--month') + 1]?.startsWith('--') ? `--month=${args[args.indexOf('--month') + 1]}` : null);

if (helpFlag) {
  console.log(`cc-monthly — Monthly Claude Code activity report

USAGE
  npx cc-monthly                  # Last complete month
  npx cc-monthly --month 2026-02  # Specific month (YYYY-MM)
  npx cc-monthly --current        # Current month to date
  npx cc-monthly --json           # JSON output for piping
  npx cc-monthly --help           # Show this help

OUTPUT
  Markdown report: hours, sessions, commits, lines, Ghost Days, weekly breakdown
  Pipe to a file: npx cc-monthly > feb-2026.md
  Then paste into note/Zenn/dev.to as your monthly retrospective.
`);
  process.exit(0);
}

// ── Determine target month ────────────────────────────────────────────────────
const now = new Date();
let targetYear, targetMonth;

if (monthArg) {
  const m = (monthArg.replace('--month=', '') || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) { console.error('Error: --month must be YYYY-MM (e.g. 2026-02)'); process.exit(1); }
  targetYear  = parseInt(m[1]);
  targetMonth = parseInt(m[2]) - 1; // 0-indexed
} else if (currentFlag) {
  targetYear  = now.getFullYear();
  targetMonth = now.getMonth();
} else {
  // Last complete month
  const d = new Date(now.getFullYear(), now.getMonth(), 1);
  d.setMonth(d.getMonth() - 1);
  targetYear  = d.getFullYear();
  targetMonth = d.getMonth();
}

const monthStart = new Date(targetYear, targetMonth, 1);
const monthEnd   = new Date(targetYear, targetMonth + 1, 1); // exclusive
const monthLabel = monthStart.toLocaleString('en-US', { month: 'long', year: 'numeric' });
const monthSlug  = `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}`;

// ── Helpers: JSONL scanning ───────────────────────────────────────────────────
async function readFirstLastLine(filePath) {
  const fh = await open(filePath, 'r');
  try {
    const buf = Buffer.alloc(8192);
    const { bytesRead } = await fh.read(buf, 0, 8192, 0);
    if (bytesRead === 0) return null;
    const firstChunk = buf.toString('utf8', 0, bytesRead);
    const nl = firstChunk.indexOf('\n');
    const firstLine = nl >= 0 ? firstChunk.substring(0, nl) : firstChunk;

    const fileStat = await fh.stat();
    const size = fileStat.size;
    if (size < 2) return { firstLine, lastLine: firstLine };
    const readSize = Math.min(65536, size);
    const tailBuf = Buffer.alloc(readSize);
    const { bytesRead: tb } = await fh.read(tailBuf, 0, readSize, size - readSize);
    const lines = tailBuf.toString('utf8', 0, tb).split('\n').filter(l => l.trim());
    return { firstLine, lastLine: lines[lines.length - 1] || firstLine };
  } finally { await fh.close(); }
}

function parseTimestamp(jsonLine) {
  try {
    const d = JSON.parse(jsonLine);
    const ts = d.timestamp || d.ts;
    if (ts) return new Date(ts);
  } catch {}
  return null;
}

function weekKey(date) {
  // ISO week Monday
  const d = new Date(date);
  const day = d.getDay();
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
  d.setHours(0,0,0,0);
  return d.toISOString().slice(0, 10);
}

// ── Scan sessions in the month ────────────────────────────────────────────────
if (!jsonFlag) process.stdout.write(`  Reading session data...\r`);

const claudeDir  = join(HOME, '.claude');
const projectsDir = join(claudeDir, 'projects');

const sessions = [];
let projectDirs;
try { projectDirs = await readdir(projectsDir); } catch { projectDirs = []; }

for (const projDir of projectDirs) {
  const projPath = join(projectsDir, projDir);
  const ps = await stat(projPath).catch(() => null);
  if (!ps?.isDirectory()) continue;
  let files;
  try { files = await readdir(projPath); } catch { continue; }
  for (const file of files) {
    if (!file.endsWith('.jsonl')) continue;
    const fp = join(projPath, file);
    const fs2 = await stat(fp).catch(() => null);
    if (!fs2 || fs2.size < 50) continue;
    try {
      const r = await readFirstLastLine(fp);
      if (!r) continue;
      const s = parseTimestamp(r.firstLine);
      const e = parseTimestamp(r.lastLine);
      if (!s || !e) continue;
      const durMs = e - s;
      if (durMs < 0 || durMs > 7 * 24 * 60 * 60 * 1000) continue;
      const durH = durMs / (1000 * 60 * 60);
      if (durH > MAX_SESSION_HOURS) continue; // exclude autonomous runs
      // only sessions starting in the target month
      if (s >= monthStart && s < monthEnd) {
        sessions.push({ start: s, end: e, durationHours: durH });
      }
    } catch {}
  }
}

// ── Git stats for the month ───────────────────────────────────────────────────
if (!jsonFlag) process.stdout.write(`  Reading git data...    \r`);

const SCAN_ROOTS = [join(HOME,'projects'), join(HOME,'aetheria'), join(HOME,'draemorth')].filter(r => existsSync(r));

function findGitRepos(root, depth = 0) {
  if (depth > 2) return [];
  const repos = [];
  let entries; try { entries = readdirSync(root); } catch { return repos; }
  for (const e of entries) {
    if (e.startsWith('.')) continue;
    const full = join(root, e);
    try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
    if (existsSync(join(full, '.git'))) repos.push(full);
    else repos.push(...findGitRepos(full, depth + 1));
  }
  return repos;
}

const since = monthStart.toISOString().slice(0, 10);
const until = monthEnd.toISOString().slice(0, 10);

let totalCommits = 0, totalInsertions = 0, totalDeletions = 0;
const repoActivity = [];

for (const root of SCAN_ROOTS) {
  for (const repo of findGitRepos(root)) {
    const cr = spawnSync('git', ['log', `--since=${since}`, `--until=${until}`, '--oneline', '--no-merges'], { cwd: repo, encoding: 'utf8', timeout: 5000 });
    const commits = (cr.stdout || '').trim().split('\n').filter(Boolean).length;
    if (commits === 0) continue;
    const sr = spawnSync('git', ['log', `--since=${since}`, `--until=${until}`, '--no-merges', '--shortstat', '--format='], { cwd: repo, encoding: 'utf8', timeout: 8000 });
    let ins = 0, del = 0;
    for (const line of (sr.stdout || '').split('\n')) {
      const im = line.match(/(\d+) insertion/); const dm = line.match(/(\d+) deletion/);
      if (im) ins += parseInt(im[1]); if (dm) del += parseInt(dm[1]);
    }
    totalCommits += commits; totalInsertions += ins; totalDeletions += del;
    repoActivity.push({ name: repo.split('/').pop(), commits, netLines: ins - del });
  }
}
repoActivity.sort((a, b) => b.commits - a.commits);

// ── Weekly breakdown ──────────────────────────────────────────────────────────
const weekData = {};
for (const s of sessions) {
  const k = weekKey(s.start);
  if (!weekData[k]) weekData[k] = { hours: 0, sessions: 0 };
  weekData[k].hours += s.durationHours;
  weekData[k].sessions++;
}

// Weekly commits
const allRepos = [];
for (const root of SCAN_ROOTS) allRepos.push(...findGitRepos(root));

// Generate week starts within the month
const weeks = [];
let d = new Date(monthStart);
// align to Monday
const dow = d.getDay();
if (dow !== 1) d.setDate(d.getDate() + (dow === 0 ? 1 : 8 - dow));
while (d < monthEnd) {
  const wStart = new Date(d);
  const wEnd   = new Date(d); wEnd.setDate(wEnd.getDate() + 7);
  weeks.push({ start: wStart, end: wEnd });
  d.setDate(d.getDate() + 7);
}

for (const w of weeks) {
  const ws = w.start.toISOString().slice(0, 10);
  const we = w.end.toISOString().slice(0, 10);
  if (!weekData[ws]) weekData[ws] = { hours: 0, sessions: 0 };
  let wCommits = 0;
  for (const repo of allRepos) {
    const cr = spawnSync('git', ['log', `--since=${ws}`, `--until=${we}`, '--oneline', '--no-merges'], { cwd: repo, encoding: 'utf8', timeout: 3000 });
    wCommits += (cr.stdout || '').trim().split('\n').filter(Boolean).length;
  }
  weekData[ws].commits = wCommits;
}

// ── Ghost Days (days with commits but no CC session) ─────────────────────────
const sessionDays = new Set(sessions.map(s => s.start.toLocaleDateString('en-CA')));
const allCommitDays = new Set();
for (const repo of allRepos) {
  const cr = spawnSync('git', ['log', `--since=${since}`, `--until=${until}`, '--no-merges', '--format=%ad', '--date=format:%Y-%m-%d'], { cwd: repo, encoding: 'utf8', timeout: 5000 });
  for (const line of (cr.stdout || '').trim().split('\n').filter(Boolean)) allCommitDays.add(line);
}
const ghostDays = [...allCommitDays].filter(d => !sessionDays.has(d)).sort();

// ── Totals ────────────────────────────────────────────────────────────────────
const totalHours    = sessions.reduce((s, x) => s + x.durationHours, 0);
const totalSessions = sessions.length;
const activeDays    = sessionDays.size;
const daysInMonth   = Math.round((monthEnd - monthStart) / (1000 * 60 * 60 * 24));
const netLines      = totalInsertions - totalDeletions;

// ── JSON output ───────────────────────────────────────────────────────────────
if (jsonFlag) {
  console.log(JSON.stringify({
    version: '1.0.0',
    month: monthSlug,
    monthLabel,
    generatedAt: new Date().toISOString(),
    stats: {
      totalHours:    Math.round(totalHours * 10) / 10,
      totalSessions,
      activeDays,
      daysInMonth,
      totalCommits,
      totalInsertions,
      totalDeletions,
      netLines,
      activeRepos:   repoActivity.length,
      ghostDayCount: ghostDays.length,
    },
    topRepos: repoActivity.slice(0, 10),
    ghostDays,
    weeklyBreakdown: Object.entries(weekData).sort((a,b) => a[0].localeCompare(b[0])).map(([k,v]) => ({
      weekStart: k,
      hours:     Math.round((v.hours || 0) * 10) / 10,
      sessions:  v.sessions || 0,
      commits:   v.commits  || 0,
    })),
  }, null, 2));
  process.exit(0);
}

// ── Markdown output ───────────────────────────────────────────────────────────
process.stdout.write('\x1b[2K\r');

function fmtH(h)  { return h.toFixed(1) + 'h'; }
function fmtK(n)  { return Math.abs(n) >= 1000 ? (n/1000).toFixed(1) + 'k' : String(Math.round(n)); }
function fmtPct(a,b) { return b > 0 ? Math.round(a/b*100) + '%' : '—'; }

const today = new Date().toISOString().slice(0, 10);

let md = `# ${monthLabel} — Claude Code Monthly Report
*Generated ${today} via [cc-monthly](https://github.com/yurukusa/cc-monthly)*

---

## Summary

| | |
|---|---|
| **Hours with Claude Code** | **${fmtH(totalHours)}** |
| Sessions | ${totalSessions} |
| Active days | ${activeDays} / ${daysInMonth} (${fmtPct(activeDays, daysInMonth)}) |
| Commits | ${totalCommits.toLocaleString()} |
| Lines added | +${totalInsertions.toLocaleString()} |
| Lines removed | -${totalDeletions.toLocaleString()} |
| **Net lines** | **${netLines >= 0 ? '+' : ''}${netLines.toLocaleString()}** |
| Active repos | ${repoActivity.length} |
| Ghost Days | ${ghostDays.length} *(committed code, no CC session)* |

`;

if (weeks.length > 0) {
  md += `## Week by Week\n\n`;
  md += `| Week | Hours | Sessions | Commits | Efficiency |\n`;
  md += `|------|-------|---------|---------|------------|\n`;
  for (const w of weeks) {
    const k = w.start.toISOString().slice(0, 10);
    const wd = weekData[k] || { hours: 0, sessions: 0, commits: 0 };
    const eff = wd.hours > 0 ? (wd.commits / wd.hours).toFixed(1) + '/h' : '—';
    const label = w.start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    md += `| ${label} | ${fmtH(wd.hours || 0)} | ${wd.sessions || 0} | ${wd.commits || 0} | ${eff} |\n`;
  }
  md += '\n';
}

if (repoActivity.length > 0) {
  md += `## Most Active Repos\n\n`;
  for (const r of repoActivity.slice(0, 8)) {
    const bar = '█'.repeat(Math.round(r.commits / repoActivity[0].commits * 10));
    md += `- **${r.name}** ${bar} ${r.commits} commits`;
    if (r.netLines !== 0) md += `, ${r.netLines >= 0 ? '+' : ''}${fmtK(r.netLines)} lines`;
    md += '\n';
  }
  md += '\n';
}

if (ghostDays.length > 0) {
  md += `## Ghost Days (${ghostDays.length})\n`;
  md += `*Days I committed code but had no Claude Code sessions*\n\n`;
  md += ghostDays.map(d => `- ${d}`).join('\n') + '\n\n';
}

md += `---\n*Made with [cc-monthly](https://github.com/yurukusa/cc-monthly) — part of [cc-toolkit](https://yurukusa.github.io/cc-toolkit/)*\n`;

console.log(md);
