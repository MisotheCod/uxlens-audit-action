#!/usr/bin/env node
/**
 * UXLens Audit Gate.
 *
 * Runs one audit, prints the score and the highest-severity findings, writes a job
 * summary, and fails the step when the score drops below the threshold.
 *
 * Works two ways:
 *   GitHub Action  - reads INPUT_* env, writes to $GITHUB_STEP_SUMMARY
 *   Locally        - UXLENS_URL=... UXLENS_API_KEY=... node index.js
 */

const { collect } = require('./lib/collect.js');

const input = (name, fallback) => {
  const gh = process.env[`INPUT_${name.toUpperCase()}`];
  if (gh !== undefined && gh !== '') return gh;
  const local = process.env[`UXLENS_${name.toUpperCase()}`];
  if (local !== undefined && local !== '') return local;
  return fallback;
};

const url = input('url');
const apiKey = input('api_key', process.env.UXLENS_API_KEY);
const minScore = Number(input('min_score', '7'));
const baseUrl = input('base_url', 'https://www.uxlens.io').replace(/\/+$/, '');
const timeoutMinutes = Number(input('timeout_minutes', '6'));
const failOnMajor = String(input('fail_on_major', 'false')).toLowerCase() === 'true';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, init = {}, timeoutMs = 60_000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
      signal: ctl.signal,
    });
    const text = await res.text();
    let body;
    try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text.slice(0, 400) }; }
    if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
    return body;
  } finally {
    clearTimeout(t);
  }
}

function grade(score, criticals = 0) {
  if (criticals > 0) return 'has critical issues';
  if (score >= 9) return 'strong';
  if (score >= 7.5) return 'solid';
  if (score >= 6) return 'needs work';
  return 'failing';
}
async function main() {
  if (!url) throw new Error('url input is required');
  if (!apiKey) throw new Error('api_key input is required (store it as a repository secret)');

  console.log(`UXLens: auditing ${url}`);
  const sub = await call('/api/audit', { method: 'POST', body: JSON.stringify({ url }) });
  const jobId = sub.jobId;
  if (!jobId) throw new Error('no jobId returned');

  const deadline = Date.now() + timeoutMinutes * 60_000;
  let state = 'processing';
  while (Date.now() < deadline) {
    await sleep(6000);
    try {
      const s = await call(`/api/audit/status/${encodeURIComponent(jobId)}`, { method: 'GET' }, 30_000);
      state = s.status ?? state;
      console.log(`  status=${state} progress=${s.progress ?? '?'}`);
    } catch (e) {
      console.log(`  status poll failed: ${e.message}`);
    }
    if (state === 'completed' || state === 'failed') break;
  }
  if (state !== 'completed') throw new Error(`audit ${jobId} did not complete (status=${state})`);

  const payload = await call(`/api/audit/result/${encodeURIComponent(jobId)}`, { method: 'GET' }, 120_000);
  const report = payload.report ?? {};
  const score = typeof report.overall === 'number' ? report.overall : null;
  if (score === null) throw new Error('audit finished but no score was stored');

  const { findings, rawTotal } = collect(report);
  const majors = findings.filter((f) => f.severity === 'critical' || f.severity === 'major');
  const measuredMajors = majors.filter((f) => f.evidence === 'measured');
  const judgements = findings.filter((f) => f.evidence === 'judgement');
  const criticals = findings.filter((f) => f.severity === 'critical').length;

  const lines = [];
  lines.push(`## UXLens audit: ${score.toFixed(1)}/10 (${grade(score, criticals)})`);
  lines.push('');
  lines.push(`**${url}**  `);
  lines.push(`Job \`${jobId}\` · audit \`${report._audit_version ?? 'unknown'}\``);
  lines.push('');
  lines.push('| | count |');
  lines.push('|---|---|');
  lines.push(`| critical | ${criticals} |`);
  lines.push(`| major | ${majors.filter((f) => f.severity === 'major').length} |`);
  lines.push(`| minor | ${findings.filter((f) => f.severity === 'minor').length} |`);
  lines.push(`| measured findings | ${findings.filter((f) => f.evidence === 'measured').length} |`);
  lines.push(`| judgements (not defects) | ${judgements.length} |`);
  lines.push(`| raw report rows | ${rawTotal} (same defect across viewports is merged) |`);
  lines.push('');

  const top = [...measuredMajors, ...majors.filter((f) => f.evidence !== 'measured')].slice(0, 10);
  if (top.length) {
    lines.push('### Fix first');
    lines.push('');
    lines.push('| severity | evidence | selector | what | seen |');
    lines.push('|---|---|---|---|---|');
    for (const f of top) {
      lines.push(`| ${f.severity} | ${f.evidence} | \`${f.selector ?? '-'}\` | ${(f.title || '').replace(/\|/g, '/')} | ${f.occurrences}x |`);
    }
    lines.push('');
  }
  if (judgements.length) {
    lines.push(`> ${judgements.length} findings had no selector attached. They are labelled judgements, not defects, and did not fail this check.`);
    lines.push('');
  }

  const belowThreshold = score < minScore;
  lines.push(belowThreshold
    ? `**FAILED**: score ${score.toFixed(1)} is below the ${minScore}/10 threshold.`
    : `**PASSED**: score ${score.toFixed(1)} meets the ${minScore}/10 threshold.`);

  const body = lines.join('\n');
  console.log('\n' + body);

  if (process.env.GITHUB_STEP_SUMMARY) {
    const fs = await import('node:fs');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, body + '\n');
  }
  if (process.env.GITHUB_OUTPUT) {
    const fs = await import('node:fs');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `score=${score}\njob_id=${jobId}\nmajors=${majors.length}\n`);
  }

  if (belowThreshold) {
    console.error(`\nUXLens gate failed: ${score} < ${minScore}`);
    process.exitCode = 1;
    return;
  }
  if (failOnMajor && measuredMajors.length > 0) {
    console.error(`\nUXLens gate failed: ${measuredMajors.length} measured major findings`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`UXLens action error: ${err.message}`);
  process.exitCode = 1;
});
