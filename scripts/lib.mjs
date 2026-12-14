// Pure functions: turn cached CricAPI responses into the dashboard data model.
// No network or file access here, so it is easy to test.

export const TEAMS = [
  { name: 'Adelaide Strikers', short: 'STR', colour: '#0a7fd1' },
  { name: 'Brisbane Heat', short: 'HEA', colour: '#00a9ad' },
  { name: 'Hobart Hurricanes', short: 'HUR', colour: '#6a2c91' },
  { name: 'Melbourne Renegades', short: 'REN', colour: '#e2231a' },
  { name: 'Melbourne Stars', short: 'STA', colour: '#00a651' },
  { name: 'Perth Scorchers', short: 'SCO', colour: '#f26522' },
  { name: 'Sydney Sixers', short: 'SIX', colour: '#e4007c' },
  { name: 'Sydney Thunder', short: 'THU', colour: '#8cbf26' },
];

const FULL_INNINGS_BALLS = 120;

const clean = (s) => String(s ?? '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Map any API spelling ("Sydney Sixers", "Sydney Sixers Inning 1") to a canonical team name. */
export function canonicalTeam(name) {
  const n = clean(name);
  if (!n) return null;
  return TEAMS.find((t) => n.includes(clean(t.name)))?.name ?? null;
}

/**
 * Which team batted in an innings. CricAPI labels are messy: the second innings
 * often reads "Melbourne Renegades,Perth Scorchers Inning 1" (both teams named).
 * Rule: a label naming one unused team is that team; a label naming both goes to
 * whichever team hasn't batted yet; anything after both have batted (super overs)
 * returns null.
 */
export function inningTeam(label, teams, used) {
  const named = teams.filter((t) => clean(label).includes(clean(t)));
  const unused = teams.filter((t) => !used.has(t));
  if (named.length === 1) return used.has(named[0]) ? null : named[0];
  if (named.length > 1) return unused[0] ?? null;
  return null;
}

/** "19.4" overs -> 118 balls. */
export function oversToBalls(o) {
  if (o === undefined || o === null || o === '') return 0;
  const [whole, part = '0'] = String(o).split('.');
  return Number(whole) * 6 + Number(part);
}

export function ballsToOvers(balls) {
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

const FINALS_RE = /\b(qualifier|knockout|challenger|eliminator|final)\b/i;
const LEAGUE_RE = /\b\d+(st|nd|rd|th) match\b/i;
export const isFinalsMatch = (name) => FINALS_RE.test(name ?? '') && !LEAGUE_RE.test(name ?? '');

/** CricAPI dateTimeGMT has no zone suffix; it is UTC. */
export function matchTime(m) {
  const s = m.dateTimeGMT || m.date;
  if (!s) return null;
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) || s.length <= 10 ? s : `${s}Z`);
  return Number.isNaN(t) ? null : t;
}

/** Normalise one match (series_info list entry, match_info, or match_scorecard payload). */
export function normaliseMatch(raw) {
  const teams = (raw.teams ?? []).map(canonicalTeam).filter(Boolean);
  const status = raw.status ?? '';

  // First innings per team only (later ones are super overs).
  const innings = [];
  const batted = new Set();
  for (const s of raw.score ?? []) {
    const team = inningTeam(s.inning, teams, batted);
    if (!team) continue;
    batted.add(team);
    const balls = oversToBalls(s.o);
    innings.push({ team, r: Number(s.r) || 0, w: Number(s.w) || 0, balls, allOut: Number(s.w) >= 10 });
  }

  let result = null;
  const looksFinished = raw.matchEnded || /\bwon\b|\btied?\b|no result|abandon/i.test(status);
  if (looksFinished) {
    const winner = canonicalTeam(raw.matchWinner) ?? (/\bwon\b/i.test(status) ? canonicalTeam(status.split(/\bwon\b/i)[0]) : null);
    if (winner) result = { type: 'win', winner };
    else if (/no result|abandon/i.test(status)) result = { type: 'nr' };
    else if (/\btied?\b/i.test(status)) result = { type: 'tie' };
  }

  let margin = null;
  const mm = status.match(/won by (\d+)\s*(run|wkt|wicket)/i);
  if (mm) margin = { value: Number(mm[1]), unit: /run/i.test(mm[2]) ? 'runs' : 'wickets' };

  // Player-level stats come only from match_scorecard.
  let batting = null;
  let bowling = null;
  if (Array.isArray(raw.scorecard)) {
    batting = [];
    bowling = [];
    const seen = new Set();
    for (const inn of raw.scorecard) {
      const batTeam = inningTeam(inn.inning, teams, seen);
      if (!batTeam) continue;
      seen.add(batTeam);
      const bowlTeam = teams.find((t) => t !== batTeam) ?? null;
      for (const b of inn.batting ?? []) {
        batting.push({
          team: batTeam,
          id: b.batsman?.id ?? b.batsman?.name,
          name: b.batsman?.name ?? 'Unknown',
          r: Number(b.r) || 0,
          b: Number(b.b) || 0,
          fours: Number(b['4s']) || 0,
          sixes: Number(b['6s']) || 0,
        });
      }
      for (const b of inn.bowling ?? []) {
        bowling.push({
          team: bowlTeam,
          id: b.bowler?.id ?? b.bowler?.name,
          name: b.bowler?.name ?? 'Unknown',
          w: Number(b.w) || 0,
          r: Number(b.r) || 0,
          balls: oversToBalls(b.o),
        });
      }
    }
  }

  return {
    id: raw.id,
    name: raw.name ?? teams.join(' v '),
    venue: raw.venue ?? '',
    time: matchTime(raw),
    teams,
    isFinal: isFinalsMatch(raw.name),
    started: Boolean(raw.matchStarted),
    ended: Boolean(raw.matchEnded) || result !== null,
    status,
    result,
    margin,
    innings,
    batting,
    bowling,
  };
}

function emptyRow(team) {
  return { team, p: 0, w: 0, l: 0, t: 0, nr: 0, pts: 0, rf: 0, bf: 0, ra: 0, bb: 0, nrr: 0, form: [], race: [] };
}

/** Ladder from league (non-finals) matches with a result. */
export function computeLadder(matches, points) {
  const rows = new Map(TEAMS.map((t) => [t.name, emptyRow(t.name)]));
  const done = matches
    .filter((m) => !m.isFinal && m.result && m.teams.length === 2)
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0));

  for (const m of done) {
    for (const team of m.teams) {
      const row = rows.get(team);
      const opp = m.teams.find((t) => t !== team);
      row.p += 1;
      let code;
      if (m.result.type === 'win') {
        code = m.result.winner === team ? 'W' : 'L';
        if (code === 'W') { row.w += 1; row.pts += points.win; } else { row.l += 1; row.pts += points.loss ?? 0; }
      } else if (m.result.type === 'tie') {
        code = 'T'; row.t += 1; row.pts += points.tie;
      } else {
        code = 'N'; row.nr += 1; row.pts += points.noResult;
      }
      row.form.push({ code, opp, id: m.id });
      row.race.push(row.pts);

      if (m.result.type !== 'nr') {
        const mine = m.innings.find((i) => i.team === team);
        const theirs = m.innings.find((i) => i.team === opp);
        if (mine && theirs) {
          row.rf += mine.r;
          row.bf += mine.allOut ? FULL_INNINGS_BALLS : mine.balls;
          row.ra += theirs.r;
          row.bb += theirs.allOut ? FULL_INNINGS_BALLS : theirs.balls;
        }
      }
    }
  }

  const ladder = [...rows.values()].map((r) => ({
    ...r,
    nrr: r.bf && r.bb ? r.rf / (r.bf / 6) - r.ra / (r.bb / 6) : 0,
  }));
  ladder.sort((a, b) => b.pts - a.pts || b.nrr - a.nrr || b.w - a.w || a.team.localeCompare(b.team));
  ladder.forEach((r, i) => { r.pos = i + 1; });
  return ladder;
}

function topBy(list, key, tiebreak) {
  return [...list].sort((a, b) => b[key] - a[key] || (tiebreak ? tiebreak(a, b) : 0))[0] ?? null;
}

function aggregate(rows, fields) {
  const map = new Map();
  for (const r of rows) {
    const k = `${r.team}|${r.id}`;
    const cur = map.get(k) ?? { team: r.team, id: r.id, name: r.name, games: 0 };
    cur.games += 1;
    for (const f of fields) cur[f] = (cur[f] ?? 0) + r[f];
    map.set(k, cur);
  }
  return [...map.values()];
}

/** Per-team stats across all completed matches (finals included). */
export function computeTeamStats(matches) {
  const done = matches.filter((m) => m.ended);
  const batting = aggregate(done.flatMap((m) => m.batting ?? []), ['r', 'b', 'sixes', 'fours']);
  const bowling = aggregate(done.flatMap((m) => m.bowling ?? []), ['w', 'r', 'balls']);
  const stats = {};
  for (const { name } of TEAMS) {
    const games = done.filter((m) => m.teams.includes(name));
    const inns = games.flatMap((m) => m.innings.filter((i) => i.team === name).map((i) => ({ ...i, match: m })));
    const highest = topBy(inns, 'r');
    const wins = games.filter((m) => m.result?.type === 'win' && m.result.winner === name && m.margin);
    const bigRuns = topBy(wins.filter((m) => m.margin.unit === 'runs').map((m) => ({ ...m.margin, match: m })), 'value');
    const bigWkts = topBy(wins.filter((m) => m.margin.unit === 'wickets').map((m) => ({ ...m.margin, match: m })), 'value');
    const bat = batting.filter((b) => b.team === name);
    const bowl = bowling.filter((b) => b.team === name);
    const hasCards = games.some((m) => m.batting);
    stats[name] = {
      sixes: hasCards ? bat.reduce((s, b) => s + b.sixes, 0) : null,
      topRuns: pick(topBy(bat, 'r'), ['name', 'r', 'games']),
      topWickets: pick(topBy(bowl, 'w', (a, b) => a.r - b.r), ['name', 'w', 'r', 'games']),
      topSixes: pick(topBy(bat, 'sixes'), ['name', 'sixes']),
      highest: highest && { r: highest.r, w: highest.w, vs: highest.match.teams.find((t) => t !== name) },
      biggestWin: (bigRuns || bigWkts) && {
        runs: bigRuns && { value: bigRuns.value, vs: bigRuns.match.teams.find((t) => t !== name) },
        wickets: bigWkts && { value: bigWkts.value, vs: bigWkts.match.teams.find((t) => t !== name) },
      },
    };
  }
  return stats;
}

const pick = (o, keys) => (o ? Object.fromEntries(keys.map((k) => [k, o[k]])) : null);

/** League-wide records. */
export function computeRecords(matches) {
  const done = matches.filter((m) => m.ended);
  const inns = done.flatMap((m) => m.innings.map((i) => ({ ...i, vs: m.teams.find((t) => t !== i.team) })));
  const allOut = inns.filter((i) => i.allOut);
  const wins = done.filter((m) => m.margin && m.result?.type === 'win');
  const winBy = (unit) => {
    const w = topBy(wins.filter((m) => m.margin.unit === unit).map((m) => ({ v: m.margin.value, m })), 'v');
    return w && { value: w.v, team: w.m.result.winner, vs: w.m.teams.find((t) => t !== w.m.result.winner) };
  };
  const bat = done.flatMap((m) => (m.batting ?? []).map((b) => ({ ...b, vs: m.teams.find((t) => t !== b.team) })));
  const bowl = done.flatMap((m) => (m.bowling ?? []).map((b) => ({ ...b, vs: m.teams.find((t) => t !== b.team) })));
  const matchSixes = done
    .filter((m) => m.batting)
    .map((m) => ({ value: m.batting.reduce((s, b) => s + b.sixes, 0), teams: m.teams }));
  const hi = topBy(inns, 'r');
  const lo = allOut.length ? [...allOut].sort((a, b) => a.r - b.r)[0] : null;
  const topBat = topBy(bat, 'r', (a, b) => a.b - b.b);
  const topBowl = topBy(bowl, 'w', (a, b) => a.r - b.r);
  return {
    highestTotal: hi && { r: hi.r, w: hi.w, team: hi.team, vs: hi.vs },
    lowestAllOut: lo && { r: lo.r, team: lo.team, vs: lo.vs },
    biggestWinRuns: winBy('runs'),
    biggestWinWickets: winBy('wickets'),
    topScore: topBat && { name: topBat.name, r: topBat.r, b: topBat.b, team: topBat.team, vs: topBat.vs },
    bestBowling: topBowl && { name: topBowl.name, w: topBowl.w, r: topBowl.r, team: topBowl.team, vs: topBowl.vs },
    mostSixesMatch: topBy(matchSixes, 'value'),
  };
}

const summariseMatch = (m) => ({
  id: m.id,
  name: m.name,
  time: m.time,
  venue: m.venue,
  teams: m.teams,
  isFinal: m.isFinal,
  status: m.status,
  result: m.result,
  innings: m.innings.map(({ team, r, w, balls }) => ({ team, r, w, overs: ballsToOvers(balls) })),
});

/** Assemble everything the web page needs. */
export function buildDashboard({ config, seriesName, rawMatches, now = Date.now(), sample = false }) {
  const matches = rawMatches.map(normaliseMatch).filter((m) => m.teams.length === 2);
  const ladder = computeLadder(matches, config.points);
  const teamStats = computeTeamStats(matches);
  const byTeam = new Map(ladder.map((r) => [r.team, r]));
  const family = (config.family ?? [])
    .map((f) => ({ name: f.name, team: canonicalTeam(f.team) }))
    .filter((f) => f.team);
  const familyTeams = new Set(family.map((f) => f.team));

  const upcoming = matches
    .filter((m) => !m.ended && m.time && m.time > now - 5 * 3600e3)
    .sort((a, b) => a.time - b.time)
    .map(summariseMatch);
  const results = matches
    .filter((m) => m.ended)
    .sort((a, b) => (b.time ?? 0) - (a.time ?? 0))
    .map(summariseMatch);

  return {
    generatedAt: new Date(now).toISOString(),
    sample,
    title: config.title,
    season: config.season,
    seriesName: seriesName ?? null,
    finalsSpots: config.finalsSpots ?? 4,
    gamesPerTeam: config.gamesPerTeam ?? 10,
    teams: TEAMS,
    family: family.map((f) => {
      const row = byTeam.get(f.team);
      const next = upcoming.find((m) => m.teams.includes(f.team));
      return { ...f, pos: row.pos, pts: row.pts, w: row.w, l: row.l, nr: row.nr + row.t, p: row.p, nrr: row.nrr, form: row.form.slice(-5), next: next ?? null };
    }),
    ladder: ladder.map(({ rf, bf, ra, bb, ...r }) => ({ ...r, owners: family.filter((f) => f.team === r.team).map((f) => f.name) })),
    teamStats,
    records: computeRecords(matches),
    upcoming: upcoming.slice(0, 12).map((m) => ({ ...m, familyDerby: m.teams.every((t) => familyTeams.has(t)) })),
    results: results.slice(0, 10).map((m) => ({ ...m, familyDerby: m.teams.every((t) => familyTeams.has(t)) })),
  };
}
