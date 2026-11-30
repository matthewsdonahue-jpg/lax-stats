// Team themes. To add a team, copy an entry and change the colors.
// bg/surface/text are the app chrome; primary is the main team color,
// accent is the highlight (buttons, numbers), onPrimary/onAccent are the
// text colors that sit on top of them.

export const THEMES = [
  {
    id: 'maddogs-utah',
    name: 'Mad Dogs Utah',
    club: 'Mad Dogs',          // teams in this club get this theme automatically
    mascot: 'MD',
    colors: {                  // black, Carolina blue and white
      bg: '#0a0a0a',
      surface: '#161618',
      surface2: '#212125',
      border: '#2d2d34',
      text: '#ffffff',
      muted: '#a3a3ad',
      primary: '#000000',
      onPrimary: '#ffffff',
      accent: '#4b9cd3',
      onAccent: '#000000',
      danger: '#f87171',
      success: '#4ade80',
    },
  },
  {
    id: 'classic-light',
    name: 'Classic Light',
    mascot: 'LAX',
    colors: {
      bg: '#f4f5f7',
      surface: '#ffffff',
      surface2: '#eef0f3',
      border: '#dde1e6',
      text: '#111827',
      muted: '#6b7280',
      primary: '#1d4ed8',
      onPrimary: '#ffffff',
      accent: '#1d4ed8',
      onAccent: '#ffffff',
      danger: '#dc2626',
      success: '#16a34a',
    },
  },
  {
    id: 'navy-orange',
    name: 'Navy & Orange',
    mascot: 'LAX',
    colors: {
      bg: '#0a1628',
      surface: '#12233d',
      surface2: '#1a2f4f',
      border: '#26406a',
      text: '#f1f5f9',
      muted: '#94a3b8',
      primary: '#0a1628',
      onPrimary: '#fb923c',
      accent: '#f97316',
      onAccent: '#0a1628',
      danger: '#f87171',
      success: '#4ade80',
    },
  },
  {
    id: 'red-white',
    name: 'Red & White',
    mascot: 'LAX',
    colors: {
      bg: '#fafafa',
      surface: '#ffffff',
      surface2: '#f3f1f1',
      border: '#e7dede',
      text: '#1c1917',
      muted: '#78716c',
      primary: '#b91c1c',
      onPrimary: '#ffffff',
      accent: '#b91c1c',
      onAccent: '#ffffff',
      danger: '#b91c1c',
      success: '#15803d',
    },
  },
];

// team: { themeId, customTheme }
export function resolveTheme(team) {
  const base = THEMES.find(t => t.id === team.themeId) || THEMES[0];
  if (team.themeId === 'custom' && team.customTheme) {
    return { ...THEMES[0], ...team.customTheme, id: 'custom', name: 'Custom',
      colors: { ...THEMES[0].colors, ...(team.customTheme.colors || {}) } };
  }
  return base;
}

export function applyTheme(theme) {
  const root = document.documentElement;
  Object.entries(theme.colors).forEach(([k, v]) => {
    root.style.setProperty('--' + k.replace(/[A-Z]/g, m => '-' + m.toLowerCase()), v);
  });
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme.colors.primary);
  // Light vs dark chrome for native controls (date pickers, etc.)
  root.style.colorScheme = isLight(theme.colors.bg) ? 'light' : 'dark';
}

function isLight(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150;
}
