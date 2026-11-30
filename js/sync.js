// Team sharing: keeps a team's players, games and stats in sync with Supabase so
// several parents can track the same team and export everything together.
//
// How it works
// - Each shared team keeps a "shadow": a copy of what the server last had.
// - stage(): compares local data with the shadow and queues the differences in an
//   outbox (stat differences become +/- events). The shadow is updated at once, so a
//   change is queued exactly once, even if sending fails and is retried later.
// - push(): sends the outbox. Events carry ids made on the phone, so a retry after a
//   dropped connection never counts a tap twice.
// - pull(): fetches everything that changed since the last sync and applies it to
//   both the local data and the shadow. Other phones' events are added to the totals.
// Works offline: changes wait in the outbox until there's a connection.

import * as store from './store.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const KEY = 'laxstats.sync';
const listeners = new Set();
let meta = loadMeta();
let busy = false;
let again = false;
let applying = false;
let timer = null;
let status = { state: 'idle', error: '' };

export const configured = () => !!(SUPABASE_URL && SUPABASE_KEY);
export const onChange = fn => (listeners.add(fn), () => listeners.delete(fn));
const emit = changed => listeners.forEach(fn => fn(changed));

function loadMeta() {
  let m = null;
  try { m = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* ignore */ }
  m ||= {};
  m.deviceId ||= 'd' + store.uid() + store.uid();
  m.deviceName ||= '';
  m.teams ||= {};
  return m;
}
function saveMeta() {
  try { localStorage.setItem(KEY, JSON.stringify(meta)); } catch (e) { console.warn('sync meta save failed', e); }
}

export const deviceId = () => meta.deviceId;
export const deviceName = () => meta.deviceName;
export function setDeviceName(n) { meta.deviceName = (n || '').trim(); saveMeta(); }
export const linkOf = teamId => meta.teams[teamId] || null;
export const isShared = teamId => !!meta.teams[teamId];
export const getStatus = () => status;
export function pendingCount(teamId) {
  const T = meta.teams[teamId];
  if (!T) return 0;
  const o = T.outbox;
  return o.events.length + Object.keys(o.games).length + Object.keys(o.players).length + (o.team ? 1 : 0) + o.claims.length + (T.claims || []).length;
}
export function trackerOf(teamId, gameId, playerId) {
  const T = meta.teams[teamId];
  return T ? T.trackers[gameId + '|' + playerId] || null : null;
}

// ---------------------------------------------------------------------------
// Server calls

async function rpc(fn, args) {
  if (!configured()) throw new Error('Team sharing is not set up.');
  const headers = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
  if (SUPABASE_KEY.startsWith('eyJ')) headers.Authorization = 'Bearer ' + SUPABASE_KEY; // legacy anon key
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(args) });
  } catch {
    const e = new Error('offline'); e.offline = true; throw e;
  }
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try { msg = JSON.parse(text).message || text; } catch { /* keep text */ }
    const e = new Error(/team not found/i.test(msg) ? 'That team code was not found.' : `Server error ${res.status}: ${msg}`);
    e.status = res.status;
    throw e;
  }
  return text ? JSON.parse(text) : null;
}

// ---------------------------------------------------------------------------
// Snapshots of local data in the shape the server stores

const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const norm = v => (v === undefined || v === null ? '' : v);
const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
const GAME_SKIP = new Set(['id', 'teamId']);

function teamRec(s, t) {
  return {
    club: t.club || '', gradYear: t.gradYear || '', themeId: t.themeId || '',
    customTheme: t.customTheme || null, logo: t.logo || null,
    sources: s.settings.sources.filter(x => x.teamId === t.id).map(({ teamId, ...r }) => r),
  };
}
const playerRec = p => ({ name: p.name || '', number: p.number || '', position: p.position || '' });
function gameRec(g) {
  const r = {};
  Object.keys(g).forEach(k => { if (!GAME_SKIP.has(k) && g[k] !== undefined) r[k] = g[k]; });
  return r;
}
const teamPlayers = (s, teamId) => s.players.filter(p => p.teamId === teamId);
const teamGames = (s, teamId) => s.games.filter(g => g.teamId === teamId);
const emptyOutbox = () => ({ team: null, players: {}, games: {}, events: [], claims: [] });

// ---------------------------------------------------------------------------
// Stage local changes into the outbox

function stage(teamId) {
  const T = meta.teams[teamId];
  const s = store.get();
  const t = s.teams.find(x => x.id === teamId);
  if (!T || !t) return;
  const sh = T.shadow, out = T.outbox;

  const tr = teamRec(s, t);
  const tPatch = {};
  Object.keys(tr).forEach(k => { if (!same(tr[k], sh.team[k])) tPatch[k] = tr[k]; });
  if (Object.keys(tPatch).length) { out.team = { ...(out.team || {}), ...clone(tPatch) }; sh.team = clone(tr); }

  const livePlayers = new Set();
  teamPlayers(s, teamId).forEach(p => {
    livePlayers.add(p.id);
    const r = playerRec(p);
    if (!sh.players[p.id] || !same(r, sh.players[p.id])) { out.players[p.id] = { id: p.id, ...r }; sh.players[p.id] = r; }
  });
  Object.keys(sh.players).forEach(id => {
    if (!livePlayers.has(id)) { out.players[id] = { id, ...sh.players[id], deleted: true }; delete sh.players[id]; }
  });

  const liveGames = new Set();
  teamGames(s, teamId).forEach(g => {
    liveGames.add(g.id);
    const r = gameRec(g);
    const old = sh.games[g.id];
    const patch = {};
    Object.keys(r).forEach(k => { if (!old || !same(r[k], old[k])) patch[k] = r[k]; });
    if (!old || Object.keys(patch).length) {
      const prev = out.games[g.id];
      out.games[g.id] = { id: g.id, sourceKey: g.sourceKey || '', patch: { ...(prev ? prev.patch : {}), ...clone(patch) } };
      sh.games[g.id] = clone(r);
    }
  });
  Object.keys(sh.games).forEach(id => {
    if (!liveGames.has(id)) { out.games[id] = { id, sourceKey: sh.games[id].sourceKey || '', patch: {}, deleted: true }; delete sh.games[id]; delete sh.stats[id]; }
  });

  // Stat differences become events (split into steps of at most 50 to fit the server's limit)
  liveGames.forEach(gid => {
    const local = s.stats[gid] || {};
    sh.stats[gid] ||= {};
    const pids = new Set([...Object.keys(local), ...Object.keys(sh.stats[gid])]);
    pids.forEach(pid => {
      const l = local[pid] || {};
      sh.stats[gid][pid] ||= {};
      const shl = sh.stats[gid][pid];
      new Set([...Object.keys(l), ...Object.keys(shl)]).forEach(stat => {
        let d = (l[stat] || 0) - (shl[stat] || 0);
        while (d !== 0) {
          const step = Math.max(-50, Math.min(50, d));
          out.events.push({ id: 'e' + store.uid() + store.uid(), gameId: gid, playerId: pid, stat, delta: step, deviceId: meta.deviceId });
          d -= step;
        }
        shl[stat] = l[stat] || 0;
      });
    });
  });

  if (T.claims && T.claims.length) { out.claims.push(...T.claims); T.claims = []; }
  saveMeta();
}

// ---------------------------------------------------------------------------
// Push / pull

async function push(teamId) {
  const T = meta.teams[teamId];
  const o = T.outbox;
  if (!o.team && !o.events.length && !o.claims.length && !Object.keys(o.games).length && !Object.keys(o.players).length) return false;
  const res = await rpc('lax_push', {
    p_code: T.code,
    p: { team: o.team, players: Object.values(o.players), games: Object.values(o.games), events: o.events, claims: o.claims },
  });
  T.outbox = emptyOutbox();
  const map = (res && res.gameIds) || {};
  if (Object.keys(map).length) remapGames(teamId, map);
  saveMeta();
  return true;
}

// Another parent already shared these games under different ids: use theirs.
function remapGames(teamId, map) {
  const T = meta.teams[teamId];
  applying = true;
  store.update(s => {
    Object.entries(map).forEach(([from, to]) => {
      const local = s.games.find(g => g.id === from);
      const canonical = s.games.find(g => g.id === to);
      // Merge stats into the shared game id
      const st = s.stats[from] || {};
      s.stats[to] ||= {};
      Object.entries(st).forEach(([pid, line]) => {
        s.stats[to][pid] ||= {};
        Object.entries(line).forEach(([k, v]) => (s.stats[to][pid][k] = (s.stats[to][pid][k] || 0) + v));
      });
      delete s.stats[from];
      if (local && canonical) s.games = s.games.filter(g => g !== local);
      else if (local) local.id = to;
      // Shadow: what we pushed now lives under the shared id
      if (T.shadow.games[from]) { T.shadow.games[to] = { ...(T.shadow.games[to] || {}), ...T.shadow.games[from] }; delete T.shadow.games[from]; }
      const shs = T.shadow.stats[from] || {};
      T.shadow.stats[to] ||= {};
      Object.entries(shs).forEach(([pid, line]) => {
        T.shadow.stats[to][pid] ||= {};
        Object.entries(line).forEach(([k, v]) => (T.shadow.stats[to][pid][k] = (T.shadow.stats[to][pid][k] || 0) + v));
      });
      delete T.shadow.stats[from];
      Object.keys(T.trackers).forEach(key => {
        if (key.startsWith(from + '|')) { T.trackers[to + key.slice(from.length)] = T.trackers[key]; delete T.trackers[key]; }
      });
      if (location.hash === '#/game/' + from) history.replaceState(null, '', '#/game/' + to);
    });
  });
  applying = false;
}

// Apply server changes to local data and the shadow. Fields changed locally since
// the last sync are left alone (they'll be sent on the next push).
function applyPull(teamId, res, full) {
  const T = meta.teams[teamId];
  const sh = T.shadow;
  let changed = false;
  applying = true;
  store.update(s => {
    const t = s.teams.find(x => x.id === teamId);
    if (!t) return;

    if (res.team && res.team.watchCode) T.watchCode = res.team.watchCode;
    if (res.team) {
      const tr = teamRec(s, t);
      ['club', 'gradYear', 'themeId', 'customTheme', 'logo'].forEach(k => {
        const v = res.team[k] ?? (k === 'customTheme' || k === 'logo' ? null : '');
        if (same(tr[k], sh.team[k]) && !same(tr[k], v)) { t[k] = v; changed = true; }
        sh.team[k] = clone(v);
      });
      if (same(tr.sources, sh.team.sources) && !same(tr.sources, res.team.sources)) {
        s.settings.sources = s.settings.sources.filter(x => x.teamId !== teamId)
          .concat((res.team.sources || []).map(x => ({ ...x, teamId })));
        changed = true;
      }
      sh.team.sources = clone(res.team.sources || []);
    }

    (res.players || []).forEach(sp => {
      const local = s.players.find(p => p.id === sp.id);
      const r = playerRec(sp);
      if (sp.deleted) {
        if (local && same(playerRec(local), sh.players[sp.id]) && s.players.length > 1) {
          s.players = s.players.filter(p => p !== local);
          if (s.activePlayerId === local.id) s.activePlayerId = (s.players.find(p => p.teamId === teamId) || s.players[0]).id;
          changed = true;
        }
        delete sh.players[sp.id];
        return;
      }
      if (!local) { s.players.push({ id: sp.id, teamId, ...r }); changed = true; }
      else if (same(playerRec(local), sh.players[sp.id] || playerRec(local)) && !same(playerRec(local), r)) { Object.assign(local, r); changed = true; }
      sh.players[sp.id] = r;
    });

    (res.games || []).forEach(sg => {
      const local = s.games.find(g => g.id === sg.id);
      if (sg.deleted) {
        if (local) { s.games = s.games.filter(g => g !== local); delete s.stats[sg.id]; changed = true; }
        delete sh.games[sg.id]; delete sh.stats[sg.id];
        return;
      }
      const data = { ...sg.data };
      if (sg.sourceKey) data.sourceKey = sg.sourceKey;
      if (!local) {
        s.games.push({ ...data, id: sg.id, teamId });
        sh.games[sg.id] = clone(data);
        changed = true;
        return;
      }
      const old = sh.games[sg.id];
      if (!old) {
        // First time we see this shared game: the shared copy wins.
        Object.assign(local, data);
        changed = true;
      } else {
        Object.keys(data).forEach(k => {
          if (same(local[k], old[k]) && !same(local[k], data[k])) { local[k] = data[k]; changed = true; }
        });
      }
      sh.games[sg.id] = { ...(old || {}), ...clone(data) };
    });

    let pending = null;
    if (full) {
      // First sync for this phone: rebuild shared games' totals from the server's
      // events, keeping any taps made here that haven't been sent yet.
      pending = {};
      teamGames(s, teamId).filter(g => sh.games[g.id]).forEach(g => {
        const gid = g.id, local = s.stats[gid] || {}, shs = sh.stats[gid] || {};
        pending[gid] = {};
        new Set([...Object.keys(local), ...Object.keys(shs)]).forEach(pid => {
          const l = local[pid] || {}, b = shs[pid] || {};
          new Set([...Object.keys(l), ...Object.keys(b)]).forEach(k => {
            const d = (l[k] || 0) - (b[k] || 0);
            if (d) (pending[gid][pid] ||= {})[k] = d;
          });
        });
        s.stats[gid] = {}; sh.stats[gid] = {};
      });
    }
    (res.events || []).forEach(e => {
      if (!full && e.deviceId === meta.deviceId) return; // already counted on this phone
      [s.stats, sh.stats].forEach(st => {
        st[e.gameId] ||= {};
        st[e.gameId][e.playerId] ||= {};
        const line = st[e.gameId][e.playerId];
        line[e.stat] = Math.max(0, (line[e.stat] || 0) + e.delta);
      });
      changed = true;
    });

    if (pending) {
      Object.entries(pending).forEach(([gid, byPlayer]) => Object.entries(byPlayer).forEach(([pid, line]) => {
        s.stats[gid] ||= {}; s.stats[gid][pid] ||= {};
        Object.entries(line).forEach(([k, d]) => (s.stats[gid][pid][k] = Math.max(0, (s.stats[gid][pid][k] || 0) + d)));
      }));
    }

    (res.trackers || []).forEach(tk => {
      T.trackers[tk.gameId + '|' + tk.playerId] = { deviceId: tk.deviceId, deviceName: tk.deviceName };
      changed = true;
    });
  });
  applying = false;
  T.cursor = res.rev || T.cursor;
  saveMeta();
  return changed;
}

async function pull(teamId) {
  const T = meta.teams[teamId];
  const full = !T.cursor;
  const res = await rpc('lax_pull', { p_code: T.code, p_since: T.cursor || 0 });
  return applyPull(teamId, res, full);
}

// ---------------------------------------------------------------------------
// Public API

export async function syncNow() {
  if (!configured() || !Object.keys(meta.teams).length) return;
  if (busy) { again = true; return; }
  busy = true;
  status = { state: 'syncing', error: '' };
  emit(false);
  let changed = false;
  try {
    for (const teamId of Object.keys(meta.teams)) {
      if (!store.get().teams.some(t => t.id === teamId)) { delete meta.teams[teamId]; saveMeta(); continue; }
      stage(teamId);
      await push(teamId);
      changed = (await pull(teamId)) || changed;
      meta.teams[teamId].lastSync = new Date().toISOString();
    }
    status = { state: 'ok', error: '' };
  } catch (e) {
    status = { state: e.offline ? 'offline' : 'error', error: e.message };
  } finally {
    busy = false;
    saveMeta();
    emit(changed);
    if (again) { again = false; schedule(300); }
  }
}

export function schedule(ms = 1500) {
  if (!configured() || !Object.keys(meta.teams).length) return;
  clearTimeout(timer);
  timer = setTimeout(syncNow, ms);
}

// Local edits trigger a sync shortly after (but not our own pull updates).
store.subscribe(() => { if (!applying) schedule(); });

// This phone starts tracking a player in a game.
export function claim(teamId, gameId, playerId) {
  const T = meta.teams[teamId];
  if (!T) return;
  T.trackers[gameId + '|' + playerId] = { deviceId: meta.deviceId, deviceName: meta.deviceName };
  (T.claims ||= []).push({ gameId, playerId, deviceId: meta.deviceId, deviceName: meta.deviceName });
  saveMeta();
  schedule(200);
}

function newLink(remote) {
  return { code: remote.code, watchCode: remote.watchCode || '', remoteId: remote.id, cursor: 0, lastSync: null,
    shadow: { team: {}, players: {}, games: {}, stats: {} }, outbox: emptyOutbox(), trackers: {}, claims: [] };
}

// Share an existing local team: creates it on the server and uploads everything.
export async function shareTeam(teamId) {
  const s = store.get();
  const t = s.teams.find(x => x.id === teamId);
  const remote = await rpc('lax_create_team', { p_team: teamRec(s, t) });
  const link = newLink(remote);
  // This phone is the tracker for every player it has already recorded stats for.
  teamGames(s, teamId).forEach(g => Object.entries(s.stats[g.id] || {}).forEach(([pid, line]) => {
    if (Object.values(line).some(v => v > 0) && teamPlayers(s, teamId).some(p => p.id === pid)) {
      link.trackers[g.id + '|' + pid] = { deviceId: meta.deviceId, deviceName: meta.deviceName };
      link.claims.push({ gameId: g.id, playerId: pid, deviceId: meta.deviceId, deviceName: meta.deviceName });
    }
  }));
  meta.teams[teamId] = link;
  saveMeta();
  await syncNow();
  if (status.state === 'error') throw new Error(status.error);
  return remote.code;
}

// Join a team another parent shared. Matches up local players (by name) and
// imported games (by Tourney Machine game) with the shared ones, so nothing is doubled.
export async function joinTeam(code) {
  const remote = await rpc('lax_join', { p_code: code });
  if (!remote) throw new Error('That team code was not found. Check it and try again.');
  const res = await rpc('lax_pull', { p_code: remote.code, p_since: 0 });
  const already = Object.entries(meta.teams).find(([, T]) => T.remoteId === remote.id);
  if (already) { await syncNow(); return already[0]; }

  let teamId;
  applying = true;
  store.update(s => {
    const n = x => (x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    let t = s.teams.find(x => !meta.teams[x.id] && n(x.club) === n(remote.club) && x.gradYear === remote.gradYear);
    if (!t) { t = store.findOrCreateTeam({ teams: [] }, remote.club, remote.gradYear); s.teams.push(t); }
    teamId = t.id;
    Object.assign(t, { club: remote.club, gradYear: remote.gradYear, themeId: remote.themeId || t.themeId,
      customTheme: remote.customTheme || null, logo: remote.logo || t.logo || null });

    // Local players with the same name as a shared player become that player
    const serverPlayers = (res.players || []).filter(p => !p.deleted);
    s.players.filter(p => p.teamId === teamId).forEach(lp => {
      const sp = serverPlayers.find(x => n(x.name) && n(x.name) === n(lp.name));
      if (!sp || sp.id === lp.id) return;
      Object.values(s.stats).forEach(g => { if (g[lp.id]) { g[sp.id] = g[lp.id]; delete g[lp.id]; } });
      if (s.activePlayerId === lp.id) s.activePlayerId = sp.id;
      lp.id = sp.id;
    });
    // Local copies of shared Tourney Machine games become the shared game
    const serverGames = (res.games || []).filter(g => !g.deleted);
    s.games.filter(g => g.teamId === teamId).forEach(lg => {
      const sameId = serverGames.find(x => x.id === lg.id);
      if (sameId) { delete s.stats[lg.id]; return; }   // rejoining: the shared totals already include this phone's taps
      const sg = serverGames.find(x => x.sourceKey && x.sourceKey === lg.sourceKey);
      if (!sg) return;
      delete s.stats[lg.id];          // the shared game's totals win
      if (s.games.some(g => g.id === sg.id)) s.games = s.games.filter(g => g !== lg);
      else lg.id = sg.id;
    });
  });
  applying = false;

  meta.teams[teamId] = newLink(remote);
  saveMeta();
  applyPull(teamId, res, true);
  await syncNow();
  return teamId;
}

// Stop syncing this team on this phone (keeps the local copy).
export function leaveTeam(teamId) {
  delete meta.teams[teamId];
  saveMeta();
  emit(true);
}

// Background sync: when the app comes back, regains signal, and every so often.
export function start() {
  if (!configured()) return;
  window.addEventListener('online', () => schedule(200));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(200); });
  setInterval(() => {
    if (document.hidden || !Object.keys(meta.teams).length) return;
    const inGame = location.hash.startsWith('#/game/');
    const age = Date.now() - (start.last || 0);
    if (age >= (inGame ? 5000 : 15000)) { start.last = Date.now(); syncNow(); }
  }, 2000);
  schedule(500);
}
