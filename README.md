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

## Deploy (about 5 minutes, free)

The schedule import needs the small proxy in `api/tm.js`, because browsers can't
read tourneymachine.com directly. **Vercel** runs that file automatically:

1. Put this folder in a GitHub repo.
2. Go to vercel.com, choose **Add New → Project**, and import the repo. Leave every setting at its default and click **Deploy**.
3. Open the URL Vercel gives you in **Safari** on the iPhone. Tap **Share**, then **Add to Home Screen**.

Other hosts (GitHub Pages, Netlify drag-and-drop, and so on) work for everything
except the schedule import. To get the import working there, deploy
`cloudflare-worker.js` as a free Cloudflare Worker and paste its URL into
**Settings → Schedule proxy**, for example `https://lax-proxy.yourname.workers.dev/?url=`.

## Run locally

```
python3 -m http.server 8000     # then open http://localhost:8000
```

(The Tourney Machine import needs the proxy, so use `vercel dev` to test it locally.)

## Adding a team theme

Edit `js/themes.js`: copy the `maddogs-utah` entry and change `id`, `name`,
`club` (any team in that club gets the theme automatically), `mascot` (the 2–3
letters on the badge) and the colors. The home
screen icon is in `icons/`. Replace `icon.svg` and the PNGs to rebrand it.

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
| `api/tm.js` | Vercel serverless proxy (tourneymachine.com only) |
| `cloudflare-worker.js` | Optional alternative proxy |

## Notes

- Data is stored per device. The Home Screen app and Safari keep **separate** storage, so record stats in the installed app and use Backup to move data between devices.
- The Tourney Machine parser reads the page layout rather than an official API. If SportsEngine changes their pages, the import may need adjusting. Manual game entry always works.
