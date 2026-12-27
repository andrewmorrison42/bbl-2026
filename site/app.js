const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? 0 : n % 10]);
const signed = (n, d = 3) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(d);
const SERIES = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `var(--series-${i})`);

let D; // dashboard data
const team = (name) => D.teams.find((t) => t.name === name) ?? { name, short: name, colour: 'var(--muted)' };
const swatch = (name) => `<span class="swatch" style="--team:${team(name).colour}"></span>`;
const when = (t) =>
  t ? new Date(t).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'TBC';
const formPills = (form) =>
  `<span class="form" aria-label="Form">${form
    .map((f) => `<span class="pill ${f.code}" title="${{ W: 'Won', L: 'Lost', N: 'No result', T: 'Tied' }[f.code]} v ${esc(f.opp)}">${f.code === 'N' ? '–' : f.code}</span>`)
    .join('')}</span>`;
const owners = (names) => names.map((n) => `<span class="owner">${esc(n)}</span>`).join('');

let lastLoad = 0;
async function load() {
  lastLoad = Date.now();
  const res = await fetch(`data/dashboard.json?ts=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`No data yet (${res.status})`);
  const next = await res.json();
  if (D && next.generatedAt === D.generatedAt) return; // nothing new
  D = next;
  render();
}

// A tab or home-screen icon left open overnight would otherwise keep showing
// old data: re-check whenever the page comes back into view, and every 10 min.
const refresh = () => { if (Date.now() - lastLoad > 60e3) load().catch(() => {}); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
window.addEventListener('pageshow', (e) => { if (e.persisted) refresh(); });
window.addEventListener('focus', refresh);
setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 10 * 60e3);

function render() {
  document.title = D.title;
  $('title').textContent = D.title;
  $('season').textContent = D.seriesName ?? `BBL ${D.season}: waiting for the season to appear in the data feed`;
  $('updated').innerHTML = `Updated ${esc(new Date(D.generatedAt).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' }))}`;
  $('banner').innerHTML = D.sample ? '<div class="banner"><b>Sample data.</b> These are made-up results for previewing the page. Real results appear once the season starts.</div>' : '';
  $('cut').textContent = D.finalsSpots;
  renderFamily();
  renderLadder();
  renderRace();
  renderSixes();
  renderRecords();
  renderTeams();
  renderMatches();
}

function renderFamily() {
  if (!D.family.length) {
    $('family').innerHTML = '<div class="card empty">Add family members and their teams in <code>config.json</code>.</div>';
    return;
  }
  const best = Math.min(...D.family.map((f) => f.pos));
  const anyPlayed = D.family.some((f) => f.p > 0);
  // Cards run in ladder order; copy so the other sections keep config order.
  $('family').innerHTML = [...D.family]
    .sort((a, b) => a.pos - b.pos)
    .map((f) => {
      const next = f.next ? `Next: v ${esc(f.next.teams.find((t) => t !== f.team))}, ${esc(when(f.next.time))}` : D.upcoming.length || D.results.length ? 'No more games scheduled' : 'Fixtures not loaded yet';
      return `<article class="card fam" style="--team:${team(f.team).colour}">
        ${anyPlayed && f.pos === best ? '<span class="crown">👑 Bragging rights</span>' : ''}
        <div class="who">${esc(f.name)}</div>
        <div class="team">${esc(f.team)}</div>
        <div class="row">
          <div class="pos">${f.p ? ordinal(f.pos).replace(/(\D+)$/, '<small>$1</small>') : '–'}</div>
          <div class="facts">${f.pts} pts · ${f.w}W ${f.l}L${f.nr ? ` ${f.nr}NR` : ''}<br>${f.form.length ? formPills(f.form) : 'No games yet'}</div>
        </div>
        <div class="next">${next}</div>
      </article>`;
    })
    .join('');
}

function renderLadder() {
  const played = D.ladder.reduce((s, r) => s + r.p, 0) / 2;
  $('ladder-sub').textContent = played ? `after ${played} game${played === 1 ? '' : 's'}` : 'season not started';
  $('ladder').innerHTML = `<table>
    <thead><tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>L</th><th title="No result or tie">NR</th><th>Pts</th><th>NRR</th><th>Form</th></tr></thead>
    <tbody>${D.ladder
      .map(
        (r) => `<tr class="${r.owners.length ? 'mine' : ''} ${r.pos === D.finalsSpots ? 'cut' : ''}">
        <td>${r.pos}</td>
        <td>${swatch(r.team)}${esc(r.team)}${owners(r.owners)}</td>
        <td>${r.p}</td><td>${r.w}</td><td>${r.l}</td><td>${r.nr + r.t}</td>
        <td><b>${r.pts}</b></td><td>${r.p ? signed(r.nrr) : '–'}</td>
        <td>${formPills(r.form.slice(-5))}</td></tr>`,
      )
      .join('')}</tbody></table>`;
}

/* ---------- Tooltip helper ---------- */
function tooltip(container) {
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'status');
  container.appendChild(tip);
  return {
    show(html, x, y) {
      tip.innerHTML = html;
      tip.classList.add('on');
      const w = container.clientWidth;
      const tw = tip.offsetWidth;
      tip.style.left = `${Math.min(Math.max(x + 12, 0), w - tw)}px`;
      tip.style.top = `${Math.max(y - tip.offsetHeight - 10, 0)}px`;
    },
    hide() { tip.classList.remove('on'); },
  };
}
const svgPoint = (svg, evt) => {
  const p = svg.createSVGPoint();
  p.x = evt.clientX; p.y = evt.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
};

/* ---------- Ladder race: one line per family team ---------- */
function renderRace() {
  const el = $('race');
  const fam = [...new Map(D.family.map((f) => [f.team, f])).values()].slice(0, 8);
  const rows = fam.map((f, i) => ({ ...D.ladder.find((r) => r.team === f.team), owner: f.name, c: SERIES[i] }));
  if (!rows.some((r) => r.race.length)) { el.innerHTML = '<p class="empty">The race starts after the first game.</p>'; return; }

  const W = Math.max(300, el.clientWidth || 520), H = 290, m = { t: 12, r: 64, b: 42, l: 28 };
  const games = Math.max(D.gamesPerTeam, ...rows.map((r) => r.race.length));
  const maxPts = Math.max(4, ...rows.flatMap((r) => r.race));
  const yMax = Math.ceil(maxPts / 4) * 4;
  const x = (g) => m.l + ((g) / games) * (W - m.l - m.r);
  const y = (p) => H - m.b - (p / yMax) * (H - m.t - m.b);
  const yTicks = Array.from({ length: yMax / 4 + 1 }, (_, i) => i * 4);

  // Direct labels at line ends, nudged apart so they never overlap.
  const ends = rows.map((r) => ({ r, y: y(r.race.at(-1) ?? 0) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 15) ends[i].y = ends[i - 1].y + 15;

  el.innerHTML = `
    <div class="legend">${rows.map((r) => `<span style="--c:${r.c}">${esc(r.team)}</span>`).join('')}</div>
    <div class="chart">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Points after each game for the family's teams">
        ${yTicks.map((t) => `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="${t ? 'var(--grid)' : 'var(--axis)'}" />
          <text x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join('')}
        ${Array.from({ length: games }, (_, i) => i + 1).map((g) => `<text x="${x(g)}" y="${H - m.b + 18}" text-anchor="middle">${g}</text>`).join('')}
        <text x="${(m.l + W - m.r) / 2}" y="${H - 1}" text-anchor="middle">game</text>
        <line class="xh" y1="${m.t}" y2="${H - m.b}" stroke="var(--axis)" visibility="hidden" />
        ${rows.map((r) => {
          const pts = [[x(0), y(0)], ...r.race.map((p, i) => [x(i + 1), y(p)])];
          return `<polyline fill="none" stroke="${r.c}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts.map((p) => p.join(',')).join(' ')}" />
            <circle cx="${pts.at(-1)[0]}" cy="${pts.at(-1)[1]}" r="4" fill="${r.c}" stroke="var(--surface)" stroke-width="2" />`;
        }).join('')}
        ${ends.map(({ r, y: ly }) => `<text class="label" x="${x(games) + 8}" y="${ly + 4}">${esc(team(r.team).short)} · ${r.race.at(-1) ?? 0}</text>`).join('')}
        <rect class="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent" />
      </svg>
    </div>
    <details><summary>Show as table</summary>
      <div class="table-wrap"><table><thead><tr><th>Game</th>${rows.map((r) => `<th>${esc(team(r.team).short)}</th>`).join('')}</tr></thead>
      <tbody>${Array.from({ length: Math.max(...rows.map((r) => r.race.length)) }, (_, g) => `<tr><td>${g + 1}</td>${rows.map((r) => `<td>${r.race[g] ?? '–'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    </details>`;

  const chart = el.querySelector('.chart');
  const svg = chart.querySelector('svg');
  const xh = svg.querySelector('.xh');
  const tip = tooltip(chart);
  const hit = svg.querySelector('.hit');
  hit.addEventListener('pointermove', (e) => {
    const p = svgPoint(svg, e);
    const g = Math.max(1, Math.min(games, Math.round(((p.x - m.l) / (W - m.l - m.r)) * games)));
    xh.setAttribute('x1', x(g)); xh.setAttribute('x2', x(g)); xh.setAttribute('visibility', 'visible');
    const lines = rows
      .map((r) => ({ r, v: r.race[g - 1] }))
      .filter((o) => o.v !== undefined)
      .sort((a, b) => b.v - a.v)
      .map(({ r, v }) => `<div><i style="background:${r.c}"></i>${esc(r.team)} <b>${v} pts</b> ${r.form[g - 1] ? `(${r.form[g - 1].code === 'W' ? 'beat' : r.form[g - 1].code === 'L' ? 'lost to' : 'v'} ${esc(team(r.form[g - 1].opp).short)})` : ''}</div>`)
      .join('');
    const rect = chart.getBoundingClientRect();
    tip.show(`<b>After game ${g}</b>${lines || '<div>Not played yet</div>'}`, e.clientX - rect.left, e.clientY - rect.top);
  });
  hit.addEventListener('pointerleave', () => { tip.hide(); xh.setAttribute('visibility', 'hidden'); });
}

/* ---------- Six-o-meter: horizontal bars, family teams highlighted ---------- */
function renderSixes() {
  const el = $('sixes');
  const rows = D.teams
    .map((t) => ({ team: t.name, v: D.teamStats[t.name]?.sixes, top: D.teamStats[t.name]?.topSixes, owners: D.ladder.find((r) => r.team === t.name)?.owners ?? [] }))
    .filter((r) => r.v !== null && r.v !== undefined)
    .sort((a, b) => b.v - a.v);
  if (!rows.length || rows.every((r) => !r.v)) { el.innerHTML = '<p class="empty">No sixes yet. Check back after the first game.</p>'; return; }

  const W = Math.max(300, el.clientWidth || 520), barH = 22, gap = 8, m = { l: W < 420 ? 128 : 150, r: 40 };
  const H = rows.length * (barH + gap);
  const max = Math.max(...rows.map((r) => r.v));
  const w = (v) => (v / max) * (W - m.l - m.r);
  el.innerHTML = `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Total sixes by team">
    ${rows.map((r, i) => {
      const yy = i * (barH + gap);
      const fill = r.owners.length ? 'var(--series-1)' : 'var(--other)';
      const bw = Math.max(w(r.v), 4);
      return `<g data-i="${i}">
        <rect x="0" y="${yy - gap / 2}" width="${W}" height="${barH + gap}" fill="transparent" />
        <text class="label" x="${m.l - 10}" y="${yy + barH / 2 + 4}" text-anchor="end">${esc(r.team)}</text>
        <path d="M${m.l},${yy} h${bw - 4} a4,4 0 0 1 4,4 v${barH - 8} a4,4 0 0 1 -4,4 h-${bw - 4} z" fill="${fill}" />
        <text class="value" x="${m.l + bw + 6}" y="${yy + barH / 2 + 4}">${r.v}</text>
      </g>`;
    }).join('')}
  </svg></div>
  <p class="note"><span class="swatch" style="--team:var(--series-1)"></span>Family teams &nbsp; <span class="swatch" style="--team:var(--other)"></span>Everyone else</p>`;
  const chart = el.querySelector('.chart');
  const tip = tooltip(chart);
  chart.querySelectorAll('g[data-i]').forEach((g) => {
    const r = rows[g.dataset.i];
    g.addEventListener('pointermove', (e) => {
      const rect = chart.getBoundingClientRect();
      tip.show(`<b>${esc(r.team)}</b>${r.owners.length ? ` (${r.owners.map(esc).join(', ')})` : ''}<div>${r.v} sixes</div>${r.top?.sixes ? `<div>Most: ${esc(r.top.name)} (${r.top.sixes})</div>` : ''}`, e.clientX - rect.left, e.clientY - rect.top);
    });
    g.addEventListener('pointerleave', () => tip.hide());
  });
}

function renderRecords() {
  const r = D.records;
  const items = [
    ['Highest total', r.highestTotal && `${r.highestTotal.r}/${r.highestTotal.w}`, r.highestTotal && `${team(r.highestTotal.team).short} v ${team(r.highestTotal.vs).short}`],
    ['Lowest all-out', r.lowestAllOut && `${r.lowestAllOut.r}`, r.lowestAllOut && `${team(r.lowestAllOut.team).short} v ${team(r.lowestAllOut.vs).short}`],
    ['Biggest win (runs)', r.biggestWinRuns && `${r.biggestWinRuns.value} runs`, r.biggestWinRuns && `${team(r.biggestWinRuns.team).short} beat ${team(r.biggestWinRuns.vs).short}`],
    ['Biggest win (wickets)', r.biggestWinWickets && `${r.biggestWinWickets.value} wkts`, r.biggestWinWickets && `${team(r.biggestWinWickets.team).short} beat ${team(r.biggestWinWickets.vs).short}`],
    ['Top score', r.topScore && `${r.topScore.r} (${r.topScore.b})`, r.topScore && `${r.topScore.name}, ${team(r.topScore.team).short}`],
    ['Best bowling', r.bestBowling && `${r.bestBowling.w}/${r.bestBowling.r}`, r.bestBowling && `${r.bestBowling.name}, ${team(r.bestBowling.team).short}`],
    ['Most sixes in a game', r.mostSixesMatch && `${r.mostSixesMatch.value}`, r.mostSixesMatch && r.mostSixesMatch.teams.map((t) => team(t).short).join(' v ')],
  ].filter(([, v]) => v);
  $('records').innerHTML = items.length
    ? `<dl class="stats">${items.map(([k, v, who]) => `<dt>${k}</dt><dd><b>${esc(v)}</b> <span class="sub">${esc(who)}</span></dd>`).join('')}</dl>`
    : '<p class="empty">Records appear after the first game.</p>';
}

function renderTeams() {
  const teams = [...new Map(D.family.map((f) => [f.team, f])).keys()];
  $('teams').innerHTML = teams
    .map((name) => {
      const s = D.teamStats[name];
      const row = D.ladder.find((r) => r.team === name);
      const left = Math.max(D.gamesPerTeam - row.p, 0);
      const cutRow = D.ladder[D.finalsSpots - 1];
      const behind = cutRow.pts - row.pts;
      const gap = row.pos <= D.finalsSpots ? `In the top ${D.finalsSpots}` : behind ? `${behind} pt${behind === 1 ? '' : 's'} behind ${ordinal(D.finalsSpots)}` : `Level with ${ordinal(D.finalsSpots)} (NRR)`;
      const big = s.biggestWin;
      return `<article class="card fam" style="--team:${team(name).colour}">
        <div class="team">${esc(name)}${owners(row.owners)}</div>
        <dl class="stats">
          <dt>Finals chances</dt><dd>${row.p ? gap : '–'}</dd>
          <dt>Games left</dt><dd>${left}</dd>
          <dt>Net run rate</dt><dd>${row.p ? signed(row.nrr) : '–'}</dd>
          <dt>Top run-scorer</dt><dd>${s.topRuns ? `<span class="nm">${esc(s.topRuns.name)}</span> <b>${s.topRuns.r}</b>` : '–'}</dd>
          <dt>Top wicket-taker</dt><dd>${s.topWickets ? `<span class="nm">${esc(s.topWickets.name)}</span> <b>${s.topWickets.w}</b>` : '–'}</dd>
          <dt>Sixes</dt><dd><b>${s.sixes ?? '–'}</b></dd>
          <dt>Six-hitter</dt><dd>${s.topSixes?.sixes ? `<span class="nm">${esc(s.topSixes.name)}</span> <b>${s.topSixes.sixes}</b>` : '–'}</dd>
          <dt>Highest score</dt><dd>${s.highest ? `${s.highest.r}/${s.highest.w} <span class="sub">v ${esc(team(s.highest.vs).short)}</span>` : '–'}</dd>
          <dt>Biggest win</dt><dd>${big ? [big.runs && `${big.runs.value} runs`, big.wickets && `${big.wickets.value} wkts`].filter(Boolean).join(' · ') : '–'}</dd>
        </dl>
      </article>`;
    })
    .join('');
}

function matchLine(m, showResult) {
  const score = m.innings.length ? `<div class="status">${m.innings.map((i) => `${esc(team(i.team).short)} ${i.r}/${i.w} (${i.overs})`).join(' · ')}</div>` : '';
  return `<li>
    <div>${m.teams.map((t) => `${swatch(t)}${esc(t)}`).join(' <span class="sub">v</span> ')}${m.familyDerby ? '<span class="tag">Family derby</span>' : ''}${m.isFinal ? '<span class="tag">Final</span>' : ''}</div>
    <div class="when">${esc(when(m.time))}${m.venue ? ` · ${esc(m.venue)}` : ''}</div>
    ${showResult ? `${score}<div class="status"><b>${esc(m.status)}</b></div>` : ''}
  </li>`;
}

function renderMatches() {
  const fam = new Set(D.family.map((f) => f.team));
  const up = D.upcoming.filter((m) => m.teams.some((t) => fam.has(t))).slice(0, 6);
  $('upcoming').innerHTML = up.length ? up.map((m) => matchLine(m, false)).join('') : '<li class="empty">Nothing scheduled.</li>';
  $('results').innerHTML = D.results.length ? D.results.slice(0, 6).map((m) => matchLine(m, true)).join('') : '<li class="empty">No results yet.</li>';
}

let resizeTimer;
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === lastWidth || !D) return;
  lastWidth = window.innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { renderRace(); renderSixes(); }, 150);
});

load().catch((err) => {
  $('family').innerHTML = `<div class="card empty">${esc(err.message)}. The first data update hasn't run yet.</div>`;
});
