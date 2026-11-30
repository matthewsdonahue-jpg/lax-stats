// SportsEngine Tourney Machine schedule importer.
//
// Browsers can't read tourneymachine.com directly (no CORS headers), so pages
// are fetched through a tiny proxy (see /api/tm.js, or cloudflare-worker.js).
//
// The parser is deliberately heuristic: it does not rely on exact element ids.
// It looks for table rows that contain a game time plus team names/links,
// tracks the most recent date heading, and uses column headers (Time, Field,
// Home, Away, Score...) when they exist.

import * as store from './store.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const TIME_RE = /\b(\d{1,2}:\d{2})\s*([AaPp]\.?[Mm]\.?)?/;
const LOC_RE = /\b(field|fld|complex|park|turf|stadium|school|pitch|center|centre|sports|rec|venue|court|dome|arena|hs)\b|#\s*\d/i;

export function isTourneyMachineUrl(u) {
  try {
    const url = new URL(u);
    return /(^|\.)tourneymachine\.com$/i.test(url.hostname);
  } catch { return false; }
}

export function proxyFor(url) {
  const custom = (store.get().settings.proxyUrl || '').trim();
  if (custom) {
    return custom.includes('{url}')
      ? custom.replace('{url}', encodeURIComponent(url))
      : custom + encodeURIComponent(url);
  }
  return new URL('api/tm?url=' + encodeURIComponent(url), location.href).toString();
}

// Turn the links people actually copy into the regular desktop pages:
// - iPhone Safari lands on /Public/mobile/webapp/index.aspx?IDTournament=…
// - The "Share" button gives a short link like tourneymachine.com/R190656 (the proxy follows it)
export function normalizeUrl(input) {
  // Strip invisible characters iOS can add when pasting, and pull the link out of
  // share text like "Check out Blackjack Classic 2026 https://tourneymachine.com/R190656".
  let u = String(input || '').replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '').trim();
  const found = /https?:\/\/[^\s<>"']+/i.exec(u) || /(?:www\.)?tourneymachine\.com\/[^\s<>"']*/i.exec(u);
  if (found) u = found[0].replace(/[).,;]+$/, '');
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  if (!/\/mobile\//i.test(u)) return u;
  const t = param(u, 'IDTournament'), d = param(u, 'IDDivision'), tm = param(u, 'IDTeam');
  if (!t) return u;
  const base = 'https://www.tourneymachine.com/Public/Results/';
  const q = 'IDTournament=' + encodeURIComponent(t);
  if (d && tm) return `${base}Team.aspx?${q}&IDDivision=${encodeURIComponent(d)}&IDTeam=${encodeURIComponent(tm)}`;
  if (d) return `${base}Division.aspx?${q}&IDDivision=${encodeURIComponent(d)}`;
  return `${base}Tournament.aspx?${q}`;
}

// Returns { html, url } where url is the page we ended up on after redirects.
export async function fetchPage(url) {
  let res;
  try {
    res = await fetch(proxyFor(url), { headers: { Accept: 'text/html' } });
  } catch (e) {
    throw new Error('Could not reach the schedule proxy. Are you online? (' + e.message + ')');
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Proxy returned ${res.status}. ${body.slice(0, 200)}`);
  }
  const finalUrl = res.headers.get('X-Final-Url') || url;
  return { html: await res.text(), url: finalUrl };
}

const param = (href, name) => {
  const m = new RegExp('[?&#/]' + name + '=([^&#/]+)', 'i').exec(href || '');
  return m ? decodeURIComponent(m[1]) : '';
};
const clean = s => (s || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const norm = s => clean(s).toLowerCase().replace(/[^a-z0-9]/g, '');

function parseDate(text, fallbackYear) {
  if (!text) return '';
  let m = /(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/.exec(text);
  if (m) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?/i.exec(text);
  if (m) {
    const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
    const y = m[3] || fallbackYear;
    return `${y}-${String(mo).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  // "Sat 6/14" (no year) — avoid matching scores like "5/3" only when a weekday precedes it
  m = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+(\d{1,2})\/(\d{1,2})\b/i.exec(text);
  if (m) return `${fallbackYear}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return '';
}

function parseTime(text) {
  const m = TIME_RE.exec(text || '');
  if (!m) return '';
  const ap = m[2] ? m[2].replace(/\./g, '').toUpperCase() : '';
  return ap ? `${m[1]} ${ap}` : m[1];
}

function guessYear(doc) {
  const m = /\b(20\d{2})\b/.exec(doc.title + ' ' + clean(doc.body?.textContent || '').slice(0, 4000));
  return m ? m[1] : String(new Date().getFullYear());
}

function firstText(doc, selectors) {
  for (const sel of selectors) {
    const el = doc.querySelector(sel);
    const t = clean(el && el.textContent);
    if (t && t.length < 140) return t;
  }
  return '';
}

function tournamentName(doc) {
  let t = firstText(doc, [
    '[id*="Tournament_HyperLink" i]', 'h1 a[href*="Tournament.aspx" i]',
    '[id*="TournamentName" i]', '[class*="tournamentName" i]', '[id*="lblTournament" i]',
    '[class*="tournament-name" i]', '[class*="tournamentTitle" i]',
  ]);
  if (!t) {
    t = clean(doc.title).replace(/\s*[-|–:]\s*(sportsengine\s*)?tourney\s*machine.*$/i, '')
      .replace(/^(sportsengine\s*)?tourney\s*machine\s*[-|–:]\s*/i, '');
    if (/^(sportsengine\s*)?tourney(\s*machine)?$/i.test(t)) t = '';
  }
  if (!t) t = firstText(doc, ['h1', 'h2']);
  return t;
}

// Text of a cell up to the first <br> (Tourney Machine puts records/seeds below).
function firstLine(el) {
  let out = '';
  for (const n of el.childNodes) {
    if (n.nodeName === 'BR') { if (clean(out)) break; continue; }
    out += n.textContent;
  }
  return clean(out) || clean(el.textContent);
}

// Teams in a scope: links with ?IDTeam=… and cells with data-teamid="…"
// (schedule rows use data-teamid; standings use links).
function teamTypeLinks(scope) {
  const seen = new Map();
  scope.querySelectorAll('a[href], [data-teamid]').forEach(el => {
    const href = el.getAttribute('href') || '';
    const id = el.getAttribute('data-teamid') || param(href, 'IDTeam');
    const name = el.hasAttribute('data-teamid') ? firstLine(el) : clean(el.textContent);
    if (id && name && !seen.has(id)) seen.set(id, { id, name, href, el });
  });
  return [...seen.values()];
}

// Map column index -> semantic role using the table's header row.
function headerRoles(table) {
  if (!table) return {};
  // The column-name row, not a date/title row that spans the whole table.
  const hdr = [...table.querySelectorAll('tr')].find(tr => tr.querySelectorAll('th').length >= 3) ||
    [...table.querySelectorAll('tr')].find(tr => tr.querySelector('th'));
  if (!hdr) return {};
  const roles = {};
  let col = 0;
  [...hdr.children].forEach(cell => {
    const t = clean(cell.textContent).toLowerCase();
    const span = +cell.getAttribute('colspan') || 1;
    let role = '';
    if (/^(game|gm|#|no\.?|game\s*#)$/.test(t) || /game\s*(#|no|id)/.test(t)) role = 'gameNo';
    else if (/date/.test(t) && /time/.test(t)) role = 'datetime';
    else if (/time/.test(t)) role = 'time';
    else if (/date|day/.test(t)) role = 'date';
    else if (/field|location|venue|site|facility/.test(t)) role = 'location';
    else if (/home/.test(t)) role = 'home';
    else if (/away|visitor|guest/.test(t)) role = 'away';
    else if (/score|result|final/.test(t)) role = 'score';
    else if (/opponent|vs/.test(t)) role = 'opponent';
    else if (/division|div|bracket|pool/.test(t)) role = 'division';
    for (let i = 0; i < span; i++) roles[col + i] = role;
    col += span;
  });
  return roles;
}

function cellAt(cells, roles, role) {
  const idx = Object.keys(roles).filter(k => roles[k] === role).map(Number);
  return idx.map(i => cells[i]).filter(Boolean);
}

/**
 * Parse a team (or division) schedule page.
 * Returns { tournament, teamName, division, games: [...] }
 */
export function parseSchedule(html, sourceUrl, { teamId = '' } = {}) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const year = guessYear(doc);
  const myId = teamId || param(sourceUrl, 'IDTeam');
  const tId = param(sourceUrl, 'IDTournament');
  const tournament = tournamentName(doc);

  let teamName = '';
  if (myId) {
    const own = teamTypeLinks(doc).find(l => l.id === myId);
    if (own) teamName = own.name;
  }
  if (!teamName) {
    for (const sel of ['[id*="TeamName" i]', '[class*="teamName" i]', '[id*="lblTeam" i]', 'h2', 'h3']) {
      const t = [...doc.querySelectorAll(sel)].map(el => clean(el.textContent))
        .find(t => t && t.length < 80 && !parseDate(t, year) && !TIME_RE.test(t) && norm(t) !== norm(tournament));
      if (t) { teamName = t; break; }
    }
  }
  let division = firstText(doc, ['[id*="DivisionName" i]', '[class*="divisionName" i]', '[id*="lblDivision" i]']);
  const divId = param(sourceUrl, 'IDDivision');
  if (!division && divId) {
    const own = [...doc.querySelectorAll('a[href]')].find(a => param(a.getAttribute('href'), 'IDDivision') === divId && !param(a.getAttribute('href'), 'IDTeam') && clean(a.textContent));
    if (own) division = clean(own.textContent);
  }
  if (!division) division = firstText(doc, ['h1.visible-print']);
  if (!division) {
    const dl = [...doc.querySelectorAll('a[href]')].find(a => /IDDivision=/i.test(a.getAttribute('href')) && clean(a.textContent).length < 60);
    if (dl) division = clean(dl.textContent);
  }

  const games = [];
  let currentDate = '';
  const nodes = doc.body ? doc.body.querySelectorAll(
    'tr, h1, h2, h3, h4, h5, h6, caption, [class*="date" i], [id*="date" i], [class*="day" i]') : [];

  nodes.forEach(node => {
    if (node.tagName !== 'TR') {
      // Date headings between tables. Skip containers that hold whole tables.
      if (node.querySelector('tr')) return;
      const t = clean(node.textContent);
      if (t && t.length < 60) { const d = parseDate(t, year); if (d) currentDate = d; }
      return;
    }
    const tr = node;
    if (tr.querySelector('tr')) return; // nested layout tables
    const cells = [...tr.children].filter(c => /^T[DH]$/.test(c.tagName));
    const texts = cells.map(c => clean(c.textContent));
    const rowText = texts.join(' | ');
    const time = parseTime(rowText);
    const isHeader = cells.length && cells.every(c => c.tagName === 'TH');

    if (!time || isHeader || cells.length < 3) {
      if (rowText.length < 80) { const d = parseDate(rowText, year); if (d) currentDate = d; }
      return;
    }

    const roles = headerRoles(tr.closest('table'));
    const links = teamTypeLinks(tr);
    // Following one team: skip games it isn't in.
    if (myId && links.length && !links.some(l => l.id === myId)) return;
    const date = parseDate(rowText, year) || currentDate;

    // --- teams
    let us = null, them = null, homeAway = '';
    const homeCell = cellAt(cells, roles, 'home')[0];
    const awayCell = cellAt(cells, roles, 'away')[0];
    if (links.length >= 2) {
      us = links.find(l => l.id === myId) ||
        (teamName && links.find(l => norm(l.name) === norm(teamName))) || null;
      them = us ? links.find(l => l !== us) : null;
      if (!us && !myId) { [us, them] = [links[0], links[1]]; } // division page: keep order
    } else if (links.length === 1 && links[0].id !== myId) {
      them = links[0];
    }
    if (!them) {
      // Text fallback: drop cells that are clearly not team names
      let cand = texts.filter((t, i) => t &&
        !TIME_RE.test(t) && !parseDate(t, year) && !/^\#?\d{1,4}$/.test(t) &&
        !/^\d{1,2}\s*[-–:]\s*\d{1,2}$/.test(t) &&
        !['location', 'gameNo', 'score', 'division'].includes(roles[i]) &&
        t.length < 70);
      // With no Field column, the cell that looks like a venue is the location.
      if (cand.length > 1 && !Object.values(roles).includes('location')) {
        const li = cand.findIndex(t => LOC_RE.test(t) && !/\s(vs\.?|@)\s/i.test(t));
        if (li >= 0) cand.splice(li, 1);
      }
      // Split "Team A vs Team B" cells; who is "us" is resolved after all rows are read.
      const names = cand.flatMap(t => t.split(/\s+(?:vs\.?|v\.?|@|at)\s+/i))
        .map(t => t.replace(/^(vs\.?|v\.?|@|at)\s+/i, '').trim()).filter(Boolean);
      if (names.length) them = { name: names[names.length - 1], id: '', cands: names };
      if (/(^|\s)(@|at)\s/i.test(rowText)) homeAway = 'Away';
    }
    if (!them) return;
    if (homeCell && awayCell && them) {
      if (homeCell.textContent.includes(them.name)) homeAway = 'Away';
      else if (awayCell.textContent.includes(them.name)) homeAway = 'Home';
    }

    // --- scores
    let ourScore = '', oppScore = '', scorePair = false;
    const isInt = t => /^\d{1,2}$/.test(t);
    const cellOf = l => cells.findIndex(c => c.getAttribute('data-teamid') === l.id ||
      [...c.querySelectorAll('a[href], [data-teamid]')].some(a => (a.getAttribute('data-teamid') || param(a.getAttribute('href'), 'IDTeam')) === l.id));
    const scoreCols = Object.keys(roles).filter(k => roles[k] === 'score').map(Number);
    if (them.id && us && scoreCols.length === 2) {
      // "Team | Score | Score | Team": first score goes with the first team.
      const [a, b] = scoreCols.map(i => texts[i] || '');
      if (isInt(a) && isInt(b)) [ourScore, oppScore] = cellOf(us) <= cellOf(them) ? [a, b] : [b, a];
    } else if (them.id) {
      const ti = cellOf(them);
      const ui = us ? cellOf(us) : -1;
      const near = i => (i < 0 ? '' : [texts[i + 1], texts[i - 1]].find(t => t !== undefined && isInt(t)) || '');
      // A score can also sit inside the team cell, e.g. "Mad Dogs (7)"
      const inCell = i => { const m = i >= 0 && /\((\d{1,2})\)|\b(\d{1,2})\s*$/.exec(texts[i].replace(them.name, '').replace(us ? us.name : '', '')); return m ? (m[1] || m[2]) : ''; };
      oppScore = ti >= 0 && isInt(texts[ti + 1] || '') ? texts[ti + 1] : inCell(ti);
      ourScore = ui >= 0 && isInt(texts[ui + 1] || '') ? texts[ui + 1] : inCell(ui);
      if (!oppScore && !ourScore && ui < 0) oppScore = near(ti);
    }
    if (ourScore === '' && oppScore === '') {
      const sc = cellAt(cells, roles, 'score').map(c => clean(c.textContent)).join(' ') ||
        texts.find(t => /^\d{1,2}\s*[-–:]\s*\d{1,2}$/.test(t)) || '';
      const m = /(\d{1,2})\s*[-–:]\s*(\d{1,2})/.exec(sc);
      if (m) {
        // Assume listed order matches team order (us first if we were first)
        const usFirst = !us || !them.id || cellOf(us) <= cellOf(them);
        [ourScore, oppScore] = usFirst ? [m[1], m[2]] : [m[2], m[1]];
        scorePair = !them.id;
      }
    }

    // --- location + game number
    let location = clean(cellAt(cells, roles, 'location').map(c => c.textContent).join(' '));
    if (!location) {
      const la = [...tr.querySelectorAll('a[href]')].find(a => /location|facility|field|map|venue/i.test(a.getAttribute('href')));
      location = la ? clean(la.textContent) : (texts.find(t => LOC_RE.test(t) && t !== them.name && t !== (us && us.name)) || '');
    }
    let gameNo = clean(cellAt(cells, roles, 'gameNo').map(c => c.textContent).join(' '));
    if (!gameNo && /^\#?\d{1,4}$/.test(texts[0] || '')) gameNo = texts[0].replace('#', '');
    const rowDivision = clean(cellAt(cells, roles, 'division').map(c => c.textContent).join(' '));

    const g = {
      date, time,
      opponent: them.name,
      opponentId: them.id || '',
      team: us ? us.name : teamName,
      location, gameNo, homeAway,
      ourScore: ourScore === '' ? '' : +ourScore,
      oppScore: oppScore === '' ? '' : +oppScore,
      tournament, division: rowDivision || division,
    };
    if (them.cands) { g._cands = them.cands; g._scorePair = scorePair; }
    // Tourney Machine's own game id is the most stable key for refreshes.
    const gid = tr.getAttribute('data-gameid');
    g.sourceKey = gid ? `${tId || tournament}|${gid}` : [tId || tournament, gameNo || (date + ' ' + time), norm(them.name)].join('|');
    if (gid) g._gid = true;
    if (!games.some(x => x.sourceKey === g.sourceKey)) games.push(g);
  });

  teamName = resolveTextTeams(games, teamName, tId, tournament) || teamName;
  games.forEach(g => delete g._gid);
  return { tournament, teamName, division, games };
}

const sameTeam = (a, b) => {
  const x = norm(a), y = norm(b);
  return !!x && !!y && (x === y || (y.length > 4 && x.includes(y)) || (x.length > 4 && y.includes(x)));
};

// Rows without team links: our team is the known team name, otherwise the
// name that shows up in the most rows. Everything else is the opponent.
function resolveTextTeams(games, teamName, tId, tournament) {
  const pending = games.filter(g => g._cands);
  if (!pending.length) return '';
  let ours = teamName;
  if (!ours || !pending.some(g => g._cands.some(c => sameTeam(c, ours)))) {
    const t = store.activeTeam();
    const isHint = c => store.teamMatches(c, t);
    const counts = new Map();
    pending.forEach(g => new Set(g._cands.map(norm)).forEach(n => counts.set(n, (counts.get(n) || 0) + 1)));
    const all = pending.flatMap(g => g._cands);
    const byHint = all.find(isHint);
    const [topN, topC] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    ours = byHint || (topC > 1 ? all.find(c => norm(c) === topN) : '');
  }
  pending.forEach(g => {
    const idx = ours ? g._cands.findIndex(c => sameTeam(c, ours)) : -1;
    if (idx >= 0) {
      g.team = g._cands[idx];
      g.opponent = g._cands.find((c, i) => i !== idx) || g.opponent;
      if (idx > 0 && g._scorePair) [g.ourScore, g.oppScore] = [g.oppScore, g.ourScore];
    } else if (g._cands.length > 1) {
      g.opponent = g._cands.join(' vs ');
    }
    if (ours) g.team = ours;
    if (!g._gid) g.sourceKey = [tId || tournament, g.gameNo || (g.date + ' ' + g.time), norm(g.opponent)].join('|');
    delete g._cands; delete g._scorePair;
  });
  return ours;
}

/**
 * From a tournament or division page, list team links (or division links if
 * there are no teams) so the user can pick their team.
 */
export function parseLinks(html, sourceUrl) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const base = new URL(sourceUrl);
  const tId = param(sourceUrl, 'IDTournament');
  const resolve = href => { try { return new URL(href, base).toString(); } catch { return ''; } };

  const teams = teamTypeLinks(doc).map(l => {
    let url = l.href ? resolve(l.href) : '';
    if (!/team\.aspx/i.test(url) || !param(url, 'IDTournament')) {
      // Team pages need the division too, or Tourney Machine redirects to its home page.
      const d = param(l.href, 'IDDivision') || param(sourceUrl, 'IDDivision');
      url = new URL(`Team.aspx?IDTournament=${encodeURIComponent(param(l.href, 'IDTournament') || tId)}${d ? '&IDDivision=' + encodeURIComponent(d) : ''}&IDTeam=${encodeURIComponent(l.id)}`, base).toString();
    }
    return { kind: 'team', id: l.id, name: l.name, url };
  });

  const divs = new Map();
  doc.querySelectorAll('a[href]').forEach(a => {
    const href = a.getAttribute('href');
    const id = param(href, 'IDDivision');
    const name = clean(a.textContent).replace(/\s*Last Updated.*$/i, '');
    if (id && name && !param(href, 'IDTeam') && !divs.has(id)) {
      divs.set(id, { kind: 'division', id, name, url: resolve(href) });
    }
  });
  return { tournament: tournamentName(doc), teams, divisions: [...divs.values()] };
}

/** Merge imported games into the store. Returns {added, updated}. */
export function mergeGames(parsed, sourceUrl, teamId) {
  let added = 0, updated = 0;
  store.update(s => {
    parsed.games.forEach(g => {
      const existing = s.games.find(x => x.teamId === teamId && x.sourceKey && x.sourceKey === g.sourceKey);
      if (existing) {
        // Refresh schedule fields; never touch stats or notes.
        ['date', 'time', 'location', 'opponent', 'gameNo', 'homeAway', 'division', 'tournament']
          .forEach(k => { if (g[k]) existing[k] = g[k]; });
        if (g.ourScore !== '' && !existing.scoreEdited) existing.ourScore = g.ourScore;
        if (g.oppScore !== '' && !existing.scoreEdited) existing.oppScore = g.oppScore;
        updated++;
      } else {
        s.games.push({ id: store.uid(), notes: '', source: 'tourneymachine', sourceUrl, ...g, teamId });
        added++;
      }
    });
    const src = s.settings.sources.find(x => x.url === sourceUrl && x.teamId === teamId);
    const rec = { url: sourceUrl, teamId, tournament: parsed.tournament, teamName: parsed.teamName, lastSync: new Date().toISOString() };
    if (src) Object.assign(src, rec); else s.settings.sources.push(rec);
  });
  return { added, updated };
}
