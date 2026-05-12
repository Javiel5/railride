# RailRide

A Progressive Web App for Tri-Rail commuters traveling between MIA Airport and Delray Beach stations.

## Features

- **Live schedule** — next 3 trains with per-second countdown, fetched from Tri-Rail's GTFS data and cached locally for 7 days
- **Leave By timer** — configurable walk-buffer so you know when to leave home, not just when the train departs
- **Scheduled push alerts** — one POST to ntfy.sh on trip start delivers your "gather your things" alert at the right time, even with your phone screen off on iOS
- **Rain / Onewheel warning** — checks Open-Meteo for both stations and banners you when rain exceeds your threshold
- **Leaflet map** — shows the Tri-Rail route, station markers, and your live GPS position when a trip is active
- **Zero backend** — fully static, deployable to GitHub Pages with no API keys required

---

## Deploy to GitHub Pages (5 minutes)

1. **Fork** this repo on GitHub
2. Go to **Settings → Pages** and set Source to **GitHub Actions**
3. Push any commit to `main` — the Actions workflow builds and deploys automatically
4. Your app will be live at `https://<your-username>.github.io/<repo-name>/`

> No environment variables or secrets are needed.

---

## Local development

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

---

## Set up ntfy push notifications

ntfy delivers alerts to your phone without any backend — just a topic name you choose.

1. Install the free **ntfy** app from the [iOS App Store](https://apps.apple.com/app/ntfy/id1625396347) or [Google Play](https://play.google.com/store/apps/details?id=io.heckel.ntfy)
2. Open the app → tap **Subscribe** → enter your topic name (e.g. `railride-miguel-xk7p2`)
   - Pick something long and random so nobody else can send to it
3. Open RailRide → tap **⚙️ Settings** → enter the same topic name
4. Tap **Test Notification** to confirm the pipeline works
5. When you tap **Start Trip**, RailRide schedules a future delivery via ntfy's server — you'll get a lock-screen alert even if the app is fully closed and your phone is asleep

### Notification types

| Trigger | Timing |
|---------|--------|
| Rain warning | Immediately on page load if rain % exceeds your threshold |
| Leave By alert | 2 min before your leave-by time (fires client-side when app is open) |
| Approach / gather alert | `scheduled arrival − alert interval` (server-scheduled, works offline) |

---

## Settings

All settings are stored in your browser's `localStorage` — nothing leaves your device except the ntfy POST.

| Setting | Default | Range |
|---------|---------|-------|
| ntfy topic | *(blank)* | — |
| Walk buffer to station | 10 min | 5–20 min |
| Alert before arrival | 5 min | 3–8 min |
| Rain warning threshold | 35% | 10–80% |

---

## Data sources (all free, no API keys)

| Source | What it provides |
|--------|-----------------|
| [Tri-Rail GTFS](http://www.tri-rail.com/GTDF/Current/google_transit.zip) | Static schedule (cached 7 days) |
| [Open-Meteo](https://open-meteo.com) | Hourly precipitation probability |
| [ntfy.sh](https://ntfy.sh) | Push notifications with scheduled delivery |
| [OpenStreetMap](https://openstreetmap.org) | Map tiles (via Leaflet) |

---

## Tech stack

- **Vite** — build tool, zero-config, GitHub Pages compatible
- **Vanilla JS (ESM)** — no framework overhead
- **JSZip** — client-side GTFS zip parsing
- **Leaflet** — interactive map
- **Service Worker** — app shell caching for offline use
- **localStorage** — schedule cache + settings

---

## CORS note

Tri-Rail's GTFS URL is HTTP. When served from GitHub Pages (HTTPS), the app automatically retries through two public CORS proxies (`corsproxy.io` and `allorigins.win`) before falling back to any cached schedule in localStorage.
