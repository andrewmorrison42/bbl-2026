#!/usr/bin/env node
// Generate a fake, CricAPI-shaped season into a cache directory, for previewing the page.
//   node scripts/sample.mjs <cache-dir> [playedMatches=26]
// Then: node scripts/update.mjs --offline --sample --cache <cache-dir> --out <file>

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { TEAMS } from './lib.mjs';

const dir = path.resolve(process.argv[2] ?? 'sample-cache');
const played = Number(process.argv[3] ?? 26);

let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const int = (a, b) => a + Math.floor(rand() * (b - a + 1));
const ord = (n) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? 0 : n % 10]}`;

const players = Object.fromEntries(
  TEAMS.map((t) => [t.name, Array.from({ length: 11 }, (_, i) => ({ id: `${t.short}-${i}`, name: `${t.short} Player ${i + 1}` }))]),
);

function innings(bat, bowl, target) {
  let r = 0, w = 0, balls = 0;
  const bats = players[bat].map((p) => ({ batsman: p, r: 0, b: 0, '4s': 0, '6s': 0 }));
  const bowlers = players[bowl].slice(6).map((p) => ({ bowler: p, balls: 0, r: 0, w: 0 }));
  let striker = 0;
  while (balls < 120 && w < 10 && !(target && r > target)) {
    const bwl = bowlers[Math.floor(balls / 6) % 5];
    const x = rand();
    const runs = x < 0.05 ? -1 : x < 0.38 ? 0 : x < 0.72 ? 1 : x < 0.8 ? 2 : x < 0.93 ? 4 : 6;
    balls += 1; bwl.balls += 1; bats[striker].b += 1;
    if (runs < 0) { w += 1; bwl.w += 1; striker = w + 1; continue; }
    r += runs; bwl.r += runs; bats[striker].r += runs;
    if (runs === 4) bats[striker]['4s'] += 1;
    if (runs === 6) bats[striker]['6s'] += 1;
  }
  return {
    score: { r, w, o: `${Math.floor(balls / 6)}.${balls % 6}`, inning: `${bat} Inning 1` },
    card: {
      inning: `${bat} Inning 1`,
      batting: bats.filter((b) => b.b > 0),
      bowling: bowlers.map((b) => ({ bowler: b.bowler, o: `${Math.floor(b.balls / 6)}.${b.balls % 6}`, r: b.r, w: b.w })),
    },
  };
}

// Round-robin-ish fixture: 40 league games, then 4 finals.
const fixtures = [];
for (let round = 0; fixtures.length < 40; round++) {
  for (let i = 0; i < TEAMS.length && fixtures.length < 40; i++) {
    const j = (i + round + 1) % TEAMS.length;
    if (i < j || round > 3) fixtures.push([TEAMS[i].name, TEAMS[j].name]);
  }
}
const start = Date.parse('2026-12-14T08:15:00Z');
const list = fixtures.map(([a, b], n) => ({
  id: `sample-${n + 1}`,
  name: `${a} vs ${b}, ${ord(n + 1)} Match`,
  matchType: 't20',
  venue: 'Sample Ground',
  dateTimeGMT: new Date(start + Math.floor(n / 1.4) * 24 * 3600e3).toISOString().slice(0, 19),
  teams: [a, b],
}));
['Qualifier', 'Knockout', 'Challenger', 'Final'].forEach((f, i) =>
  list.push({ id: `sample-f${i}`, name: `TBA vs TBA, ${f}`, venue: 'Sample Ground', dateTimeGMT: new Date(start + (31 + i * 2) * 24 * 3600e3).toISOString().slice(0, 19), teams: ['TBA', 'TBA'] }),
);

await mkdir(path.join(dir, 'matches'), { recursive: true });
for (const m of list.slice(0, played)) {
  const [a, b] = m.teams;
  const nr = rand() < 0.04;
  if (nr) {
    Object.assign(m, { status: 'No result', matchStarted: true, matchEnded: true, score: [] });
    await writeFile(path.join(dir, 'matches', `${m.id}.json`), JSON.stringify({ ...m, scorecard: [] }));
    continue;
  }
  const first = innings(a, b);
  const second = innings(b, a, first.score.r);
  const chased = second.score.r > first.score.r;
  const status = chased
    ? `${b} won by ${10 - second.score.w} wkts`
    : second.score.r === first.score.r
      ? `Match tied (${a} won the Super Over)`
      : `${a} won by ${first.score.r - second.score.r} runs`;
  const card = {
    ...m,
    status,
    matchStarted: true,
    matchEnded: true,
    matchWinner: chased ? b : a,
    score: [first.score, second.score],
    scorecard: [first.card, second.card],
  };
  Object.assign(m, { status, matchStarted: true, matchEnded: true });
  await writeFile(path.join(dir, 'matches', `${m.id}.json`), JSON.stringify(card));
}
for (const m of list.slice(played)) Object.assign(m, { status: 'Match not started', matchStarted: false, matchEnded: false });

await writeFile(
  path.join(dir, 'series_info.json'),
  JSON.stringify({ info: { id: 'sample-series', name: 'Big Bash League 2026-27 (SAMPLE)' }, matchList: list }),
);
console.log(`Sample season written to ${dir} (${played} played)`);
