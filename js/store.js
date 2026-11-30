// Local data store. Everything lives on the device (localStorage).
// Shape:
// {
//   version: 1,
//   teams:    [{ id, club, gradYear, themeId, customTheme, logo }],   // shown as "Mad Dogs 2032"
//   players:  [{ id, name, number, position, teamId }],
//   activePlayerId,
//   games:    [{ id, teamId, date:'YYYY-MM-DD', time:'h:mm AM', opponent, location, tournament,
//                division, gameNo, homeAway, ourScore, oppScore, notes, source, sourceKey }],
//   stats:    { [gameId]: { [playerId]: { goals: 0, assists: 0, ... } } },
//   settings: { setupDone, enabledStats:[], proxyUrl, sources:[{url, teamId, ...}] }
// }

import { THEMES } from './themes.js';

const KEY = 'laxstats.v1';

export const STAT_DEFS = [
  { key: 'goals',   label: 'Goals',            short: 'G',   default: true },
  { key: 'assists', label: 'Assists',          short: 'A',   default: true },
  { key: 'fow',     label: 'Faceoff Wins',     short: 'FOW', default: true },
  { key: 'fol',     label: 'Faceoff Losses',   short: 'FOL', default: true },
  { key: 'gb',      label: 'Ground Balls',     short: 'GB',  default: true },
  { key: 'shots',   label: 'Shots',            short: 'SH',  default: false },
  { key: 'sog',     label: 'Shots on Goal',    short: 'SOG', default: false },
  { key: 'ct',      label: 'Caused Turnovers', short: 'CT',  default: false },
  { key: 'to',      label: 'Turnovers',        short: 'TO',  default: false },
  { key: 'saves',   label: 'Saves',            short: 'SV',  default: false },
  { key: 'pen',     label: 'Penalties',        short: 'PEN', default: false },
];

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const DEFAULT_CLUB = 'Mad Dogs';

export const newTeam = (club = DEFAULT_CLUB, gradYear = '', themeId = 'maddogs-utah') =>
  ({ id: uid(), club, gradYear: String(gradYear || ''), themeId, customTheme: null, logo: null });

export const teamName = t => (t ? [t.club, t.gradYear].filter(Boolean).join(' ') : '');

// Graduation years to offer: this year through 14 years out.
export function gradYears() {
  const y = new Date().getFullYear();
  return Array.from({ length: 15 }, (_, i) => String(y + i));
}

// Split "Mad Dogs Utah 2032" into club + year.
export function splitTeamName(name) {
  const m = /(.*?)[\s-]*\b(20\d{2})\b\s*(.*)$/.exec(name || '');
  if (!m) return { club: (name || '').trim(), gradYear: '' };
  return { club: (m[1] + ' ' + m[3]).trim(), gradYear: m[2] };
}

// Does a schedule's team name ("Mad Dog Utah 2032") look like our team
// (club "Mad Dogs", year 2032)? Ignores plurals, case and extra words.
const tokens = s => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(w => w.replace(/s$/, ''));
export function teamMatches(name, team) {
  if (!team) return false;
  const n = tokens(name), c = tokens(team.club);
  return c.length > 0 && c.every(w => n.includes(w)) && (!team.gradYear || n.includes(team.gradYear));
}

const normClub = c => (c || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Find the team for club + grad year, creating it if needed. New teams copy
// colors and logo from another team in the same club, or the club's preset.
export function findOrCreateTeam(s, club, gradYear) {
  club = (club || '').trim() || DEFAULT_CLUB;
  gradYear = String(gradYear || '');
  let t = s.teams.find(x => normClub(x.club) === normClub(club) && x.gradYear === gradYear);
  if (t) return t;
  const sibling = s.teams.find(x => normClub(x.club) === normClub(club));
  const preset = THEMES.find(x => x.club && normClub(x.club) === normClub(club));
  t = newTeam(club, gradYear, sibling ? sibling.themeId : preset ? preset.id : 'classic-light');
  if (sibling) { t.customTheme = sibling.customTheme; t.logo = sibling.logo; }
  s.teams.push(t);
  return t;
}

function fresh() {
  const pid = uid();
  const team = newTeam();
  return {
    version: 2,
    teams: [team],
    players: [{ id: pid, name: '', number: '', position: '', teamId: team.id }],
    activePlayerId: pid,
    games: [],
    stats: {},
    settings: {
      setupDone: false,
      enabledStats: STAT_DEFS.filter(s => s.default).map(s => s.key),
      proxyUrl: '',
      sources: [],
    },
  };
}

// Version 1 kept one team in settings; move it into teams[] and tag everything.
function migrate(input) {
  const base = fresh();
  const hadTeams = Array.isArray(input.teams) && input.teams.length > 0;
  const s = { ...base, ...input, settings: { ...base.settings, ...(input.settings || {}) } };
  if (!hadTeams) {
    const st = s.settings;
    const team = { id: uid(), ...splitTeamName(st.teamName || DEFAULT_CLUB), themeId: st.themeId || 'maddogs-utah',
      customTheme: st.customTheme || null, logo: st.logo || null };
    s.teams = [team];
    s.players.forEach(p => (p.teamId ??= team.id));
    s.games.forEach(g => (g.teamId ??= team.id));
    s.settings.sources.forEach(x => (x.teamId ??= team.id));
    // Ask again if the player was never named or the team has no grad year yet.
    s.settings.setupDone = !!team.gradYear && s.players.some(p => p.name && p.name !== 'My Player');
    delete st.teamName; delete st.themeId; delete st.customTheme; delete st.logo;
  }
  s.teams.forEach(t => { if (t.club == null) Object.assign(t, splitTeamName(t.name)); delete t.name; });
  const ids = new Set(s.teams.map(t => t.id));
  s.players.forEach(p => { if (!ids.has(p.teamId)) p.teamId = s.teams[0].id; });
  s.games.forEach(g => { if (!ids.has(g.teamId)) g.teamId = s.teams[0].id; });
  s.games.forEach(g => {
    const st = s.stats[g.id];
    if (g.scoreEdited && !(st && (st._us || st._them)) && (g.ourScore !== '' || g.oppScore !== '')) {
      s.stats[g.id] = { ...(st || {}), _us: { score: +g.ourScore || 0 }, _them: { score: +g.oppScore || 0 } };
    }
  });
  s.version = 2;
  return s;
}

let state = load();
const listeners = new Set();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return migrate(JSON.parse(raw));
  } catch (e) { console.warn('load failed', e); }
  return fresh();
}

export function get() { return state; }

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (e) { alert('Could not save data on this device: ' + e.message); }
  listeners.forEach(fn => fn(state));
}

export function update(fn) { fn(state); save(); }
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function replaceAll(newState) { state = migrate(newState); save(); }
export function resetAll() { state = fresh(); save(); }

// ---- helpers -------------------------------------------------------------

export const enabledStats = () =>
  STAT_DEFS.filter(s => state.settings.enabledStats.includes(s.key));

export const activePlayer = () =>
  state.players.find(p => p.id === state.activePlayerId) || state.players[0];

// Switch the tracked player, remembering the last few players used on this phone
// (they stay as quick buttons on the game screen).
export function setActivePlayer(id) {
  update(s => {
    const recent = (s.settings.recentPlayers || []).filter(x => x !== id && x !== s.activePlayerId);
    s.settings.recentPlayers = [id, s.activePlayerId, ...recent].filter(Boolean).slice(0, 4);
    s.activePlayerId = id;
  });
}

export const teamOf = player =>
  state.teams.find(t => t.id === (player && player.teamId)) || state.teams[0];

export const activeTeam = () => teamOf(activePlayer());

// Sort by jersey number (players without a number go last), then name.
const jersey = p => { const n = parseInt(p.number, 10); return isNaN(n) ? 999 : n; };
export const byNumber = (a, b) => jersey(a) - jersey(b) || (a.name || '').localeCompare(b.name || '');

export const playerLabel = p =>
  (p.name || 'Unnamed player') + (p.number ? ` #${p.number}` : '');

// Drop teams nobody plays on and that have no games.
export function pruneTeams(s = state) {
  s.teams = s.teams.filter(t =>
    s.players.some(p => p.teamId === t.id) || s.games.some(g => g.teamId === t.id));
}

export function statLine(gameId, playerId) {
  return (state.stats[gameId] && state.stats[gameId][playerId]) || {};
}

// Returns the change actually applied (0 when already at zero).
export function bump(gameId, playerId, key, delta) {
  let applied = 0;
  update(s => {
    s.stats[gameId] ??= {};
    s.stats[gameId][playerId] ??= {};
    const line = s.stats[gameId][playerId];
    const before = line[key] || 0;
    line[key] = Math.max(0, before + delta);
    applied = line[key] - before;
  });
  return applied;
}

// ---- live score ----------------------------------------------------------
// The live score is stored like stats, under two hidden "players", so taps from
// several parents' phones add up instead of overwriting each other.
export const US = '_us', THEM = '_them';
const scoreOf = (st, side) => (st[side] && 'score' in st[side] ? st[side].score : null);

// { us, them, live }: live tracked score if anyone has tracked it, otherwise
// the score imported from Tourney Machine (numbers, or null when unknown).
export function score(g) {
  const st = state.stats[g.id] || {};
  const us = scoreOf(st, US), them = scoreOf(st, THEM);
  // A 0–0 that isn't live (e.g. after Reset game) means "not tracked yet".
  if ((us !== null || them !== null) && ((us || 0) + (them || 0) > 0 || gameStatus(g) === 'live')) {
    return { us: us || 0, them: them || 0, live: true };
  }
  const n = v => (v === '' || v == null ? null : +v);
  return { us: n(g.ourScore), them: n(g.oppScore), live: false };
}

// Change the live score. The first change starts from the imported score, if any.
export function bumpScore(gameId, side, delta) {
  const g = state.games.find(x => x.id === gameId);
  if (!g) return 0;
  const cur = score(g);
  let applied = 0;
  update(s => {
    s.stats[gameId] ??= {};
    const st = s.stats[gameId];
    if (!cur.live) {
      st[US] = { score: cur.us || 0 };
      st[THEM] = { score: cur.them || 0 };
    }
    st[side] ??= { score: 0 };
    const before = st[side].score || 0;
    st[side].score = Math.max(0, before + delta);
    applied = st[side].score - before;
  });
  return applied;
}

export function gameHasStats(gameId, playerId) {
  const l = statLine(gameId, playerId);
  return Object.values(l).some(v => v > 0);
}

// Games for one team (default: the active player's team).
export function sortedGames(teamId = activeTeam().id) {
  return state.games.filter(g => !teamId || g.teamId === teamId).sort((a, b) =>
    (a.date || '').localeCompare(b.date || '') ||
    timeToMinutes(a.time) - timeToMinutes(b.time));
}

export function timeToMinutes(t) {
  if (!t) return 0;
  const m = /(\d{1,2}):(\d{2})\s*([AP]M)?/i.exec(t);
  if (!m) return 0;
  let h = +m[1] % 12;
  if (m[3] && m[3].toUpperCase() === 'PM') h += 12;
  if (!m[3] && +m[1] === 12) h = 12;
  return h * 60 + +m[2];
}

// ---- game status: upcoming / live / past / final --------------------------
// "Live" runs from 10 minutes before the scheduled start to 100 minutes after,
// unless someone marks the game Final sooner.
export const LIVE_BEFORE_MIN = 10, LIVE_AFTER_MIN = 100;

export function gameStart(g) {
  if (!g || !g.date) return null;
  const [y, m, d] = g.date.split('-').map(Number);
  const mins = timeToMinutes(g.time);
  return new Date(y, m - 1, d, Math.floor(mins / 60), mins % 60);
}

export const QUARTER_LIVE_HOURS = 3;

export function gameStatus(g, now = Date.now()) {
  if (g.status === 'final') return 'final';
  const start = gameStart(g);
  // Someone tapped a quarter in the last 3 hours: the game is on, whatever the
  // schedule says (late start, moved game, long game, or a test run).
  if (g.period) {
    const log = g.periodLog || [];
    const lastTap = log.length ? Date.parse(log[log.length - 1].at) : NaN;
    if (!isNaN(lastTap) && now - lastTap < QUARTER_LIVE_HOURS * 3600000) return 'live';
    if (!start) return 'live';
    // Around game time, but only for a quarter tapped on game day (not one left over from testing).
    const tappedNearStart = isNaN(lastTap) || lastTap > start.getTime() - 3 * 3600000;
    if (tappedNearStart && now > start.getTime() - 3 * 3600000 && now < start.getTime() + 6 * 3600000) return 'live';
  }
  if (!start) return 'upcoming';
  if (!g.time) {                                  // date only: live all that day
    const day = new Date(now); day.setHours(0, 0, 0, 0);
    const t = start.getTime();
    return t > day.getTime() ? 'upcoming' : t < day.getTime() ? 'past' : 'live';
  }
  const t = start.getTime();
  if (now < t - LIVE_BEFORE_MIN * 60000) return 'upcoming';
  if (now <= t + LIVE_AFTER_MIN * 60000) return 'live';
  return 'past';
}

// ---- quarters --------------------------------------------------------------
export const PERIODS = ['Q1', 'Q2', 'Q3', 'Q4', 'OT'];

// Set the current quarter and log when it started (used to tag goals by quarter).
export function setPeriod(gameId, period) {
  update(s => {
    const g = s.games.find(x => x.id === gameId);
    if (!g || currentPeriod(g) === period) return;
    g.period = period;
    g.periodLog = [...(g.periodLog || []), { period, at: new Date().toISOString() }];
    if (g.status === 'final') g.status = '';
  });
}

// The quarter to show right now: the last one tapped, unless it's stale
// (tapped more than 3 hours ago and not on game day, e.g. left over from a test).
export function currentPeriod(g, now = Date.now()) {
  if (!g.period) return '';
  const log = g.periodLog || [];
  const lastTap = log.length ? Date.parse(log[log.length - 1].at) : NaN;
  if (isNaN(lastTap)) return g.period;
  if (now - lastTap < QUARTER_LIVE_HOURS * 3600000) return g.period;
  const start = gameStart(g);
  if (start && lastTap > start.getTime() - 3 * 3600000) return g.period;   // tapped on game day
  return '';
}

// Clear a game's stats, score and quarter (e.g. after a practice run).
export function resetGame(gameId) {
  update(s => {
    const g = s.games.find(x => x.id === gameId);
    if (!g) return;
    s.stats[gameId] = {};
    g.period = ''; g.periodLog = []; g.status = '';
  });
}

// Which quarter was it at a given moment? ('' if quarters weren't being tracked yet)
export function periodAt(g, when) {
  const t = typeof when === 'number' ? when : Date.parse(when);
  let p = '';
  (g.periodLog || []).forEach(x => { if (Date.parse(x.at) <= t + 5000) p = x.period; });  // 5s grace for clock differences between phones
  return p;
}

// Totals for one player across a list of games.
export function totals(playerId, games) {
  const t = { gp: 0 };
  STAT_DEFS.forEach(s => (t[s.key] = 0));
  games.forEach(g => {
    const l = statLine(g.id, playerId);
    if (Object.values(l).some(v => v > 0)) t.gp++;
    STAT_DEFS.forEach(s => (t[s.key] += l[s.key] || 0));
  });
  t.points = t.goals + t.assists;
  t.foPct = t.fow + t.fol > 0 ? t.fow / (t.fow + t.fol) : null;
  return t;
}

export const fmtPct = v => (v == null ? '—' : (v * 100).toFixed(1) + '%');
