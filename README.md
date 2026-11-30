# Lax Stats

An iPhone-friendly web app for tracking one lacrosse player's stats (or a few
players'). It installs to the Home Screen and runs full screen, like a regular app.

- **Live tracking** with large +/− buttons for goals, assists, faceoff wins and losses, and ground balls (shots, saves, caused turnovers and more can be turned on in Settings), plus a scoreboard, undo and notes. The screen stays awake during a game where the device supports it.
- **Schedule import** from SportsEngine **Tourney Machine**: paste a team, division or tournament link. A "Refresh" button picks up time, field and score changes later and never touches your stats.
- **Excel export** (.xlsx) with Game Log, Season Totals, By Tournament and Schedule sheets. On iPhone it opens the share sheet, so you can Save to Files, AirDrop or Mail the file.
- **Players and teams**: on first launch, "Who are you tracking?" asks for the player's name, number and position, then club and grad year (for example **Mad Dogs 2032**). Tap the player name in the top bar to switch players or add one. Each team has its own schedule and stats, so siblings in different grad years stay separate.
- **Themes**: Mad Dogs Utah (black, Carolina blue and white), several presets, or custom colors. You can also upload a logo. Colors and logo apply to every team in a club.
- **Works offline.** Data stays on the phone, and you can back up and restore it as a JSON file.

No build step and no dependencies: plain HTML, CSS and JavaScript modules.

## Deploy on Netlify (auto-deploys from GitHub)

The schedule import needs the small proxy in `netlify/functions/tm.mjs`, because
browsers can't read tourneymachine.com directly. Netlify serves it at `/api/tm`.

1. In Netlify, choose **Add new site → Import an existing project → GitHub**, then pick `lax-stats`.
2. Leave the build command empty. `netlify.toml` already sets the publish directory (`.`) and the functions folder. Click **Deploy**.
3. Optionally, under **Site configuration → Change site name**, set it to something like `maddogs-lax-stats`.
4. Open the site in **Safari** on the iPhone, tap **Share**, then **Add to Home Screen**.

Every `git push` to `main` redeploys automatically in about 30 seconds.

To host somewhere without serverless functions (GitHub Pages, for example), deploy
`cloudflare-worker.js` as a free Cloudflare Worker and paste its URL into
**Settings → Schedule proxy**, for example `https://lax-proxy.yourname.workers.dev/?url=`.

## Team sharing (several parents, one export)

Parents can share a team so everyone tracks their own player on the same schedule,
and any parent's Excel export includes the whole team.

- **Settings → Share** creates a team code (like `MD32-8HPRDV`). **Send code to a parent** texts a join link.
- Other parents tap the link (or use **Settings → Join a team**), enter their name, and pick or add their player.
- One phone tracks each player per game. On other phones that player shows read-only with a **Take over** button.
- Taps are saved on the phone first and sent when there's signal, so it works with no reception at the field.

### Family watch link (live scores from home)

**Settings → Send watch link** shares a view-only scoreboard (`#/watch/<code>`) for grandparents and
friends. It shows today's games with LIVE / Final labels, the score, who scored and when, plus the
upcoming schedule, and it refreshes about every 10 seconds. The watch code is separate from the team
code and can't change anything. In the tracker, games show **LIVE** from 10 minutes before the start
until 100 minutes after, or until someone taps **Mark final**.

### Setup (one time)

1. Create a Supabase project (the free plan is fine).
2. In the Supabase **SQL Editor**, run the files in `supabase/migrations/` in order.
3. Put the project URL and publishable key in `js/config.js` and push. Both are meant to be public:
   the tables are locked, and the app can only reach a team through functions that require its code.
4. `netlify/functions/keepalive.mjs` runs daily on Netlify and makes one tiny query, so the free
   project never pauses for inactivity.

## Run locally

```
python3 -m http.server 8000     # then open http://localhost:8000
```

(The Tourney Machine import needs the proxy, so use `netlify dev` to test it locally.)

## Adding a team theme

Edit `js/themes.js`: copy the `maddogs-utah` entry and change `id`, `name`,
`club` (any team in that club gets the theme automatically), `mascot` (the 2–3
letters on the badge) and the colors. The home
screen icons are in `icons/` (the PNGs). The Mad Dogs logos are `icons/maddogs-mark.png` (Utah "Dogs" mark)
and `icons/maddogs-logo.webp` (with lettering); a theme's `logo`/`fullLogo` apply to teams in its `club`.

## Tournament logos

Put the image in `icons/tournaments/` and add a line to `js/tournaments.js` (matched by Tourney Machine
tournament ID or by name). It shows on the games list, the game screen and the watch page.

## Updating the app

After you change any file, bump `VERSION` in `sw.js`. Installed copies then
pick up the new version the next time they open (possibly on the second launch).

## Files

| File | Purpose |
|---|---|
| `index.html`, `css/app.css` | App shell and styles |
| `js/app.js` | Screens: Games, Game tracker, Stats, Import, Settings |
| `js/store.js` | Data model and on-device storage |
| `js/tm-import.js` | Tourney Machine page parser |
| `js/export.js`, `js/xlsx.js` | Excel workbook and a dependency-free .xlsx writer |
| `js/themes.js` | Team color themes |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline support and Home Screen install |
| `js/sync.js`, `js/config.js` | Team sharing: offline-first sync with Supabase |
| `supabase/migrations/` | Database tables and functions for team sharing |
| `netlify/functions/keepalive.mjs` | Daily query that keeps the free Supabase project awake |
| `netlify/functions/tm.mjs`, `netlify.toml` | Netlify function proxy at `/api/tm` (tourneymachine.com only) |
| `cloudflare-worker.js` | Optional alternative proxy |

## Notes

- Data is stored per device. The Home Screen app and Safari keep **separate** storage, so record stats in the installed app and use Backup to move data between devices.
- The Tourney Machine parser reads the page layout rather than an official API. If SportsEngine changes their pages, the import may need adjusting. Manual game entry always works.
