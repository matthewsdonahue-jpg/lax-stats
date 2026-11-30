// Local data store. Everything lives on the device (localStorage).
// Shape:
// {
//   version: 1,
//   players:  [{ id, name, number, position }],
//   activePlayerId,
//   games:    [{ id, date:'YYYY-MM-DD', time:'h:mm AM', opponent, location, tournament,
//                division, gameNo, homeAway, ourScore, oppScore, notes, source, sourceKey }],
//   stats:    { [gameId]: { [playerId]: { goals: 0, assists: 0, ... } } },
//   settings: { themeId, customTheme, teamName, logo, enabledStats:[], proxyUrl, sources:[] }
// }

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

function fresh() {
  const pid = uid();
  return {
    version: 1,
    players: [{ id: pid, name: 'My Player', number: '', position: '' }],
    activePlayerId: pid,
    games: [],
    stats: {},
    settings: {
      themeId: 'maddogs-utah',
      customTheme: null,
      teamName: 'Mad Dogs Utah',
      logo: null,
      enabledStats: STAT_DEFS.filter(s => s.default).map(s => s.key),
      proxyUrl: '',
      sources: [],
    },
  };
}

let state = load();
const listeners = new Set();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw);
      const base = fresh();
      return { ...base, ...s, settings: { ...base.settings, ...(s.settings || {}) } };
    }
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

export function replaceAll(newState) {
  const base = fresh();
  state = { ...base, ...newState, settings: { ...base.settings, ...(newState.settings || {}) } };
  save();
}
export function resetAll() { state = fresh(); save(); }

// ---- helpers -------------------------------------------------------------

export const enabledStats = () =>
  STAT_DEFS.filter(s => state.settings.enabledStats.includes(s.key));

export const activePlayer = () =>
  state.players.find(p => p.id === state.activePlayerId) || state.players[0];

export function statLine(gameId, playerId) {
  return (state.stats[gameId] && state.stats[gameId][playerId]) || {};
}

export function bump(gameId, playerId, key, delta) {
  update(s => {
    s.stats[gameId] ??= {};
    s.stats[gameId][playerId] ??= {};
    const line = s.stats[gameId][playerId];
    line[key] = Math.max(0, (line[key] || 0) + delta);
  });
}

export function gameHasStats(gameId, playerId) {
  const l = statLine(gameId, playerId);
  return Object.values(l).some(v => v > 0);
}

export function sortedGames() {
  return [...state.games].sort((a, b) =>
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
