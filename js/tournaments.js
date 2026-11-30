// Tournament logos, matched by Tourney Machine tournament ID or by name.
// To add one: put the image in icons/tournaments/ and add a line here.
export const TOURNAMENT_LOGOS = [
  { id: 'h202611242049121821a96e1ce33e94d', name: /blackjack\s*classic/i, logo: 'icons/tournaments/blackjack-classic.png' },
];

const idOf = g => {
  const fromKey = String(g.sourceKey || '').split('|')[0];
  const m = /IDTournament=([^&#]+)/i.exec(g.sourceUrl || '');
  return [fromKey, m ? decodeURIComponent(m[1]) : ''].filter(Boolean);
};

// Logo for a game's tournament ('' if none).
export function tournamentLogo(g) {
  if (!g) return '';
  const ids = idOf(g);
  const hit = TOURNAMENT_LOGOS.find(t => (t.id && ids.includes(t.id)) || (t.name && t.name.test(g.tournament || '')));
  return hit ? hit.logo : '';
}
