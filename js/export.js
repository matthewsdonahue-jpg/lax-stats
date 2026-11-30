import * as store from './store.js';
import { buildXlsx } from './xlsx.js';

const resultOf = g => {
  const sc = store.score(g);
  if (sc.us == null || sc.them == null) return '';
  return sc.us > sc.them ? 'W' : sc.us < sc.them ? 'L' : 'T';
};
const scoreCells = g => { const sc = store.score(g); return [sc.us ?? '', sc.them ?? '']; };

export function buildWorkbook({ tournament = '' } = {}) {
  const s = store.get();
  const stats = store.enabledStats();
  const hasFO = stats.some(x => x.key === 'fow') && stats.some(x => x.key === 'fol');
  let games = store.sortedGames(null); // every team
  const tname = id => store.teamName(s.teams.find(t => t.id === id));
  if (tournament) games = games.filter(g => (g.tournament || '') === tournament);

  const statCols = stats.map(x => ({ header: x.label, width: Math.max(8, x.label.length + 2), fmt: 'int' }));
  const tail = [{ header: 'Points', width: 8, fmt: 'int' }, ...(hasFO ? [{ header: 'FO %', width: 8, fmt: 'pct' }] : [])];

  // 1. Game log: one row per player per game with stats
  const logRows = [];
  games.forEach(g => s.players.forEach(p => {
    if (!store.gameHasStats(g.id, p.id)) return;
    const l = store.statLine(g.id, p.id);
    const fo = (l.fow || 0) + (l.fol || 0);
    logRows.push([
      tname(g.teamId), g.date || '', g.time || '', g.tournament || '', g.opponent || '', g.homeAway || '', g.location || '',
      resultOf(g), ...scoreCells(g),
      p.name, p.number || '',
      ...stats.map(x => l[x.key] || 0),
      (l.goals || 0) + (l.assists || 0),
      ...(hasFO ? [fo ? (l.fow || 0) / fo : ''] : []),
    ]);
  }));

  // 2. Season totals per player
  const totalRows = s.players.filter(p => store.totals(p.id, games).gp > 0).sort(store.byNumber).map(p => {
    const t = store.totals(p.id, games);
    return [p.name, p.number || '', p.position || '', tname(p.teamId), t.gp, ...stats.map(x => t[x.key]), t.points,
      ...(hasFO ? [t.foPct == null ? '' : t.foPct] : []),
      t.gp ? t.goals / t.gp : '', t.gp ? t.points / t.gp : ''];
  });

  // 3. By tournament
  const tournaments = [...new Set(games.map(g => g.tournament || '(No tournament)'))];
  const byT = [];
  tournaments.forEach(tn => {
    const tg = games.filter(g => (g.tournament || '(No tournament)') === tn);
    s.players.forEach(p => {
      const t = store.totals(p.id, tg);
      if (!t.gp) return;
      const dates = tg.map(g => g.date).filter(Boolean).sort();
      byT.push([tn, dates[0] || '', p.name, tname(p.teamId), t.gp, ...stats.map(x => t[x.key]), t.points,
        ...(hasFO ? [t.foPct == null ? '' : t.foPct] : [])]);
    });
  });

  // 4. Full schedule
  const sched = games.map(g => [tname(g.teamId), g.date || '', g.time || '', g.tournament || '', g.division || '', g.gameNo || '',
    g.opponent || '', g.homeAway || '', g.location || '', resultOf(g),
    ...scoreCells(g), g.notes || '']);

  return buildXlsx([
    {
      name: 'Game Log',
      columns: [
        { header: 'Team', width: 16 },
        { header: 'Date', width: 11, fmt: 'date' }, { header: 'Time', width: 9 }, { header: 'Tournament', width: 28 },
        { header: 'Opponent', width: 26 }, { header: 'H/A', width: 6 }, { header: 'Location', width: 20 },
        { header: 'Result', width: 7 }, { header: 'Team Score', width: 10, fmt: 'int' }, { header: 'Opp Score', width: 10, fmt: 'int' },
        { header: 'Player', width: 18 }, { header: '#', width: 5 },
        ...statCols, ...tail,
      ],
      rows: logRows,
    },
    {
      name: 'Season Totals',
      columns: [
        { header: 'Player', width: 18 }, { header: '#', width: 5 }, { header: 'Position', width: 10 },
        { header: 'Team', width: 16 }, { header: 'GP', width: 6, fmt: 'int' }, ...statCols, ...tail,
        { header: 'Goals / Game', width: 12, fmt: 'dec' }, { header: 'Points / Game', width: 13, fmt: 'dec' },
      ],
      rows: totalRows,
    },
    {
      name: 'By Tournament',
      columns: [
        { header: 'Tournament', width: 30 }, { header: 'Start Date', width: 11, fmt: 'date' }, { header: 'Player', width: 18 },
        { header: 'Team', width: 16 }, { header: 'GP', width: 6, fmt: 'int' }, ...statCols, ...tail,
      ],
      rows: byT,
    },
    {
      name: 'Schedule',
      columns: [
        { header: 'Team', width: 16 },
        { header: 'Date', width: 11, fmt: 'date' }, { header: 'Time', width: 9 }, { header: 'Tournament', width: 28 },
        { header: 'Division', width: 16 }, { header: 'Game #', width: 8 }, { header: 'Opponent', width: 26 },
        { header: 'H/A', width: 6 }, { header: 'Location', width: 22 }, { header: 'Result', width: 7 },
        { header: 'Team Score', width: 10, fmt: 'int' }, { header: 'Opp Score', width: 10, fmt: 'int' },
        { header: 'Notes', width: 30 },
      ],
      rows: sched,
    },
  ]);
}

export async function exportExcel(opts = {}) {
  const blob = buildWorkbook(opts);
  const s = store.get();
  const who = (store.activePlayer()?.name || 'player').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-');
  const date = new Date().toISOString().slice(0, 10);
  const filename = `lax-stats-${who}-${date}.xlsx`;
  await shareOrDownload(blob, filename);
}

export async function shareOrDownload(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  // On iPhone the share sheet lets you Save to Files, AirDrop, Mail, etc.
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
