#!/usr/bin/env node
// Fetch BBL data from CricAPI (free plan: 100 calls/day), cache raw responses,
// and build site/data/dashboard.json.
//
// Usage:
//   CRICAPI_KEY=xxx node scripts/update.mjs      # fetch what's needed, then build
//   node scripts/update.mjs --offline            # rebuild from cache only, no API calls
//   node scripts/update.mjs --offline --cache <dir> --out <file> --sample
//
// The call budget is kept small on purpose:
//   - series list refreshed at most every 12 hours (1 call)
//   - one scorecard call per match, once, after it should have finished
//   - stops early if the daily quota is close to the limit

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { buildDashboard, matchTime } from './lib.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, dflt) => (args.includes(name) ? path.resolve(args[args.indexOf(name) + 1]) : dflt);

const OFFLINE = flag('--offline');
const SAMPLE = flag('--sample');
const CACHE = opt('--cache', path.join(ROOT, 'data', 'cache'));
const OUT = opt('--out', path.join(ROOT, 'site', 'data', 'dashboard.json'));
const CONFIG = opt('--config', path.join(ROOT, 'config.json'));

const API = 'https://api.cricapi.com/v1';
const SERIES_REFRESH_MS = 12 * 3600e3;
const SEARCH_RETRY_MS = 24 * 3600e3;
const MATCH_LENGTH_MS = 3.75 * 3600e3; // a T20 is usually ~3.5h
const GIVE_UP_AFTER_MS = 3 * 24 * 3600e3; // stop retrying a match that never reports "ended"
const MAX_SCORECARDS_PER_RUN = 5;
const QUOTA_RESERVE = 15; // leave headroom for manual runs / scorecard surcharges

const readJson = async (f, dflt = null) => (existsSync(f) ? JSON.parse(await readFile(f, 'utf8')) : dflt);
const writeJson = async (f, data) => {
  await mkdir(path.dirname(f), { recursive: true });
  await writeFile(f, `${JSON.stringify(data, null, 2)}\n`);
};

const quota = { used: null, limit: null };
let callsThisRun = 0;

function quotaOk() {
  if (quota.used === null) return true;
  return quota.limit - quota.used > QUOTA_RESERVE;
}

async function api(endpoint, params = {}) {
  const key = process.env.CRICAPI_KEY;
  if (!key) throw new Error('CRICAPI_KEY is not set');
  if (!quotaOk()) throw new Error(`Daily quota nearly used (${quota.used}/${quota.limit}); stopping`);
  const url = new URL(`${API}/${endpoint}`);
  url.search = new URLSearchParams({ apikey: key, offset: '0', ...params });
  const res = await fetch(url);
  callsThisRun += 1;
  if (!res.ok) throw new Error(`${endpoint}: HTTP ${res.status}`);
  const json = await res.json();
  if (json.info) {
    quota.used = json.info.hitsToday ?? quota.used;
    quota.limit = json.info.hitsLimit ?? quota.limit;
  }
  if (json.status !== 'success') throw new Error(`${endpoint}: ${json.reason ?? json.status ?? 'failed'}`);
  return json.data; // never return/persist the apikey echoed in the envelope
}

async function findSeries(config, state) {
  if (config.seriesId) return config.seriesId;
  if (state.seriesId) return state.seriesId;
  if (state.lastSearch && Date.now() - state.lastSearch < SEARCH_RETRY_MS) return null;
  state.lastSearch = Date.now();
  const list = await api('series', { search: config.seriesSearch });
  const candidates = (list ?? [])
    .filter((s) => /big bash/i.test(s.name) && !/women|wbbl/i.test(s.name))
    .filter((s) => !config.seasonMatch || s.name.includes(config.seasonMatch))
    .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
  if (!candidates.length) {
    console.log(`No series found matching "${config.seriesSearch}" / "${config.seasonMatch}" yet.`);
    return null;
  }
  console.log(`Found series: ${candidates[0].name} (${candidates[0].id})`);
  state.seriesId = candidates[0].id;
  return state.seriesId;
}

async function fetchScorecard(id) {
  try {
    return await api('match_scorecard', { id });
  } catch (err) {
    if (/quota/i.test(err.message)) throw err;
    console.log(`Scorecard unavailable for ${id} (${err.message}); falling back to match_info`);
    return api('match_info', { id });
  }
}

async function update(config) {
  const stateFile = path.join(CACHE, 'state.json');
  const seriesFile = path.join(CACHE, 'series_info.json');
  const state = await readJson(stateFile, {});
  const now = Date.now();

  try {
    const seriesId = await findSeries(config, state);
    if (!seriesId) return;

    let series = await readJson(seriesFile);
    if (!series || series.info?.id !== seriesId || !state.seriesFetched || now - state.seriesFetched > SERIES_REFRESH_MS) {
      series = await api('series_info', { id: seriesId });
      state.seriesFetched = now;
      await writeJson(seriesFile, series);
      console.log(`Series list refreshed: ${series.matchList?.length ?? 0} matches`);
    }

    const due = [];
    for (const m of series.matchList ?? []) {
      const t = matchTime(m);
      if (!t || now < t + MATCH_LENGTH_MS || now > t + GIVE_UP_AFTER_MS + MATCH_LENGTH_MS) continue;
      const cached = await readJson(path.join(CACHE, 'matches', `${m.id}.json`));
      if (cached?.matchEnded) continue;
      due.push(m);
    }
    due.sort((a, b) => matchTime(a) - matchTime(b));

    for (const m of due.slice(0, MAX_SCORECARDS_PER_RUN)) {
      const card = await fetchScorecard(m.id);
      if (!card) continue;
      await writeJson(path.join(CACHE, 'matches', `${m.id}.json`), card);
      console.log(`Saved ${card.name ?? m.name}: ${card.status ?? ''}`);
    }
    if (due.length > MAX_SCORECARDS_PER_RUN) console.log(`${due.length - MAX_SCORECARDS_PER_RUN} more matches left for the next run`);
  } catch (err) {
    // Keep going: we still rebuild the dashboard from whatever is cached.
    console.error(`Fetch stopped: ${err.message}`);
  } finally {
    await writeJson(stateFile, state);
    console.log(`API calls this run: ${callsThisRun}; quota today: ${quota.used ?? '?'} / ${quota.limit ?? '?'}`);
  }
}

async function build(config) {
  const series = await readJson(path.join(CACHE, 'series_info.json'));
  const matchDir = path.join(CACHE, 'matches');
  const detailed = new Map();
  if (existsSync(matchDir)) {
    for (const f of await readdir(matchDir)) {
      if (!f.endsWith('.json')) continue;
      const m = await readJson(path.join(matchDir, f));
      detailed.set(m.id, m);
    }
  }
  // Prefer the detailed scorecard; fall back to the fixture-list entry.
  const ids = new Set([...(series?.matchList ?? []).map((m) => m.id), ...detailed.keys()]);
  const rawMatches = [...ids].map((id) => detailed.get(id) ?? series.matchList.find((m) => m.id === id));
  const dashboard = buildDashboard({ config, seriesName: series?.info?.name, rawMatches, sample: SAMPLE });
  // Don't rewrite (and so don't commit) when only the timestamp would change.
  const previous = await readJson(OUT);
  const strip = (d) => JSON.stringify({ ...d, generatedAt: null });
  if (previous && strip(previous) === strip(dashboard)) {
    console.log('Dashboard unchanged; not rewriting');
    return;
  }
  await writeJson(OUT, dashboard);
  console.log(`Wrote ${path.relative(ROOT, OUT)} (${rawMatches.length} matches)`);
}

const config = await readJson(CONFIG);
if (!OFFLINE) await update(config);
await build(config);
