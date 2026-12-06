import * as store from './store.js';
import { THEMES, resolveTheme, applyTheme, badgeHTML, fullLogoSrc } from './themes.js';
import * as tm from './tm-import.js';
import { exportExcel, shareOrDownload } from './export.js';
import * as sync from './sync.js';
import * as watch from './watch.js';
import { tournamentLogo } from './tournaments.js';
import { APP_URL } from './config.js';

// ---------------------------------------------------------------------------
// tiny helpers
const $ = (sel, root = document) => root.querySelector(sel);
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');
const undoStack = [];
let importState = null;     // transient state for the Import screen
let gamesFilter = 'upcoming';
let statsTournament = '';
let wakeLock = null;

const ICONS = {
  games: '<svg viewBox="0 0 24 24"><path d="M7 3v3M17 3v3M3.5 9h17M5 5h14a1.5 1.5 0 0 1 1.5 1.5v12A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5v-12A1.5 1.5 0 0 1 5 5Z"/></svg>',
  stats: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  roster: '<svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/></svg>',
  import: '<svg viewBox="0 0 24 24"><path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
  settings: '<svg viewBox="0 0 24 24"><path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  undo: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
};

function fmtDate(d, opts = { weekday: 'short', month: 'short', day: 'numeric' }) {
  if (!d) return 'Date TBD';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, opts);
}
function gameDateTime(g) {
  if (!g.date) return null;
  const [y, m, d] = g.date.split('-').map(Number);
  const mins = store.timeToMinutes(g.time);
  return new Date(y, m - 1, d, Math.floor(mins / 60), mins % 60);
}
// "12" -> "Game 12", "P1" -> "Pool 1" (Tourney Machine pool play)
function gameLabel(no) {
  if (!no) return '';
  if (/^\d+$/.test(no)) return 'Game ' + no;
  const m = /^P(\d+)$/i.exec(no);
  return m ? 'Pool ' + m[1] : no;
}
function result(g) {
  const sc = store.score(g);
  if (sc.us == null || sc.them == null) return null;
  const r = sc.us > sc.them ? 'W' : sc.us < sc.them ? 'L' : 'T';
  return { r, text: `${r} ${sc.us}-${sc.them}` };
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;

// ---------------------------------------------------------------------------
// theme + header
function syncLabel(teamId) {
  const st = sync.getStatus(), n = sync.pendingCount(teamId);
  if (st.state === 'syncing') return 'Shared · syncing…';
  if (st.state === 'offline') return `Shared · offline${n ? ` · ${n} waiting` : ''}`;
  if (st.state === 'error') return 'Shared · sync problem';
  return n ? `Shared · ${n} to send` : 'Shared · up to date';
}
const fmtCode = c => (c && c.length > 6 ? c.slice(0, -6) + '-' + c.slice(-6) : c || '');

function refreshChrome() {
  if (watch.active()) return;
  const team = store.activeTeam();
  const theme = resolveTheme(team);
  applyTheme(theme);
  const name = store.teamName(team) || 'My Team';
  $('#brand').innerHTML = `${badgeHTML(team)}<div class="brand-text"><div class="team">${h(name)}</div><div class="sub">${h(sync.isShared(team.id) ? syncLabel(team.id) : 'Lacrosse Stats')}</div></div>`;
  const p = store.activePlayer();
  $('#player-chip').innerHTML = `${p.number ? `<b>#${h(p.number)}</b> ` : ''}${h((p.name || 'Choose player').split(' ')[0])}<span class="caret">▾</span>`;
  document.title = name + ' Stats';
}

// ---------------------------------------------------------------------------
// router
function route() {
  const hash = location.hash.replace(/^#\/?/, '') || 'games';
  const [name, arg] = hash.split('/');
  document.querySelectorAll('.tabbar a').forEach(a =>
    a.classList.toggle('active', a.dataset.tab === ({ game: 'games', player: 'roster' }[name] || name)));
  document.body.dataset.view = name;
  if (name === 'watch') { releaseWake(); watch.show(decodeURIComponent(arg || ''), view); return; }
  watch.hide();
  if (name !== 'game') releaseWake();
  if (name === 'join') {            // link from another parent: #/join/CODE
    history.replaceState(null, '', '#/settings');
    document.body.dataset.view = 'settings';
    renderSettings();
    setTimeout(() => openJoinDialog(decodeURIComponent(arg || '')), 0);
    return;
  }
  ({ games: renderGames, game: () => renderGame(arg), stats: renderStats, roster: renderRoster, player: () => renderPlayer(arg),
     import: renderImport, settings: renderSettings }[name] || renderGames)();
}
function render() {
  const y = window.scrollY;
  refreshChrome();
  route();
  window.scrollTo(0, y);
}
window.addEventListener('hashchange', () => {
  route(); refreshChrome(); window.scrollTo(0, 0);
  // Someone who only had the watch page open and now opens the tracker: set it up.
  if (!watch.active() && !store.get().settings.setupDone && !$('#dialog').open && !location.hash.startsWith('#/join/')) {
    editPlayerDialog(store.activePlayer(), { welcome: true });
  }
});

// ---------------------------------------------------------------------------
// GAMES LIST
// Right side of a game card: LIVE + score, final result, or a chevron.
function statusBadge(g, r) {
  const st = store.gameStatus(g);
  if (st === 'live') {
    const sc = store.score(g);
    const q = store.currentPeriod(g);
    return `<div class="gc-res live"><span class="dot"></span>LIVE${q ? ' ' + h(q) : ''}${sc.us != null && sc.them != null ? ` · ${sc.us}-${sc.them}` : ''}</div>`;
  }
  if (r && st !== 'upcoming') return `<div class="gc-res ${r.r}">${h(r.text)}</div>`;
  return '<div class="gc-chev">›</div>';
}

function statSummary(gameId, playerId) {
  const l = store.statLine(gameId, playerId);
  const parts = [];
  if (l.goals) parts.push(`${l.goals}G`);
  if (l.assists) parts.push(`${l.assists}A`);
  if (l.fow || l.fol) parts.push(`${l.fow || 0}/${(l.fow || 0) + (l.fol || 0)} FO`);
  if (l.gb) parts.push(`${l.gb}GB`);
  return parts.join(' · ');
}

function renderGames() {
  const s = store.get();
  const p = store.activePlayer();
  const now = Date.now();
  const all = store.sortedGames();
  const isPast = g => {
    const st = store.gameStatus(g, now);
    return st === 'final' || st === 'past' || (!g.date && (result(g) || store.gameHasStats(g.id, p.id)));
  };
  let list = gamesFilter === 'upcoming' ? all.filter(g => !isPast(g))
    : gamesFilter === 'past' ? all.filter(isPast).reverse() : all;

  let html = `<div class="seg">
    ${['upcoming', 'past', 'all'].map(f => `<button data-action="filter" data-f="${f}" class="${gamesFilter === f ? 'on' : ''}">${{ upcoming: 'Upcoming', past: 'Results', all: 'All' }[f]}</button>`).join('')}
  </div>`;

  if (!all.length) {
    html += `<div class="empty">
      <div class="empty-icon">${ICONS.games}</div>
      <h2>No games yet</h2>
      <p>Import a schedule from Tourney Machine, or add a game by hand.</p>
      <a class="btn primary" href="#/import">Import schedule</a>
      <button class="btn" data-action="new-game">Add a game</button>
    </div>`;
  } else if (!list.length) {
    html += `<div class="empty small"><p>${gamesFilter === 'upcoming' ? 'No upcoming games.' : 'No results yet.'}</p></div>`;
  } else {
    let lastGroup = '';
    list.forEach(g => {
      const group = (g.tournament || 'Other games') + '||' + (g.date || '');
      if (group !== lastGroup) {
        const [tn] = group.split('||');
        const showT = !lastGroup || lastGroup.split('||')[0] !== tn;
        const tl = tournamentLogo(g);
        html += `${showT ? `<h3 class="group-t tourney">${tl ? `<img src="${h(tl)}" alt="">` : ''}<span>${h(tn)}</span></h3>` : ''}<div class="group-d">${h(fmtDate(g.date, { weekday: 'long', month: 'short', day: 'numeric' }))}</div>`;
        lastGroup = group;
      }
      const r = result(g);
      const sum = statSummary(g.id, p.id);
      html += `<a class="game-card" href="#/game/${g.id}">
        <div class="gc-time">${h(g.time || 'TBD')}${g.gameNo ? `<small>${h(gameLabel(g.gameNo))}</small>` : ''}</div>
        <div class="gc-main">
          <div class="gc-opp">${g.homeAway === 'Away' ? '@' : 'vs'} ${h(g.opponent || 'Opponent TBD')}</div>
          <div class="gc-meta">${g.location ? `${ICONS.pin}${h(g.location)}` : ''}</div>
          ${sum ? `<div class="gc-stats">${h(sum)}</div>` : ''}
        </div>
        ${statusBadge(g, r)}
      </a>`;
    });
  }
  html += `<button class="fab" data-action="new-game" aria-label="Add game">${ICONS.plus}</button>`;
  view.innerHTML = html;
}

// ---------------------------------------------------------------------------
// GAME TRACKER
function renderGame(id) {
  const s = store.get();
  const g = s.games.find(x => x.id === id);
  if (!g) { location.hash = '#/games'; return; }
  const p = store.activePlayer();
  const line = store.statLine(g.id, p.id);
  const stats = store.enabledStats();
  const mates = s.players.filter(pl => pl.teamId === p.teamId).sort(store.byNumber);
  // Chips for your player and anyone with stats in this game; everyone else is in a menu.
  const recent = s.settings.recentPlayers || [];
  const featured = mates.filter(pl => pl.id === p.id || recent.includes(pl.id) || store.gameHasStats(g.id, pl.id));
  const others = mates.filter(pl => !featured.includes(pl));
  const fo = (line.fow || 0) + (line.fol || 0);
  const sc = store.score(g);
  const tk = sync.isShared(p.teamId) ? sync.trackerOf(p.teamId, g.id, p.id) : null;
  const locked = !!(tk && tk.deviceId !== sync.deviceId());
  requestWake();

  view.innerHTML = `
    <div class="topbar">
      <a href="#/games" class="icon-btn" aria-label="Back">${ICONS.back}</a>
      <div class="tb-title">
        <div>${g.homeAway === 'Away' ? '@' : 'vs'} ${h(g.opponent || 'Opponent TBD')}</div>
        <small>${h(fmtDate(g.date))}${g.time ? ' · ' + h(g.time) : ''}${g.location ? ' · ' + h(g.location) : ''}</small>
        ${g.tournament ? `<small class="tb-tourney">${tournamentLogo(g) ? `<img src="${h(tournamentLogo(g))}" alt="">` : ''}${h(g.tournament)}</small>` : ''}
      </div>
      <button class="icon-btn" data-action="edit-game" data-id="${g.id}" aria-label="Edit game">${ICONS.edit}</button>
    </div>

    <div class="scoreboard">
      ${[store.US, store.THEM].map((k, i) => `
        <div class="sb-side">
          <div class="sb-name">${i === 0 ? h(store.teamName(store.activeTeam()) || 'Us') : h(g.opponent || 'Them')}</div>
          <div class="sb-row">
            <button class="sb-btn" data-action="score" data-k="${k}" data-d="-1" aria-label="minus">−</button>
            <div class="sb-num">${(i === 0 ? sc.us : sc.them) ?? '–'}</div>
            <button class="sb-btn" data-action="score" data-k="${k}" data-d="1" aria-label="plus">+</button>
          </div>
        </div>`).join('<div class="sb-dash">:</div>')}
      <div class="periods" role="group" aria-label="Quarter">
        ${store.PERIODS.map(q => `<button class="period ${store.currentPeriod(g) === q ? 'on' : ''}" data-action="period" data-p="${q}">${q}</button>`).join('')}
      </div>
      <div class="sb-status">
        ${{ live: `<span class="w-live"><span class="dot"></span>LIVE${store.currentPeriod(g) ? ' · ' + h(store.currentPeriod(g)) : ''}</span>`, final: '<span class="w-final">Final</span>', past: '<span class="w-final">Ended</span>', upcoming: `<span class="muted">Starts ${h(g.time || 'TBD')}</span>` }[store.gameStatus(g)]}
        <button class="btn small ghost" data-action="toggle-final">${g.status === 'final' ? 'Reopen game' : 'Mark final'}</button>
      </div>
    </div>

    ${mates.length > 1 ? `<div class="chips">${featured.map(pl =>
      `<button class="chip ${pl.id === p.id ? 'on' : ''}" data-action="pick-player" data-id="${pl.id}">${pl.number ? '#' + h(pl.number) + ' ' : ''}${h((pl.name || '').split(' ')[0] || pl.name)}</button>`).join('')}
      ${others.length ? `<select class="chip chip-select" id="other-player" aria-label="Track another player">
        <option value="">Other player…</option>
        ${others.map(pl => `<option value="${pl.id}">${pl.number ? '#' + h(pl.number) + ' ' : ''}${h(pl.name)}</option>`).join('')}
      </select>` : ''}</div>` : ''}

    ${locked ? `<div class="lock-banner">
      <div><b>${h(tk.deviceName || 'Another parent')}</b> is tracking ${h(p.name || 'this player')} in this game. Their taps show up here automatically.</div>
      <button class="btn small" data-action="take-over">Take over</button>
    </div>` : ''}
    <div class="counters ${locked ? 'locked' : ''}">
      ${counterCells(stats, line, locked)}
    </div>

    <div class="summary-row">
      <div><b>${(line.goals || 0) + (line.assists || 0)}</b><span>Points</span></div>
      ${stats.some(x => x.key === 'fow') ? `<div><b>${fo ? Math.round((line.fow || 0) / fo * 100) + '%' : '—'}</b><span>Faceoff % (${line.fow || 0}/${fo})</span></div>` : ''}
      <button class="btn small" data-action="undo" ${undoStack.length ? '' : 'disabled'}>${ICONS.undo} Undo</button>
    </div>

    <label class="field"><span>Notes</span>
      <textarea id="notes" rows="3" placeholder="Anything worth remembering…">${h(g.notes || '')}</textarea>
    </label>
  `;
  $('#notes').addEventListener('input', e => { g.notes = e.target.value; store.save(); });
  const op = $('#other-player');
  if (op) op.addEventListener('change', e => {
    if (!e.target.value) return;
    store.setActivePlayer(e.target.value);
    render();
  });
}

async function requestWake() {
  try { if ('wakeLock' in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* not supported */ }
}
function releaseWake() { try { wakeLock && wakeLock.release(); } catch { } wakeLock = null; }

// ---------------------------------------------------------------------------
// STATS
function renderStats() {
  const s = store.get();
  const p = store.activePlayer();
  const tournaments = [...new Set(store.sortedGames().map(g => g.tournament).filter(Boolean))];
  let games = store.sortedGames();
  if (statsTournament) games = games.filter(g => g.tournament === statsTournament);
  const t = store.totals(p.id, games);
  const stats = store.enabledStats();
  const played = games.filter(g => store.gameHasStats(g.id, p.id));
  const per = v => (t.gp ? (v / t.gp).toFixed(1) : '—');

  view.innerHTML = `
    <div class="row-between">
      <div><h2 class="h tight">${h(store.playerLabel(p))}</h2><div class="muted small">${h(store.teamName(store.activeTeam()))}${p.position ? ' · ' + h(p.position) : ''}</div></div>
      <select id="t-filter" class="select">
        <option value="">All games</option>
        ${tournaments.map(tn => `<option ${tn === statsTournament ? 'selected' : ''}>${h(tn)}</option>`).join('')}
      </select>
    </div>

    <div class="hero-stats">
      <div class="hs"><b>${t.goals}</b><span>Goals</span><small>${per(t.goals)}/gm</small></div>
      <div class="hs"><b>${t.assists}</b><span>Assists</span><small>${per(t.assists)}/gm</small></div>
      <div class="hs"><b>${t.points}</b><span>Points</span><small>${per(t.points)}/gm</small></div>
      <div class="hs"><b>${t.foPct == null ? '—' : Math.round(t.foPct * 100) + '%'}</b><span>Faceoff %</span><small>${t.fow}/${t.fow + t.fol}</small></div>
    </div>

    <div class="card stat-grid">
      <div><b>${t.gp}</b><span>Games</span></div>
      ${stats.filter(x => !['goals', 'assists'].includes(x.key)).map(x => `<div><b>${t[x.key]}</b><span>${h(x.label)}</span></div>`).join('')}
    </div>

    <button class="btn primary block" data-action="export">Export to Excel</button>

    <h3 class="group-t">Game log</h3>
    ${played.length ? `<div class="table-wrap"><table class="log">
      <thead><tr><th>Date</th><th>Opponent</th><th>Res</th>${stats.map(x => `<th>${h(x.short)}</th>`).join('')}<th>Pts</th></tr></thead>
      <tbody>${played.slice().reverse().map(g => {
        const l = store.statLine(g.id, p.id); const r = result(g);
        return `<tr data-href="#/game/${g.id}"><td>${h(fmtDate(g.date, { month: 'numeric', day: 'numeric' }))}</td><td class="opp">${h(g.opponent)}</td><td class="${r ? r.r : ''}">${r ? h(r.text) : ''}</td>${stats.map(x => `<td>${l[x.key] || 0}</td>`).join('')}<td><b>${(l.goals || 0) + (l.assists || 0)}</b></td></tr>`;
      }).join('')}</tbody></table></div>` : '<p class="muted">No stats recorded yet. Open a game and tap the + buttons.</p>'}
  `;
  $('#t-filter').addEventListener('change', e => { statsTournament = e.target.value; render(); });
}

// Stat buttons for the game screen. Faceoff wins and losses share one full-width
// card with big Won / Lost buttons side by side.
function counterCells(stats, line, locked) {
  const dis = locked ? 'disabled' : '';
  const cell = (st, label = st.label, extra = '') => `
        <div class="counter ${extra}" data-key="${st.key}">
          <div class="c-label">${h(label)}</div>
          <div class="c-num">${line[st.key] || 0}</div>
          <div class="c-btns">
            <button class="c-minus" data-action="bump" data-k="${st.key}" data-d="-1" aria-label="Remove ${h(st.label)}" ${dis}>−</button>
            <button class="c-plus" data-action="bump" data-k="${st.key}" data-d="1" aria-label="Add ${h(st.label)}" ${dis}>+</button>
          </div>
        </div>`;
  const fow = stats.find(x => x.key === 'fow'), fol = stats.find(x => x.key === 'fol');
  return stats.map(st => {
    if (!(fow && fol)) return cell(st);
    if (st.key === 'fol') return '';
    if (st.key !== 'fow') return cell(st);
    const w = line.fow || 0, l = line.fol || 0;
    return `
        <div class="fo-card">
          <div class="fo-head"><span class="c-label">Faceoffs</span>
            <span class="fo-rec"><b>${w}–${l}</b>${w + l ? ` · ${Math.round(w / (w + l) * 100)}%` : ''}</span></div>
          <div class="fo-grid">${cell(fow, 'Won', 'fo-side won')}${cell(fol, 'Lost', 'fo-side lost')}</div>
        </div>`;
  }).join('');
}

// ---------------------------------------------------------------------------
// ROSTER + PLAYER CARDS
let rosterSort = 'number';
let cardTournament = '';
const pctText = v => (v == null ? '—' : Math.round(v * 100) + '%');

function renderRoster() {
  const s = store.get();
  const team = store.activeTeam();
  const games = store.sortedGames(team.id);
  const rows = s.players.filter(p => p.teamId === team.id).map(p => ({ p, t: store.totals(p.id, games) }));
  const sorters = {
    number: (a, b) => store.byNumber(a.p, b.p),
    points: (a, b) => b.t.points - a.t.points || b.t.goals - a.t.goals || store.byNumber(a.p, b.p),
    goals: (a, b) => b.t.goals - a.t.goals || b.t.points - a.t.points || store.byNumber(a.p, b.p),
    fo: (a, b) => (b.t.foPct ?? -1) - (a.t.foPct ?? -1) || (b.t.fow + b.t.fol) - (a.t.fow + a.t.fol) || store.byNumber(a.p, b.p),
  };
  rows.sort(sorters[rosterSort] || sorters.number);

  view.innerHTML = `
    <div class="row-between">
      <div><h2 class="h tight">Roster</h2><div class="muted small">${h(store.teamName(team))} · ${rows.length} player${rows.length === 1 ? '' : 's'}</div></div>
      ${badgeHTML(team)}
    </div>
    <div class="seg seg4">
      ${[['number', '#'], ['points', 'Points'], ['goals', 'Goals'], ['fo', 'FO %']].map(([k, l]) =>
        `<button data-action="roster-sort" data-k="${k}" class="${rosterSort === k ? 'on' : ''}">${l}</button>`).join('')}
    </div>
    <div class="roster-list">
      ${rows.map(({ p, t }) => `<a class="roster-row ${p.id === s.activePlayerId ? 'me' : ''}" href="#/player/${p.id}">
        <span class="jersey">${h(p.number || '–')}</span>
        <div class="rr-main"><b>${h(p.name || 'Unnamed player')}</b>
          <small>${[p.position, t.gp ? `${t.gp} GP` : '', p.id === s.activePlayerId ? 'You\'re tracking' : ''].filter(Boolean).map(h).join(' · ')}</small></div>
        <div class="rr-stats">${rosterSort === 'fo'
          ? `<span><b>${pctText(t.foPct)}</b>FO</span><span><b>${t.fow}-${t.fol}</b>W-L</span>`
          : `<span><b>${t.goals}</b>G</span><span><b>${t.assists}</b>A</span><span class="pts"><b>${t.points}</b>PTS</span>`}</div>
        <span class="gc-chev">›</span>
      </a>`).join('') || '<p class="muted">No players yet.</p>'}
    </div>
    <button class="btn block" data-action="add-player">${ICONS.plus} Add player</button>
  `;
}

function renderPlayer(id) {
  const s = store.get();
  const p = s.players.find(x => x.id === id);
  if (!p) { location.hash = '#/roster'; return; }
  const team = store.teamOf(p);
  const theme = resolveTheme(team);
  const all = store.sortedGames(team.id);
  const tournaments = [...new Set(all.map(g => g.tournament).filter(Boolean))];
  if (cardTournament && !tournaments.includes(cardTournament)) cardTournament = '';
  const games = cardTournament ? all.filter(g => g.tournament === cardTournament) : all;
  const t = store.totals(p.id, games);
  const stats = store.enabledStats();
  const played = games.filter(g => store.gameHasStats(g.id, p.id));
  const per = v => (t.gp ? (v / t.gp).toFixed(1) : '—');
  const [first, ...rest] = (p.name || 'Unnamed player').split(' ');
  const extra = stats.filter(x => !['goals', 'assists', 'fow', 'fol'].includes(x.key));

  view.innerHTML = `
    <div class="topbar">
      <a href="#/roster" class="icon-btn" aria-label="Back to roster">${ICONS.back}</a>
      <div class="tb-title"><div>Player card</div></div>
      <button class="icon-btn" data-action="edit-player" data-id="${p.id}" aria-label="Edit player">${ICONS.edit}</button>
    </div>

    <div class="pcard">
      <div class="pc-top">
        <div class="pc-num" aria-hidden="true">${h(p.number || '')}</div>
        ${badgeHTML(team, 'big')}
        <div class="pc-id">
          <div class="pc-name">${h(first)}${rest.length ? `<b>${h(rest.join(' '))}</b>` : ''}</div>
          <div class="pc-meta">${[p.number ? '#' + p.number : '', p.position, store.teamName(team)].filter(Boolean).map(h).join(' · ')}</div>
        </div>
      </div>
      <div class="pc-hero">
        <div><b>${t.goals}</b><span>Goals</span><small>${per(t.goals)}/gm</small></div>
        <div><b>${t.assists}</b><span>Assists</span><small>${per(t.assists)}/gm</small></div>
        <div><b>${t.points}</b><span>Points</span><small>${per(t.points)}/gm</small></div>
        <div><b>${pctText(t.foPct)}</b><span>Faceoffs</span><small>${t.fow}-${t.fol}</small></div>
      </div>
      <div class="pc-sub">
        <div><b>${t.gp}</b><span>Games</span></div>
        ${extra.map(x => `<div><b>${t[x.key]}</b><span>${h(x.label)}</span></div>`).join('')}
      </div>
    </div>

    <div class="pc-actions">
      ${p.id === s.activePlayerId
        ? '<button class="btn block" disabled>✓ You\'re tracking this player</button>'
        : `<button class="btn primary block" data-action="pick-player-card" data-id="${p.id}">Track this player</button>`}
      ${tournaments.length > 1 ? `<select id="card-t" class="select block-select">
        <option value="">All games</option>
        ${tournaments.map(tn => `<option ${tn === cardTournament ? 'selected' : ''}>${h(tn)}</option>`).join('')}
      </select>` : ''}
    </div>

    <h3 class="group-t">Game log${cardTournament ? ' · ' + h(cardTournament) : ''}</h3>
    ${played.length ? `<div class="table-wrap"><table class="log">
      <thead><tr><th>Date</th><th>Opponent</th><th>Res</th>${stats.map(x => `<th>${h(x.short)}</th>`).join('')}<th>Pts</th></tr></thead>
      <tbody>${played.slice().reverse().map(g => {
        const l = store.statLine(g.id, p.id); const r = result(g);
        return `<tr><td>${h(fmtDate(g.date, { month: 'numeric', day: 'numeric' }))}</td><td class="opp">${h(g.opponent)}</td><td class="${r ? r.r : ''}">${r ? h(r.text) : ''}</td>${stats.map(x => `<td>${l[x.key] || 0}</td>`).join('')}<td><b>${(l.goals || 0) + (l.assists || 0)}</b></td></tr>`;
      }).join('')}</tbody></table></div>` : `<p class="muted">No stats for ${h(first)} yet${cardTournament ? ' in this tournament' : ''}. Stats show up here as parents track games.</p>`}
  `;
  const sel = $('#card-t');
  if (sel) sel.addEventListener('change', e => { cardTournament = e.target.value; render(); });
}

// ---------------------------------------------------------------------------
// IMPORT
function renderImport() {
  const s = store.get();
  const st = importState || { url: '' };
  let body = '';

  if (st.loading) {
    body = `<div class="card center"><div class="spinner"></div><p>Loading from Tourney Machine…</p></div>`;
  } else if (st.error) {
    body = `<div class="card error"><b>Couldn't load that page</b><p>${h(st.error)}</p>
      <p class="muted">Check that the link is a Tourney Machine page. Or add games by hand from the Games tab.</p></div>`;
  } else if (st.links) {
    const q = (st.q || '').toLowerCase();
    const yr = store.activeTeam().gradYear;
    const mine = x => x.kind === 'team' ? isMyTeam(x.name) : !!yr && x.name.includes(yr);
    const items = (st.links.teams.length ? st.links.teams : st.links.divisions)
      .filter(x => !q || x.name.toLowerCase().includes(q))
      .sort((a, b) => mine(b) - mine(a));
    body = `<div class="card">
      <b>${h(st.links.tournament || 'Tournament')}</b>
      <p class="muted">${st.links.teams.length ? 'Pick your team:' : 'Pick your division:'}</p>
      <input id="link-q" class="input" placeholder="Search (e.g. ${h(store.teamName(store.activeTeam()))})" value="${h(st.q || '')}">
      <div class="pick-list">${items.slice(0, 200).map(x => `<button class="pick" data-action="pick-link" data-kind="${x.kind}" data-id="${h(x.id)}" data-name="${h(x.name)}" data-url="${h(x.url)}"><span>${h(x.name)}${mine(x) ? `<small class="mine">${x.kind === 'team' ? 'Your team' : 'Your grad year'}</small>` : ''}</span><span>›</span></button>`).join('') || '<p class="muted">No matches.</p>'}</div>
    </div>`;
  } else if (st.parsed) {
    const pr = st.parsed;
    body = `<div class="card">
      <label class="field"><span>Tournament</span><input id="imp-t" class="input" value="${h(pr.tournament)}"></label>
      ${pr.teamName ? `<p class="muted">Tourney Machine team: <b>${h(pr.teamName)}</b>${pr.division ? ' · Division ' + h(pr.division) : ''}</p>` : ''}
      <p class="muted">Games will be added to <b>${h(store.teamName(store.activeTeam()))}</b>.</p>
      ${yearMismatch(pr.teamName) ? `<p class="warn">This page looks like a ${h(yearMismatch(pr.teamName))} team, but you're tracking ${h(store.teamName(store.activeTeam()))}. Switch players first if that's a different team.</p>` : ''}
      ${pr.games.length ? `<p class="muted">${pr.games.length} game${pr.games.length === 1 ? '' : 's'} found. Uncheck any you don't want.</p>
      <div class="preview">${pr.games.map((g, i) => `
        <label class="pv"><input type="checkbox" data-i="${i}" checked>
          <div><b>${h(fmtDate(g.date))} · ${h(g.time)}</b><div>${g.homeAway === 'Away' ? '@' : 'vs'} ${h(g.opponent)}</div>
          <small>${h(g.location || '')}${g.gameNo ? ' · ' + h(gameLabel(g.gameNo)) : ''}${g.ourScore !== '' ? ` · ${g.ourScore}-${g.oppScore}` : ''}</small></div>
        </label>`).join('')}</div>
      <button class="btn primary block" data-action="do-import">Import games</button>`
      : `<p>No games found on that page. If this is a tournament or division page, open your team's page and copy that link instead.</p>`}
    </div>`;
  }

  view.innerHTML = `
    <h2 class="h">Import schedule</h2>
    <div class="card">
      <p class="muted">Paste a link from <b>SportsEngine Tourney Machine</b>. A team page link works best; a tournament or division link lets you pick your team.</p>
      <form id="tm-form" class="input-row" action="#" novalidate>
        <input id="tm-url" name="url" class="input" type="text" inputmode="url" enterkeyhint="go" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Paste Tourney Machine link" value="${h(st.url || '')}">
        <button class="btn primary" type="submit">Load</button>
      </form>
      <details class="help"><summary>How do I find the link?</summary>
        <ol><li>Open the tournament on Tourney Machine (Safari or the SportsEngine Tourney app).</li>
        <li>Tap the Share button and copy the link. A tournament, division or team link all work.</li>
        <li>Paste it here and tap Load, then pick your division and team.</li></ol>
      </details>
    </div>
    ${body}
    ${s.settings.sources.length ? `<h3 class="group-t">Saved schedules</h3>
      ${s.settings.sources.map((src, i) => `<div class="card src">
        <div><b>${h(src.tournament || 'Schedule')}</b><small>${h(store.teamName(store.get().teams.find(t => t.id === src.teamId)) || src.teamName || '')} · updated ${h(new Date(src.lastSync).toLocaleString())}</small></div>
        <button class="icon-btn" data-action="resync" data-i="${i}" aria-label="Refresh">${ICONS.refresh}</button>
      </div>`).join('')}
      <p class="muted small">Refreshing updates times, fields and scores. Your stats are never changed.</p>` : ''}
    <details class="help card"><summary>Advanced: paste page source</summary>
      <p class="muted">If the link won't load, open the team page on a computer, view the page source, and paste it here.</p>
      <textarea id="tm-html" rows="4" class="input" placeholder="<html>…"></textarea>
      <button class="btn" data-action="parse-html">Parse</button>
    </details>
  `;
  $('#tm-form').addEventListener('submit', e => { e.preventDefault(); loadUrl($('#tm-url').value); });
  const q = $('#link-q');
  if (q) q.addEventListener('input', e => {
    importState.q = e.target.value; const pos = e.target.selectionStart;
    renderImport(); const nq = $('#link-q'); nq.focus(); nq.setSelectionRange(pos, pos);
  });
}

// Does a Tourney Machine team name look like the team being tracked?
function isMyTeam(name) { return store.teamMatches(name, store.activeTeam()); }
// Returns the page's grad year if it differs from the tracked team's year.
function yearMismatch(name) {
  const t = store.activeTeam();
  const m = /\b(20\d{2})\b/.exec(name || '');
  return m && t.gradYear && m[1] !== t.gradYear ? m[1] : '';
}

async function loadUrl(raw) {
  const url = tm.normalizeUrl(raw);
  if (!url) { importState = { url: '', error: 'Paste a Tourney Machine link into the box first, then tap Load.' }; return renderImport(); }
  if (!tm.isTourneyMachineUrl(url)) { importState = { url: raw, error: `That doesn't look like a Tourney Machine link: "${String(raw).slice(0, 120)}"` }; return renderImport(); }
  importState = { url, loading: true };
  renderImport();
  try {
    const page = await tm.fetchPage(url);
    handleHtml(page.html, tm.normalizeUrl(page.url));
  } catch (e) {
    importState = { url, error: e.message || String(e) };
  }
  renderImport();
}

// Tournament page → pick a division. Division page → pick your team.
// Team page → preview its games.
function handleHtml(html, url) {
  const hasTeam = /[?&]IDTeam=[^&]/i.test(url);
  const hasDiv = /[?&]IDDivision=[^&]/i.test(url);
  if (hasTeam) { importState = { url, parsed: tm.parseSchedule(html, url) }; return; }
  const links = tm.parseLinks(html, url);
  if (hasDiv && links.teams.length) { importState = { url, html, links: { ...links, divisions: [] } }; return; }
  if (!hasDiv && links.divisions.length) { importState = { url, links: { ...links, teams: [] } }; return; }
  const parsed = tm.parseSchedule(html, url);
  // A page that lists teams but no games: pick a team.
  if (!parsed.games.length && links.teams.length) { importState = { url, html, links: { ...links, divisions: [] } }; return; }
  importState = { url, parsed };
}

// Picking a team from a division page: filter the page we already have.
function pickTeam(x) {
  const st = importState;
  if (st && st.html) {
    const parsed = tm.parseSchedule(st.html, x.url, { teamId: x.id });
    if (parsed.games.length) {
      if (!parsed.teamName) parsed.teamName = x.name;
      importState = { url: x.url, parsed };
      return renderImport();
    }
  }
  loadUrl(x.url);
}

async function resync(i) {
  const src = store.get().settings.sources[i];
  if (!src) return;
  toast('Refreshing…');
  try {
    const { html } = await tm.fetchPage(src.url);
    const parsed = tm.parseSchedule(html, src.url);
    if (src.tournament) parsed.tournament = src.tournament;
    parsed.games.forEach(g => (g.tournament = parsed.tournament));
    const { added, updated } = tm.mergeGames(parsed, src.url, src.teamId || store.activeTeam().id);
    toast(`${added} new, ${updated} updated`);
  } catch (e) { toast('Refresh failed: ' + e.message); }
  render();
}

// ---------------------------------------------------------------------------
// SETTINGS
function renderSettings() {
  const s = store.get();
  const team = store.activeTeam();
  const theme = resolveTheme(team);
  const c = theme.colors;
  // Your player and players on other teams (siblings) first; the rest of this team's roster below.
  const topPlayers = s.players.filter(p => p.id === s.activePlayerId || p.teamId !== team.id).sort(store.byNumber);
  const rosterPlayers = s.players.filter(p => !topPlayers.includes(p)).sort(store.byNumber);
  const playerRow = p => `<div class="li">
        <button class="radio ${p.id === s.activePlayerId ? 'on' : ''}" data-action="pick-player" data-id="${p.id}" aria-label="Track this player"></button>
        <div class="li-main"><b>${h(store.playerLabel(p))}</b><small>${h(store.teamName(store.teamOf(p)))}${p.position ? ' · ' + h(p.position) : ''}</small></div>
        <button class="icon-btn" data-action="edit-player" data-id="${p.id}" aria-label="Edit">${ICONS.edit}</button>
      </div>`;
  view.innerHTML = `
    <h2 class="h">Settings</h2>

    <h3 class="group-t">Players</h3>
    <div class="card list">
      ${topPlayers.map(playerRow).join('')}
      ${rosterPlayers.length ? `<details class="roster">
        <summary>${h(store.teamName(team))} roster · ${rosterPlayers.length} more player${rosterPlayers.length === 1 ? '' : 's'}</summary>
        ${rosterPlayers.map(playerRow).join('')}
      </details>` : ''}
      <button class="btn small" data-action="add-player">${ICONS.plus} Add player</button>
    </div>

    ${sync.configured() ? sharingCard(team) : ''}

    <h3 class="group-t">${h(team.club || 'Team')} colors</h3>
    <div class="card">
      <p class="muted small">Used for every ${h(team.club || 'club')} team. To change a player's club or grad year, edit the player above.</p>
      <div class="themes">
        ${THEMES.map(t => `<button class="theme ${team.themeId === t.id ? 'on' : ''}" data-action="theme" data-id="${t.id}">
          <span class="sw" style="background:${t.colors.primary};color:${t.colors.accent};border-color:${t.colors.accent}">${t.logo ? `<img src="${h(t.logo)}" alt="">` : h(t.mascot)}</span>${h(t.name)}</button>`).join('')}
        <button class="theme ${team.themeId === 'custom' ? 'on' : ''}" data-action="theme" data-id="custom">
          <span class="sw custom">✎</span>Custom</button>
      </div>
      ${team.themeId === 'custom' ? `<div class="color-grid">
        ${[['primary', 'Header'], ['accent', 'Accent'], ['bg', 'Background'], ['surface', 'Cards'], ['text', 'Text']].map(([k, l]) =>
          `<label><input type="color" data-color="${k}" value="${h(c[k])}"><span>${l}</span></label>`).join('')}
      </div>` : ''}
      <div class="logo-row">
        ${badgeHTML(team, 'big')}
        <label class="btn small">Upload logo<input id="logo-file" type="file" accept="image/*" hidden></label>
        ${team.logo ? '<button class="btn small" data-action="clear-logo">Remove</button>' : ''}
      </div>
    </div>

    <h3 class="group-t">Stats to track</h3>
    <div class="card list">
      ${store.STAT_DEFS.map(st => `<label class="li toggle">
        <div class="li-main"><b>${h(st.label)}</b></div>
        <input type="checkbox" data-stat="${st.key}" ${s.settings.enabledStats.includes(st.key) ? 'checked' : ''}>
      </label>`).join('')}
    </div>

    <h3 class="group-t">Data</h3>
    <div class="card stack">
      <button class="btn primary block" data-action="export">Export to Excel (.xlsx)</button>
      <button class="btn block" data-action="backup">Back up all data (.json)</button>
      <label class="btn block">Restore from backup<input id="restore-file" type="file" accept="application/json,.json" hidden></label>
      <p class="muted small">Your data is stored only on this device. Make a backup now and then. Data saved in the Home Screen app is separate from data saved in Safari.</p>
    </div>

    <details class="card help"><summary>Schedule proxy (advanced)</summary>
      <p class="muted small">Tourney Machine pages are loaded through <code>/api/tm</code> on this site (a Netlify function). To use a different proxy, enter its URL. The page URL is added to the end, or put <code>{url}</code> where it should go.</p>
      <input id="proxy-url" class="input" placeholder="(default: /api/tm?url=)" value="${h(s.settings.proxyUrl)}">
    </details>

    ${!isStandalone() ? `<div class="card install">
      <b>Install on your iPhone</b>
      <p class="muted small">In Safari, tap the Share button, then choose <b>Add to Home Screen</b>. The app then opens full screen and works offline.</p>
    </div>` : ''}

    <button class="btn danger block" data-action="reset">Erase all data</button>
    <p class="muted small center">Lax Stats · v1.13</p>
  `;

  const dn = $('#device-name');
  if (dn) dn.addEventListener('change', e => sync.setDeviceName(e.target.value));
  $('#proxy-url').addEventListener('change', e => store.update(st => (st.settings.proxyUrl = e.target.value.trim())));
  view.querySelectorAll('[data-stat]').forEach(cb => cb.addEventListener('change', () => {
    store.update(st => {
      const set = new Set(st.settings.enabledStats);
      cb.checked ? set.add(cb.dataset.stat) : set.delete(cb.dataset.stat);
      st.settings.enabledStats = store.STAT_DEFS.map(d => d.key).filter(k => set.has(k));
    });
  }));
  view.querySelectorAll('[data-color]').forEach(inp => inp.addEventListener('input', () => {
    store.update(st => {
      const t = store.activeTeam();
      t.customTheme ??= { colors: {} };
      t.customTheme.colors[inp.dataset.color] = inp.value;
      const col = t.customTheme.colors;
      // keep text readable on header/buttons
      if (inp.dataset.color === 'accent') col.onAccent = readable(inp.value);
      if (inp.dataset.color === 'primary') col.onPrimary = col.accent || readable(inp.value);
      if (inp.dataset.color === 'surface') { col.surface2 = shade(inp.value, 0.06); col.border = shade(inp.value, 0.14); }
      clubTeams(st, t).forEach(x => (x.customTheme = JSON.parse(JSON.stringify(t.customTheme))));
    });
    refreshChrome();
  }));
  $('#logo-file').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    const data = await resizeImage(f, 256);
    store.update(st => clubTeams(st, store.activeTeam()).forEach(t => (t.logo = data)));
    render();
  });
  $('#restore-file').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!data.players || !data.games) throw new Error('Not a Lax Stats backup');
      if (confirm('Replace everything on this device with this backup?')) { store.replaceAll(data); toast('Backup restored'); render(); }
    } catch (err) { alert('Could not restore: ' + err.message); }
  });
}

function sharingCard(team) {
  const link = sync.linkOf(team.id);
  const name = store.teamName(team);
  if (!link) return `<h3 class="group-t">Share with other parents</h3>
    <div class="card stack">
      <p class="muted small">Share <b>${h(name)}</b> so other parents can track their own players on the same schedule. Everyone's stats end up in one Excel export.</p>
      <button class="btn primary block" data-action="share-team">Share ${h(name)}</button>
      <button class="btn block" data-action="join-team">Join a team with a code</button>
    </div>`;
  const st = sync.getStatus(), n = sync.pendingCount(team.id);
  const when = link.lastSync ? new Date(link.lastSync).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'not yet';
  const state = st.state === 'offline' ? `Offline${n ? ` — ${n} change${n === 1 ? '' : 's'} will send when you're back online` : ''}`
    : st.state === 'error' ? 'Sync problem: ' + st.error
    : n ? `${n} change${n === 1 ? '' : 's'} waiting to send` : 'Up to date';
  return `<h3 class="group-t">Shared team</h3>
    <div class="card stack">
      <div class="code-box"><small>Team code for ${h(name)}</small><b>${h(fmtCode(link.code))}</b></div>
      <button class="btn primary block" data-action="send-code">Send code to a parent</button>
      <div class="watch-box">
        <b>Family watch link</b>
        <p class="muted small">A view-only live scoreboard for grandparents and friends: scores, who scored, and the schedule. It can't change anything.</p>
        ${link.watchCode ? `<button class="btn block" data-action="send-watch">Send watch link</button>`
          : '<p class="muted small">Tap Sync now to get the watch link.</p>'}
      </div>
      <p class="muted small">${h(state)} · Last synced ${h(when)}</p>
      <label class="field"><span>Your name (other parents see it when you're tracking)</span>
        <input id="device-name" class="input" value="${h(sync.deviceName())}" placeholder="e.g. Matt"></label>
      <div class="two"><button class="btn" data-action="sync-now">Sync now</button><button class="btn" data-action="join-team">Join another team</button></div>
      <button class="btn danger block" data-action="leave-team">Stop sharing on this phone</button>
    </div>`;
}

// All teams in the same club share colors and logo.
function clubTeams(s, team) {
  const n = x => (x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return s.teams.filter(t => n(t.club) === n(team.club));
}

function readable(hex) {
  const n = parseInt(hex.slice(1), 16);
  const l = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return l > 150 ? '#111111' : '#ffffff';
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const light = readable(hex) === '#111111';
  const f = v => Math.max(0, Math.min(255, Math.round(light ? v * (1 - amt) : v + (255 - v) * amt)));
  return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(f).map(v => v.toString(16).padStart(2, '0')).join('');
}
function resizeImage(file, max) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      res(cv.toDataURL('image/png'));
      URL.revokeObjectURL(img.src);
    };
    img.onerror = rej;
    img.src = URL.createObjectURL(file);
  });
}

// ---------------------------------------------------------------------------
// dialogs
function openDialog(html, onSubmit, { okLabel = 'Save', hideCancel = false } = {}) {
  const dlg = $('#dialog');
  dlg.innerHTML = `<form method="dialog" class="sheet">${html}
    <div class="sheet-btns ${hideCancel ? 'one' : ''}">${hideCancel ? '' : '<button value="cancel" class="btn" formnovalidate>Cancel</button>'}<button value="ok" class="btn primary">${h(okLabel)}</button></div></form>`;
  const form = dlg.querySelector('form');
  form.addEventListener('submit', e => {
    const v = e.submitter && e.submitter.value;
    if (v === 'ok') {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      if (onSubmit(data, e.submitter) !== false) dlg.close();
    }
  });
  form.addEventListener('click', e => {
    const b = e.target.closest('[data-dlg]');
    if (b) { e.preventDefault(); onSubmit(null, b); dlg.close(); }
  });
  dlg.dataset.locked = hideCancel ? '1' : '';
  dlg.showModal();
  return form;
}

function editGameDialog(game) {
  const g = game || { date: new Date().toISOString().slice(0, 10), time: '', opponent: '', location: '', tournament: '', homeAway: '', gameNo: '' };
  const tournaments = [...new Set(store.get().games.map(x => x.tournament).filter(Boolean))];
  const t24 = (() => { const m = store.timeToMinutes(g.time); return g.time ? `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` : ''; })();
  openDialog(`
    <h3>${game ? 'Edit game' : 'New game'}</h3>
    <label class="field"><span>Opponent</span><input name="opponent" class="input" required value="${h(g.opponent)}"></label>
    <div class="two">
      <label class="field"><span>Date</span><input name="date" type="date" class="input" value="${h(g.date)}"></label>
      <label class="field"><span>Time</span><input name="time" type="time" class="input" value="${h(t24)}"></label>
    </div>
    <label class="field"><span>Tournament / Event</span><input name="tournament" class="input" list="t-list" value="${h(g.tournament)}">
      <datalist id="t-list">${tournaments.map(t => `<option value="${h(t)}">`).join('')}</datalist></label>
    <label class="field"><span>Location / Field</span><input name="location" class="input" value="${h(g.location)}"></label>
    <div class="two">
      <label class="field"><span>Home / Away</span><select name="homeAway" class="input">
        ${['', 'Home', 'Away'].map(o => `<option ${g.homeAway === o ? 'selected' : ''} value="${o}">${o || '—'}</option>`).join('')}</select></label>
      <label class="field"><span>Game #</span><input name="gameNo" class="input" value="${h(g.gameNo)}"></label>
    </div>
    ${game ? `<button class="btn block reset-btn" data-dlg="reset">Reset game (clear stats, score and quarter)</button>
      <button class="btn danger block" data-dlg="delete">Delete game</button>` : ''}
  `, (data, btn) => {
    if (btn && btn.dataset.dlg === 'reset') {
      const shared = sync.isShared(game.teamId);
      if (confirm(`Clear all stats, the score and the quarter for this game${shared ? ' for every parent on the team' : ''}? The game stays on the schedule.`)) {
        store.resetGame(game.id);
        toast('Game reset');
        render();
      }
      return;
    }
    if (btn && btn.dataset.dlg === 'delete') {
      if (confirm('Delete this game and its stats?')) {
        store.update(s => { s.games = s.games.filter(x => x.id !== game.id); delete s.stats[game.id]; });
        location.hash = '#/games';
      }
      return;
    }
    const time12 = data.time ? (() => { const [hh, mm] = data.time.split(':').map(Number); return `${(hh % 12) || 12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`; })() : '';
    const fields = { opponent: data.opponent.trim(), date: data.date, time: time12, tournament: data.tournament.trim(), location: data.location.trim(), homeAway: data.homeAway, gameNo: data.gameNo.trim() };
    if (game) store.update(() => Object.assign(game, fields));
    else {
      const ng = { id: store.uid(), teamId: store.activeTeam().id, notes: '', ourScore: '', oppScore: '', source: 'manual', ...fields };
      store.update(s => s.games.push(ng));
      location.hash = '#/game/' + ng.id;
    }
    render();
  });
}

// Add/edit a player, and choose their team (club + graduation year).
function editPlayerDialog(player, { welcome = false, teamId = '' } = {}) {
  const s = store.get();
  const p = player || { name: '', number: '', position: '', teamId: teamId || store.activeTeam().id };
  const team = store.teamOf(p);
  const clubs = [...new Set([...THEMES.filter(t => t.club).map(t => t.club), ...s.teams.map(t => t.club)].filter(Boolean))];
  const years = store.gradYears();
  if (team.gradYear && !years.includes(team.gradYear)) years.unshift(team.gradYear);
  const theme = resolveTheme(team);

  const form = openDialog(`
    ${welcome ? `<div class="welcome">
        ${fullLogoSrc(team) ? `<img class="full-logo" src="${h(fullLogoSrc(team))}" alt="${h(store.teamName(team))}">` : badgeHTML(team, 'big')}
        <h3>Who are you tracking?</h3>
        <p class="muted small">Pick the player and their team. You can change this or add more players later.</p>
        ${sync.configured() ? '<button class="btn small join-link" data-dlg="join">Another parent sent you a team code? Join</button>' : ''}
      </div>` : `<h3>${player ? 'Edit player' : 'Add player'}</h3>`}
    <label class="field"><span>Player name</span><input name="name" class="input" required autocomplete="off" placeholder="e.g. Jack Smith" value="${h(p.name)}"></label>
    <div class="two">
      <label class="field"><span>Jersey #</span><input name="number" class="input" inputmode="numeric" value="${h(p.number)}"></label>
      <label class="field"><span>Position</span><select name="position" class="input">
        ${['', 'Attack', 'Midfield', 'FOGO', 'LSM', 'Defense', 'Goalie'].map(o => `<option ${p.position === o ? 'selected' : ''} value="${o}">${o || '—'}</option>`).join('')}
      </select></label>
    </div>
    <div class="two">
      <label class="field"><span>Club</span><select name="club" class="input">
        ${clubs.map(c => `<option ${c === team.club ? 'selected' : ''}>${h(c)}</option>`).join('')}
        <option value="__other">Other…</option>
      </select></label>
      <label class="field"><span>Grad year</span><select name="gradYear" class="input" required>
        <option value="">Choose…</option>
        ${years.map(y => `<option ${y === team.gradYear ? 'selected' : ''}>${y}</option>`).join('')}
      </select></label>
    </div>
    <label class="field" id="club-other" hidden><span>Club name</span><input name="clubOther" class="input" placeholder="e.g. Wasatch Elite"></label>
    <div class="team-preview">Team: <b id="team-preview"></b></div>
    ${player && s.players.length > 1 ? '<button class="btn danger block" data-dlg="delete">Remove player</button>' : ''}
  `, (data, btn) => {
    if (btn && btn.dataset.dlg === 'join') { setTimeout(() => openJoinDialog(''), 0); return; }
    if (btn && btn.dataset.dlg === 'delete') {
      if (confirm(`Remove ${player.name} and all of their stats?`)) {
        store.update(st => {
          st.players = st.players.filter(x => x.id !== player.id);
          Object.values(st.stats).forEach(g => delete g[player.id]);
          if (st.activePlayerId === player.id) st.activePlayerId = st.players[0].id;
          store.pruneTeams(st);
        });
        render();
      }
      return;
    }
    const club = data.club === '__other' ? data.clubOther.trim() : data.club;
    store.update(st => {
      const oldTeamId = p.teamId;
      const t = store.findOrCreateTeam(st, club, data.gradYear);
      const fields = { name: data.name.trim(), number: data.number.trim(), position: data.position, teamId: t.id };
      if (player) {
        Object.assign(player, fields);
        // Fixing a player's club/year: if nobody else is on the old team, its games move too.
        if (oldTeamId !== t.id && !st.players.some(x => x.teamId === oldTeamId)) {
          st.games.forEach(g => { if (g.teamId === oldTeamId) g.teamId = t.id; });
          st.settings.sources.forEach(x => { if (x.teamId === oldTeamId) x.teamId = t.id; });
        }
      } else {
        const np = { id: store.uid(), ...fields };
        st.players.push(np);
        st.activePlayerId = np.id;
      }
      st.settings.setupDone = true;
      store.pruneTeams(st);
    });
    render();
  }, { okLabel: welcome ? "Let's go" : 'Save', hideCancel: welcome });

  const preview = () => {
    const other = form.club.value === '__other';
    form.querySelector('#club-other').hidden = !other;
    form.clubOther.required = other;
    const club = other ? form.clubOther.value.trim() : form.club.value;
    $('#team-preview').textContent = [club || 'Club', form.gradYear.value || '(grad year)'].join(' ');
  };
  ['change', 'input'].forEach(ev => form.addEventListener(ev, preview));
  preview();
}

// Join a team another parent shared.
let joining = false;
function openJoinDialog(code = '') {
  joining = false;
  openDialog(`
    <h3>Join a shared team</h3>
    <p class="muted small">Enter the team code another parent sent you.</p>
    <label class="field"><span>Team code</span>
      <input name="code" class="input code-input" required autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" placeholder="MD32-XXXXXX" value="${h(fmtCode(code.toUpperCase()))}"></label>
    <label class="field"><span>Your name</span>
      <input name="me" class="input" required autocomplete="given-name" placeholder="e.g. Kelly" value="${h(sync.deviceName())}"></label>
    <p class="muted small">Other parents see your name when you're tracking a player.</p>
  `, data => {
    joining = true;
    sync.setDeviceName(data.me);
    doJoin(data.code);
  }, { okLabel: 'Join team' });
  $('#dialog').addEventListener('close', () => {
    if (!joining && !store.get().settings.setupDone) editPlayerDialog(store.activePlayer(), { welcome: true });
  }, { once: true });
}

async function doJoin(code) {
  toast('Joining…');
  try {
    const teamId = await sync.joinTeam(code);
    const team = store.get().teams.find(t => t.id === teamId);
    toast('Joined ' + store.teamName(team));
    pickPlayerDialog(teamId);
  } catch (e) {
    alert(e.message);
    openJoinDialog(code);
  }
}

// After joining: which player is this phone tracking?
function pickPlayerDialog(teamId) {
  const s = store.get();
  const players = s.players.filter(p => p.teamId === teamId && p.name).sort(store.byNumber);
  const team = s.teams.find(t => t.id === teamId);
  if (!players.length) { editPlayerDialog(null, { welcome: false, teamId }); return; }
  openDialog(`
    <h3>Which player are you tracking?</h3>
    <p class="muted small">Players already on ${h(store.teamName(team))}:</p>
    <div class="pick-list">${players.map((p, i) => `
      <label class="pv"><input type="radio" name="pid" value="${p.id}" ${players.length === 1 && i === 0 ? 'checked' : ''} required>
        <div><b>${h(store.playerLabel(p))}</b>${p.position ? `<small> · ${h(p.position)}</small>` : ''}</div></label>`).join('')}
      <label class="pv"><input type="radio" name="pid" value="__new"><div><b>Someone else</b><small> · add a player</small></div></label>
    </div>
  `, data => {
    if (data.pid === '__new') { setTimeout(() => editPlayerDialog(null, { teamId }), 0); return; }
    store.update(st => { st.activePlayerId = data.pid; st.settings.setupDone = true; });
    location.hash = '#/games';
    render();
  }, { okLabel: 'Done', hideCancel: true });
}

function askNameThen(fn) {
  if (sync.deviceName()) return fn();
  openDialog(`
    <h3>Your name</h3>
    <p class="muted small">Other parents see it when you're tracking a player.</p>
    <label class="field"><span>Your name</span><input name="me" class="input" required autocomplete="given-name" placeholder="e.g. Matt"></label>
  `, data => { sync.setDeviceName(data.me); setTimeout(fn, 0); }, { okLabel: 'Continue' });
}

// Sheet for switching which player is being tracked.
function openSwitcher() {
  const s = store.get();
  const dlg = $('#dialog');
  dlg.innerHTML = `<div class="sheet">
    <h3>Who are you tracking?</h3>
    <div class="pick-list">${[...s.players].sort((a, b) => (b.id === s.activePlayerId) - (a.id === s.activePlayerId) || store.byNumber(a, b)).map(p => `
      <button class="pick ${p.id === s.activePlayerId ? 'on' : ''}" data-action="switch-to" data-id="${p.id}">
        <span><b>${h(store.playerLabel(p))}</b><small>${h(store.teamName(store.teamOf(p)))}${p.position ? ' · ' + h(p.position) : ''}</small></span>
        <span>${p.id === s.activePlayerId ? '✓' : '›'}</span>
      </button>`).join('')}</div>
    <div class="sheet-btns">
      <button class="btn" data-action="switch-edit">${ICONS.edit} Edit</button>
      <button class="btn primary" data-action="switch-add">${ICONS.plus} Add player</button>
    </div>
  </div>`;
  dlg.dataset.locked = '';
  dlg.showModal();
}

// ---------------------------------------------------------------------------
// global click handling
document.addEventListener('click', async e => {
  const row = e.target.closest('tr[data-href]');
  if (row) { location.hash = row.dataset.href; return; }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  const s = store.get();
  const gameId = (location.hash.match(/#\/game\/(.+)/) || [])[1];

  switch (a) {
    case 'filter': gamesFilter = el.dataset.f; render(); break;
    case 'new-game': editGameDialog(null); break;
    case 'edit-game': editGameDialog(s.games.find(g => g.id === el.dataset.id)); break;
    case 'bump': {
      const d = +el.dataset.d, k = el.dataset.k, pid = store.activePlayer().id;
      const before = store.statLine(gameId, pid)[k] || 0;
      if (d < 0 && before === 0) return;
      const tid = store.activePlayer().teamId;
      if (sync.isShared(tid)) {
        const tk = sync.trackerOf(tid, gameId, pid);
        if (tk && tk.deviceId !== sync.deviceId()) return;          // someone else is tracking
        if (!tk) sync.claim(tid, gameId, pid);
      }
      const applied = store.bump(gameId, pid, k, d);
      // A player's goal is also a team goal.
      const scoreDelta = k === 'goals' && applied ? store.bumpScore(gameId, store.US, applied) : 0;
      undoStack.push({ type: 'stat', gameId, pid, k, d: applied, scoreDelta });
      if (navigator.vibrate) navigator.vibrate(15);
      flash(el.closest('.fo-card') || el.closest('.counter'));
      render();
      if (scoreDelta) {
        const sc = store.score(s.games.find(x => x.id === gameId));
        toast(`${scoreDelta > 0 ? 'Goal!' : 'Goal removed.'} Score ${sc.us}–${sc.them}`);
      }
      break;
    }
    case 'score': {
      const k = el.dataset.k, d = +el.dataset.d;
      const applied = store.bumpScore(gameId, k, d);
      if (!applied) return;
      undoStack.push({ type: 'score', gameId, k, d: applied });
      render();
      break;
    }
    case 'undo': {
      const u = undoStack.pop(); if (!u) return;
      if (u.type === 'stat') {
        store.bump(u.gameId, u.pid, u.k, -u.d);
        if (u.scoreDelta) store.bumpScore(u.gameId, store.US, -u.scoreDelta);
      } else store.bumpScore(u.gameId, u.k, -u.d);
      toast('Undone');
      render();
      break;
    }
    case 'pick-player': store.setActivePlayer(el.dataset.id); render(); break;
    case 'pick-player-card': {
      store.setActivePlayer(el.dataset.id);
      toast('Now tracking ' + store.playerLabel(store.activePlayer()));
      render();
      break;
    }
    case 'roster-sort': rosterSort = el.dataset.k; render(); break;
    case 'switch-player': openSwitcher(); break;
    case 'take-over': {
      const pl = store.activePlayer();
      askNameThen(() => { sync.claim(pl.teamId, gameId, pl.id); toast('You are tracking ' + (pl.name || 'this player')); render(); });
      break;
    }
    case 'share-team': {
      const team = store.activeTeam();
      askNameThen(async () => {
        toast('Sharing…');
        try { const code = await sync.shareTeam(team.id); toast('Shared! Code ' + fmtCode(code)); }
        catch (err) { alert('Could not share: ' + err.message); }
        render();
      });
      break;
    }
    case 'join-team': openJoinDialog(''); break;
    case 'send-code': {
      const team = store.activeTeam(), link = sync.linkOf(team.id);
      if (!link) break;
      const name = store.teamName(team);
      const url = `${APP_URL}#/join/${link.code}`;
      const text = `Track ${name} stats with me in Lax Stats. Open this link on your phone: ${url}\n(or enter team code ${fmtCode(link.code)} under Settings → Join a team)`;
      if (navigator.share) { try { await navigator.share({ title: `${name} team code`, text }); } catch { /* cancelled */ } }
      else { try { await navigator.clipboard.writeText(text); toast('Copied — paste it into a text'); } catch { prompt('Copy this message:', text); } }
      break;
    }
    case 'period': {
      const g = s.games.find(x => x.id === gameId);
      if (!g || store.currentPeriod(g) === el.dataset.p) break;
      store.setPeriod(gameId, el.dataset.p);
      toast(el.dataset.p === 'OT' ? 'Overtime' : 'Quarter ' + el.dataset.p.slice(1));
      render();
      break;
    }
    case 'toggle-final': {
      const g = s.games.find(x => x.id === gameId);
      if (!g) break;
      store.update(() => { g.status = g.status === 'final' ? '' : 'final'; });
      toast(g.status === 'final' ? 'Marked final' : 'Game reopened');
      render();
      break;
    }
    case 'send-watch': {
      const team = store.activeTeam(), link = sync.linkOf(team.id);
      if (!link || !link.watchCode) break;
      const name = store.teamName(team);
      const url = `${APP_URL}#/watch/${link.watchCode}`;
      const text = `Follow ${name} live: scores and who scored, updated during games. ${url}`;
      if (navigator.share) { try { await navigator.share({ title: `${name} live scores`, text }); } catch { /* cancelled */ } }
      else { try { await navigator.clipboard.writeText(text); toast('Copied — paste it into a text'); } catch { prompt('Copy this message:', text); } }
      break;
    }
    case 'leave-watch': watch.forget(); break;
    case 'sync-now': toast('Syncing…'); sync.syncNow().then(() => { toast(sync.getStatus().state === 'ok' ? 'Up to date' : sync.getStatus().error || 'Will sync when online'); render(); }); break;
    case 'leave-team': {
      const team = store.activeTeam();
      if (confirm(`Stop sharing ${store.teamName(team)} on this phone? Your copy stays here, but it won't get other parents' updates.`)) { sync.leaveTeam(team.id); render(); }
      break;
    }
    case 'switch-to':
      $('#dialog').close();
      store.setActivePlayer(el.dataset.id);
      toast('Tracking ' + store.playerLabel(store.activePlayer()));
      if (location.hash.startsWith('#/game/')) location.hash = '#/games';
      render();
      break;
    case 'switch-edit': $('#dialog').close(); editPlayerDialog(store.activePlayer()); break;
    case 'switch-add': $('#dialog').close(); editPlayerDialog(null); break;
    case 'add-player': editPlayerDialog(null); break;
    case 'edit-player': editPlayerDialog(s.players.find(p => p.id === el.dataset.id)); break;
    case 'theme': {
      const id = el.dataset.id;
      store.update(st => {
        const t = store.activeTeam();
        const custom = id === 'custom' && !t.customTheme ? { colors: { ...resolveTheme(t).colors } } : t.customTheme;
        clubTeams(st, t).forEach(x => { x.themeId = id; x.customTheme = custom ? JSON.parse(JSON.stringify(custom)) : null; });
      });
      render();
      break;
    }
    case 'clear-logo': store.update(st => clubTeams(st, store.activeTeam()).forEach(t => (t.logo = null))); render(); break;
    case 'export':
      try { await exportExcel({ tournament: location.hash.includes('stats') ? statsTournament : '' }); }
      catch (err) { alert('Export failed: ' + err.message); }
      break;
    case 'backup': {
      const blob = new Blob([JSON.stringify(store.get(), null, 2)], { type: 'application/json' });
      await shareOrDownload(blob, `lax-stats-backup-${new Date().toISOString().slice(0, 10)}.json`);
      break;
    }
    case 'reset':
      if (confirm('Erase all players, games and stats on this device? This cannot be undone.') && confirm('Are you sure?')) {
        store.resetAll(); location.hash = '#/games'; render();
        editPlayerDialog(store.activePlayer(), { welcome: true });
      }
      break;
    case 'pick-link':
      if (el.dataset.kind === 'team') pickTeam({ id: el.dataset.id, name: el.dataset.name, url: el.dataset.url });
      else loadUrl(el.dataset.url);
      break;
    case 'parse-html': {
      const html = $('#tm-html').value;
      const url = $('#tm-url').value || 'https://tourneymachine.com/';
      if (!html.trim()) return;
      handleHtml(html, url); renderImport(); break;
    }
    case 'do-import': {
      const pr = importState.parsed;
      const tname = $('#imp-t').value.trim() || pr.tournament;
      const keep = [...view.querySelectorAll('.preview input[type=checkbox]')].filter(c => c.checked).map(c => pr.games[+c.dataset.i]);
      keep.forEach(g => (g.tournament = tname));
      const { added, updated } = tm.mergeGames({ ...pr, tournament: tname, games: keep }, importState.url, store.activeTeam().id);
      importState = null;
      toast(`Imported ${added} game${added === 1 ? '' : 's'}${updated ? `, updated ${updated}` : ''}`);
      gamesFilter = 'upcoming';
      location.hash = '#/games';
      break;
    }
    case 'resync': resync(+el.dataset.i); break;
  }
});


function flash(el) { if (!el) return; el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }

// ---------------------------------------------------------------------------
// boot
document.querySelector('.tabbar').innerHTML = [
  ['games', 'Games'], ['stats', 'Stats'], ['roster', 'Roster'], ['import', 'Import'], ['settings', 'Settings'],
].map(([k, l]) => `<a href="#/${k}" data-tab="${k}">${ICONS[k]}<span>${l}</span></a>`).join('');

render();

$('#dialog').addEventListener('click', e => { if (e.target.id === 'dialog' && !e.target.dataset.locked) e.target.close(); });
$('#dialog').addEventListener('cancel', e => { if (e.target.dataset.locked) e.preventDefault(); });
if (!store.get().settings.setupDone && !location.hash.startsWith('#/watch/') && watch.rememberedCode() && !location.hash.startsWith('#/join/')) {
  location.hash = '#/watch/' + watch.rememberedCode();
} else if (!store.get().settings.setupDone && !location.hash.startsWith('#/join/') && !location.hash.startsWith('#/watch/')) {
  editPlayerDialog(store.activePlayer(), { welcome: true });
}

// When other parents' changes arrive, redraw (but not while typing or in a dialog).
let deferredRender = false;
sync.onChange(changed => {
  const busyTyping = document.activeElement && view.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (!changed) return refreshChrome();
  if (busyTyping || $('#dialog').open) { deferredRender = true; refreshChrome(); return; }
  render();
});
document.addEventListener('focusout', () => setTimeout(() => {
  if (deferredRender && !$('#dialog').open && !(document.activeElement && view.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName))) { deferredRender = false; render(); }
}, 50));
$('#dialog').addEventListener('close', () => { if (deferredRender) { deferredRender = false; setTimeout(render, 0); } });
sync.start();

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
// Show unexpected errors on screen instead of failing silently.
let reportingError = false;
function showAppError(msg) {
  if (reportingError) return;
  reportingError = true;
  try {
    if (location.hash.startsWith('#/import')) {
      importState = { url: ($('#tm-url') || {}).value || '', error: 'App error: ' + msg };
      renderImport();
    } else toast('App error: ' + msg);
  } catch { alert('App error: ' + msg); }
  reportingError = false;
}
window.addEventListener('error', e => showAppError(e.message || String(e.error)));
window.addEventListener('unhandledrejection', e => showAppError((e.reason && e.reason.message) || String(e.reason)));

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // When a new version installs, reload once so it's used immediately.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloaded) { reloaded = true; location.reload(); }
  });
  navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(err => console.warn('SW failed', err));
}
