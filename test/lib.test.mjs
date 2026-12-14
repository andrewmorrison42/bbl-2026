import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDashboard, canonicalTeam, computeLadder, isFinalsMatch, normaliseMatch, oversToBalls } from '../scripts/lib.mjs';

const points = { win: 2, tie: 1, noResult: 1, loss: 0 };

const card = (id, a, b, sA, sB, status, winner, extra = {}) => ({
  id,
  name: `${a} vs ${b}, ${id}th Match`,
  dateTimeGMT: `2026-12-${String(10 + Number(id)).padStart(2, '0')}T08:15:00`,
  teams: [a, b],
  status,
  matchStarted: true,
  matchEnded: true,
  matchWinner: winner,
  score: [
    { r: sA[0], w: sA[1], o: sA[2], inning: `${a} Inning 1` },
    { r: sB[0], w: sB[1], o: sB[2], inning: `${b} Inning 1` },
  ],
  ...extra,
});

test('team names and overs', () => {
  assert.equal(canonicalTeam('Perth Scorchers Inning 1'), 'Perth Scorchers');
  assert.equal(canonicalTeam('sydney sixers'), 'Sydney Sixers');
  assert.equal(canonicalTeam('TBA'), null);
  assert.equal(oversToBalls('19.4'), 118);
  assert.equal(oversToBalls(20), 120);
});

test('finals detection', () => {
  assert.equal(isFinalsMatch('Sydney Sixers vs Perth Scorchers, Final'), true);
  assert.equal(isFinalsMatch('TBA vs TBA, Qualifier'), true);
  assert.equal(isFinalsMatch('Sydney Sixers vs Perth Scorchers, 12th Match'), false);
});

test('results: win, no result, super-over tie', () => {
  const win = normaliseMatch(card(1, 'Perth Scorchers', 'Sydney Sixers', [180, 5, '20'], [150, 10, '18.2'], 'Perth Scorchers won by 30 runs', 'Perth Scorchers'));
  assert.deepEqual(win.result, { type: 'win', winner: 'Perth Scorchers' });
  assert.deepEqual(win.margin, { value: 30, unit: 'runs' });

  const nr = normaliseMatch({ id: 'x', name: 'Brisbane Heat vs Sydney Thunder, 3rd Match', teams: ['Brisbane Heat', 'Sydney Thunder'], status: 'No result', matchEnded: true, score: [] });
  assert.deepEqual(nr.result, { type: 'nr' });

  const so = normaliseMatch(card(4, 'Brisbane Heat', 'Melbourne Stars', [160, 6, '20'], [160, 8, '20'], 'Match tied (Melbourne Stars won the Super Over)', 'Melbourne Stars'));
  assert.deepEqual(so.result, { type: 'win', winner: 'Melbourne Stars' });

  const live = normaliseMatch({ id: 'l', name: 'A', teams: ['Brisbane Heat', 'Sydney Thunder'], status: 'Sydney Thunder need 20 runs in 12 balls', matchStarted: true, matchEnded: false });
  assert.equal(live.result, null);
  assert.equal(live.ended, false);
});

test('ladder points and NRR (all-out counts as full 20 overs)', () => {
  const matches = [
    card(1, 'Perth Scorchers', 'Sydney Sixers', [180, 5, '20'], [150, 10, '18.2'], 'Perth Scorchers won by 30 runs', 'Perth Scorchers'),
    card(2, 'Sydney Sixers', 'Brisbane Heat', [140, 7, '20'], [141, 2, '15'], 'Brisbane Heat won by 8 wkts', 'Brisbane Heat'),
  ].map(normaliseMatch);
  const ladder = computeLadder(matches, points);
  const scorchers = ladder.find((r) => r.team === 'Perth Scorchers');
  const sixers = ladder.find((r) => r.team === 'Sydney Sixers');
  assert.equal(scorchers.pts, 2);
  assert.equal(sixers.pts, 0);
  assert.equal(sixers.p, 2);
  // Scorchers: 180/20 - 150/20 = +1.5
  assert.ok(Math.abs(scorchers.nrr - 1.5) < 1e-9);
  // Sixers: (150+140)/(20+20) - (180+141)/(20+15)
  assert.ok(Math.abs(sixers.nrr - (290 / 40 - 321 / 35)) < 1e-9);
  // Heat ranks above Scorchers on NRR: 141/15 - 140/20 = 2.4
  assert.equal(ladder[0].team, 'Brisbane Heat');
  assert.deepEqual(sixers.form.map((f) => f.code), ['L', 'L']);
});

test('finals are excluded from the ladder', () => {
  const final = card(9, 'Perth Scorchers', 'Sydney Sixers', [180, 5, '20'], [150, 10, '18.2'], 'Perth Scorchers won by 30 runs', 'Perth Scorchers', { name: 'Perth Scorchers vs Sydney Sixers, Final' });
  const ladder = computeLadder([normaliseMatch(final)], points);
  assert.equal(ladder.find((r) => r.team === 'Perth Scorchers').p, 0);
});

test('dashboard uses scorecard player stats', () => {
  const m = card(1, 'Perth Scorchers', 'Sydney Sixers', [180, 5, '20'], [150, 10, '18.2'], 'Perth Scorchers won by 30 runs', 'Perth Scorchers', {
    scorecard: [
      {
        inning: 'Perth Scorchers Inning 1',
        batting: [{ batsman: { id: 'p1', name: 'Bat One' }, r: 90, b: 50, '4s': 8, '6s': 5 }],
        bowling: [{ bowler: { id: 's1', name: 'Bowl Six' }, o: '4', r: 30, w: 2 }],
      },
      {
        inning: 'Sydney Sixers Inning 1',
        batting: [{ batsman: { id: 's2', name: 'Six Bat' }, r: 40, b: 30, '4s': 2, '6s': 3 }],
        bowling: [{ bowler: { id: 'p2', name: 'Bowl Perth' }, o: '3.2', r: 20, w: 4 }],
      },
    ],
  });
  const d = buildDashboard({ config: { points, family: [{ name: 'Kid', team: 'Perth Scorchers' }] }, rawMatches: [m], now: Date.parse('2026-12-20T00:00:00Z') });
  assert.equal(d.teamStats['Perth Scorchers'].sixes, 5);
  assert.equal(d.teamStats['Perth Scorchers'].topWickets.name, 'Bowl Perth');
  assert.equal(d.teamStats['Sydney Sixers'].topWickets.name, 'Bowl Six');
  assert.equal(d.records.bestBowling.w, 4);
  assert.equal(d.family[0].pos, 1);
  assert.equal(d.results.length, 1);
});

test('config.json is valid and every family team is a BBL club', async () => {
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(new URL('../config.json', import.meta.url), 'utf8');
  let config;
  try {
    config = JSON.parse(text);
  } catch (err) {
    assert.fail(`config.json is not valid JSON (check for a missing comma): ${err.message}`);
  }
  for (const f of config.family ?? []) {
    assert.ok(canonicalTeam(f.team), `"${f.team}" (for ${f.name}) isn't one of the 8 BBL teams`);
  }
});

test('real CricAPI innings labels: second innings names both teams', () => {
  // Shape taken from the live BBL 2026-27 1st Match response.
  const m = normaliseMatch({
    id: 'real-1',
    name: 'Melbourne Renegades vs Perth Scorchers, 1st Match, Big Bash League 2026-27',
    dateTimeGMT: '2026-12-14T08:15:00',
    teams: ['Melbourne Renegades', 'Perth Scorchers'],
    status: 'Perth Scorchers won by 4 wkts',
    matchWinner: 'Perth Scorchers',
    matchStarted: true,
    matchEnded: true,
    score: [
      { r: 163, w: 6, o: 20, inning: 'melbourne renegades Inning 1' },
      { r: 164, w: 6, o: 17.3, inning: 'Melbourne Renegades,Perth Scorchers Inning 1' },
    ],
    scorecard: [
      { inning: 'melbourne renegades Inning 1', batting: [{ batsman: { id: 'a', name: 'Ren Bat' }, r: 50, b: 30, '4s': 2, '6s': 4 }], bowling: [{ bowler: { id: 'b', name: 'Sco Bowl' }, o: 4, r: 30, w: 3 }] },
      { inning: 'Melbourne Renegades,Perth Scorchers Inning 1', batting: [{ batsman: { id: 'c', name: 'Sco Bat' }, r: 70, b: 40, '4s': 5, '6s': 6 }], bowling: [{ bowler: { id: 'd', name: 'Ren Bowl' }, o: 3.3, r: 40, w: 2 }] },
    ],
  });
  assert.deepEqual(m.innings.map((i) => [i.team, i.r, i.balls]), [['Melbourne Renegades', 163, 120], ['Perth Scorchers', 164, 105]]);
  assert.deepEqual(m.batting.map((b) => [b.team, b.name]), [['Melbourne Renegades', 'Ren Bat'], ['Perth Scorchers', 'Sco Bat']]);
  assert.deepEqual(m.bowling.map((b) => [b.team, b.name]), [['Perth Scorchers', 'Sco Bowl'], ['Melbourne Renegades', 'Ren Bowl']]);
  const ladder = computeLadder([m], points);
  // Scorchers: 164/17.5 - 163/20 = +1.2214
  assert.ok(Math.abs(ladder.find((r) => r.team === 'Perth Scorchers').nrr - (164 / 17.5 - 163 / 20)) < 1e-9);
});
