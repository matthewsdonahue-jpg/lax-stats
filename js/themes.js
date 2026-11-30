// Team themes. To add a team, copy an entry and change the colors.
// bg/surface/text are the app chrome; primary is the main team color,
// accent is the highlight (buttons, numbers), onPrimary/onAccent are the
// text colors that sit on top of them.

export const THEMES = [
  {
    id: 'maddogs-utah',
    name: 'Mad Dogs Utah',
    teamName: 'Mad Dogs Utah',
    mascot: 'MD',
    colors: {
      bg: '#0b0b0c',
      surface: '#17171a',
      surface2: '#222227',
      border: '#2e2e35',
      text: '#f5f5f4',
      muted: '#a1a1aa',
      primary: '#111111',
      onPrimary: '#f2b705',
      accent: '#f2b705',
      onAccent: '#111111',
      danger: '#ef4444',
      success: '#22c55e',
    },
  },
  {
    id: 'classic-light',
    name: 'Classic Light',
    teamName: 'My Team',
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
    teamName: 'My Team',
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
    teamName: 'My Team',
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

export function resolveTheme(settings) {
  const base = THEMES.find(t => t.id === settings.themeId) || THEMES[0];
  if (settings.themeId === 'custom' && settings.customTheme) {
    return { ...THEMES[0], ...settings.customTheme, id: 'custom', name: 'Custom',
      colors: { ...THEMES[0].colors, ...(settings.customTheme.colors || {}) } };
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
