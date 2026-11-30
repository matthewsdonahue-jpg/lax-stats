// Family "watch" page: a view-only live scoreboard opened with #/watch/<code>.
// No buttons that change anything; refreshes itself every few seconds.

import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { resolveTheme, applyTheme, badgeHTML, fullLogoSrc } from './themes.js';
import { gameStatus, timeToMinutes, periodAt, currentPeriod } from './store.js';
import { tournamentLogo } from './tournaments.js';

const KEY = 'laxstats.watch';
const REFRESH_MS = 10000;
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let current = null;   // { code, data, error, updated }
let timer = null;
let viewEl = null;

export const active = () => !!current;
export const rememberedCode = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
export function forget() { try { localStorage.removeItem(KEY); localStorage.removeItem(KEY + '.data'); } catch { /* ignore */ } }

export function show(code, view) {
  code = (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  viewEl = view;
  document.body.classList.add('watch-mode');
  document.body.dataset.view = 'watch';
  if (!current || current.code !== code) {
    let cached = null;
    try { if (localStorage.getItem(KEY) === code) cached = JSON.parse(localStorage.getItem(KEY + '.data') || 'null'); } catch { /* ignore */ }
    current = { code, data: cached, error: '', updated: null };
  }
  try { localStorage.setItem(KEY, code); } catch { /* ignore */ }
  draw();
  refresh();
  clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
}

export function hide() {
  if (!current) return;
  current = null;
  clearInterval(timer);
  document.body.classList.remove('watch-mode');
}

document.addEventListener('visibilitychange', () => { if (current && !document.hidden) refresh(); });

async function refresh() {
  const c = current;
  if (!c) return;
  if (!SUPABASE_URL || !SUPABASE_KEY) { c.error = 'Live scores are not set up.'; return draw(); }
  try {
    const headers = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
    if (SUPABASE_KEY.startsWith('eyJ')) headers.Authorization = 'Bearer ' + SUPABASE_KEY;
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/lax_watch`, { method: 'POST', headers, body: JSON.stringify({ p_watch: c.code }) });
    if (!res.ok) throw new Error('Server error ' + res.status);
    const data = await res.json();
    if (current !== c) return;
    if (!data) { c.error = 'This watch link is not valid. Ask a team parent to send it again.'; c.data = null; return draw(); }
    c.data = data; c.error = ''; c.updated = new Date();
    try { localStorage.setItem(KEY + '.data', JSON.stringify(data)); } catch { /* ignore */ }
  } catch {
    if (current !== c) return;
    c.error = c.data ? "Can't reach the scoreboard right now. Showing the last update; retrying…" : "Can't reach the scoreboard. Check your connection; retrying…";
  }
  draw();
}

// ---------------------------------------------------------------------------

function fmtTime(d) { return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
function fmtDay(dateStr, opts = { weekday: 'long', month: 'short', day: 'numeric' }) {
  if (!dateStr) return 'Date TBD';
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, opts);
}
const isToday = dateStr => { const n = new Date(); return dateStr === `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; };

// Score and goal list for one game from the taps.
function gameView(g, events, players, st) {
  const ev = events.filter(e => e.gameId === g.id);
  const scoreEv = ev.filter(e => e.stat === 'score');
  let us = null, them = null;
  if (scoreEv.length) {
    us = 0; them = 0;
    scoreEv.forEach(e => { if (e.playerId === '_us') us = Math.max(0, us + e.delta); else if (e.playerId === '_them') them = Math.max(0, them + e.delta); });
  }
  if (!scoreEv.length || (us + them === 0 && st !== 'live')) {   // 0–0 that isn't live: not tracked yet
    const n = v => (v === '' || v == null ? null : +v);
    us = n(g.ourScore); them = n(g.oppScore);
  }
  // Goal list: + adds goals, − takes back the most recent one(s)
  const goals = [];
  const add = (who, at, d) => {
    if (d > 0) for (let i = 0; i < d; i++) goals.push({ who, at });
    else for (let i = 0; i < -d; i++) { const idx = goals.map(x => x.who).lastIndexOf(who); if (idx >= 0) goals.splice(idx, 1); }
  };
  ev.forEach(e => {
    if (e.stat === 'goals' && !e.playerId.startsWith('_')) add(e.playerId, e.at, e.delta);
    else if (e.stat === 'score' && e.playerId === '_them') add('_them', e.at, e.delta);
  });
  const label = who => {
    if (who === '_them') return `${g.opponent || 'Opponent'} goal`;
    const p = players.find(x => x.id === who);
    return p ? `${p.name}${p.number ? ' #' + p.number : ''}` : 'Goal';
  };
  return { us, them, goals: goals.map(x => ({ text: label(x.who), opp: x.who === '_them', at: new Date(x.at), q: periodAt(g, x.at) })).reverse() };
}

function draw() {
  if (!current || !viewEl) return;
  const { data, error, updated } = current;
  const team = data ? data.team : null;
  const teamName = team ? [team.club, team.gradYear].filter(Boolean).join(' ') : 'Live scores';
  if (team) applyTheme(resolveTheme({ themeId: team.themeId || 'maddogs-utah', customTheme: team.customTheme }));
  document.title = teamName + ' · Live';

  const brand = document.getElementById('brand');
  if (brand) brand.innerHTML = `${badgeHTML(team || { club: 'Mad Dogs' })}
    <div class="brand-text"><div class="team">${h(teamName)}</div><div class="sub">Live scores</div></div>`;

  if (!data) {
    viewEl.innerHTML = `<div class="empty"><div class="spinner"></div><p>${h(error || 'Loading scores…')}</p></div>`;
    return;
  }

  const players = data.players || [];
  const events = data.events || [];
  const games = (data.games || []).map(x => ({ ...x.data, id: x.id }))
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || timeToMinutes(a.time) - timeToMinutes(b.time));
  const now = Date.now();
  const withStatus = games.map(g => { const st = gameStatus(g, now); return { g, st, v: gameView(g, events, players, st) }; });
  // Live games always go on top, even if they aren't scheduled for today.
  const live = withStatus.filter(x => x.st === 'live');
  const rest = withStatus.filter(x => x.st !== 'live');
  const today = rest.filter(x => isToday(x.g.date));
  const upcoming = rest.filter(x => !isToday(x.g.date) && x.st === 'upcoming');
  const earlier = rest.filter(x => !isToday(x.g.date) && x.st !== 'upcoming').reverse().slice(0, 12);

  const big = ({ g, st, v }) => {
    const hasScore = v.us != null && v.them != null;
    const q = currentPeriod(g);
    const badge = st === 'live' ? `<span class="w-live"><span class="dot"></span>LIVE${q ? ' · ' + h(q === 'OT' ? 'Overtime' : q) : ''}</span>`
      : (st === 'final' || st === 'past') ? '<span class="w-final">Final</span>'
      : `<span class="w-time">${h(g.time || 'Time TBD')}</span>`;
    const win = hasScore && (st === 'final' || st === 'past') ? (v.us > v.them ? 'W' : v.us < v.them ? 'L' : 'T') : '';
    return `<div class="w-card ${st}">
      <div class="w-top">${badge}<span class="w-meta">${h([g.time && st !== 'upcoming' ? g.time : '', g.location, g.gameNo && /^P\d+$/i.test(g.gameNo) ? 'Pool ' + g.gameNo.slice(1) : g.gameNo ? 'Game ' + g.gameNo : ''].filter(Boolean).join(' · '))}</span></div>
      <div class="w-row us"><span>${h(teamName)}</span><b>${hasScore ? v.us : ''}</b></div>
      <div class="w-row"><span>${h(g.opponent || 'Opponent TBD')}</span><b>${hasScore ? v.them : ''}</b></div>
      ${win ? `<div class="w-result ${win}">${win === 'W' ? 'Win' : win === 'L' ? 'Loss' : 'Tie'}</div>` : ''}
      ${g.tournament ? `<div class="w-tourney">${tournamentLogo(g) ? `<img src="${h(tournamentLogo(g))}" alt="">` : ''}<span>${h(g.tournament)}</span></div>` : ''}
      ${v.goals.length ? `<ul class="w-goals">${v.goals.map(x => `<li class="${x.opp ? 'opp' : ''}"><span>${x.opp ? '' : '🥍 '}${h(x.text)}</span><time>${x.q ? h(x.q) + ' · ' : ''}${h(fmtTime(x.at))}</time></li>`).join('')}</ul>` : ''}
    </div>`;
  };
  const small = ({ g, st, v }) => {
    const hasScore = v.us != null && v.them != null;
    const win = hasScore && st !== 'upcoming' ? (v.us > v.them ? 'W' : v.us < v.them ? 'L' : 'T') : '';
    return `<div class="w-small">
      <div><b>${h(fmtDay(g.date, { weekday: 'short', month: 'short', day: 'numeric' }))}${g.time ? ' · ' + h(g.time) : ''}</b>
        <small>vs ${h(g.opponent || 'TBD')}${g.location ? ' · ' + h(g.location) : ''}</small></div>
      ${win ? `<span class="gc-res ${win}">${win} ${v.us}-${v.them}</span>` : ''}
    </div>`;
  };

  const full = fullLogoSrc(team);
  viewEl.innerHTML = `
    ${full ? `<img class="full-logo w-logo" src="${h(full)}" alt="${h(teamName)}">` : ''}
    ${live.length ? `<div class="w-banner"><span class="dot"></span>${live.length === 1 ? `Game in progress${currentPeriod(live[0].g) ? ' · ' + h(currentPeriod(live[0].g) === 'OT' ? 'Overtime' : 'Quarter ' + currentPeriod(live[0].g).slice(1)) : ''}` : live.length + ' games in progress'}</div>` : ''}
    ${live.length ? `<h3 class="group-t">Live now</h3>${live.map(big).join('')}` : ''}
    ${today.length ? `<h3 class="group-t">Today · ${h(fmtDay(today[0].g.date))}</h3>${today.map(big).join('')}` : ''}
    ${!today.length && !live.length && upcoming.length ? `<h3 class="group-t">Next game</h3>${big(upcoming[0])}` : ''}
    ${upcoming.length > (today.length || live.length ? 0 : 1) ? `<h3 class="group-t">Coming up</h3><div class="card list">${upcoming.slice(today.length || live.length ? 0 : 1, 12).map(small).join('')}</div>` : ''}
    ${earlier.length ? `<h3 class="group-t">Earlier results</h3><div class="card list">${earlier.map(small).join('')}</div>` : ''}
    ${!games.length ? '<div class="empty"><p>No games on the schedule yet.</p></div>' : ''}
    <p class="w-foot ${error ? 'err' : ''}">${h(error || (updated ? `Updated ${updated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })} · refreshes automatically` : 'Refreshing…'))}</p>
    <p class="w-foot"><a href="#/games" data-action="leave-watch">Keeping stats? Open the stat tracker</a></p>
  `;
}
