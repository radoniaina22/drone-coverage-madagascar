# CLAUDE.md

Drone Coverage Madagascar: a static web app that shows which health centres (CSB1/CSB2) fall within the delivery radius of one or more drone ports (up to 8, each with its own radius), with optional local road routing (OSRM). The UI, README and every user-facing string are in **French**; keep it that way.

## Run & test

- No build step, no package.json, no dependencies to install. Plain ES modules served as static files.
- Serve: `python -m http.server 8000 --bind 127.0.0.1`, then open http://localhost:8000. Opening `index.html` from `file://` does not work (fetch + modules).
- Tests (Node's built-in runner, Node ≥ 22 for auto-discovery): `node --test` from the project root runs every `tests/*.test.mjs`.
  (`data.test.mjs` rebuilds the prepared data, ~8 s.)
- After changing any source file in `data/` (établissements, régions, districts): `node scripts\prepare-data.mjs`, and keep the regenerated `data/app/*` files with the sources.
- Road distances are pre-computed: the app never calls OSRM. After `prepare-data.mjs`, a chefs-lieux change or an OSRM rebuild, start the local OSRM Docker container on `127.0.0.1:5000` (commands in README) and run `node scriptsprepare-routes.mjs` (~90 s) to regenerate `data/app/routes.json`; `data.test.mjs` fails when it no longer matches its source hashes. Update the `NETWORK` constant in the script if the OSM extract changes.

## Repository & deployment

- Public GitHub repo: https://github.com/radoniaina22/drone-coverage-madagascar (branch `main`, account `radoniaina22`, published 2026-12-03). Everything committed here is public, including this file: never put private information (personal email, credentials, internal notes) in it.
- Live site: GitHub Pages, served from `main` at the repo root, on the custom domain https://coverage.qbox-logistic.org/ (set by the `CNAME` file at the root: keep it; the github.io address redirects there). Every push to `main` redeploys within a minute or so; check with `gh api repos/radoniaina22/drone-coverage-madagascar/pages --jq .status` (`built`).
- Keep every URL relative so the site works both on the custom domain and under the github.io `/drone-coverage-madagascar/` subpath (`data/app/csb.json`, `app.js`), never starting with `/`.
- `.nojekyll` at the root makes Pages serve the files as they are; keep it.
- No licence on purpose (all rights reserved, © 2026 Radoniaina Ratovondriaka): don't add a LICENSE file without the owner's say-so.
- Publishing the data (CSB coordinates, provided boundaries and chefs-lieux) was explicitly authorized by the owner. `data/app/*` must stay committed, since the live site needs it.
- `data/osrm/` (740 MB, some files over GitHub's 100 MB limit) is in `.gitignore`; it is regenerated locally (see README). Never commit it, or any other file over 100 MB.
- `.gitattributes` sets `data/** -text` so data files keep their exact bytes. Without it, CRLF conversion on Windows clones changes the source hashes: the study `data` fingerprint and `data.test.mjs` would break.
- The "Trajets" tab works on the live site: it reads the pre-computed `data/app/routes.json` (no routing server online). Regenerate and push it whenever its sources change.
- Git identity is set for this repo only: name `Radoniaina Ratovondriaka`, email = GitHub noreply address (`<id>+radoniaina22@users.noreply.github.com`), so no personal address appears in public commits.
- Run `node --test` before pushing.

## Files

| File | Role |
|---|---|
| `index.html` | Markup: boot screen, floating top bar, panel with 3 tabs (Zone / Établissements / Trajets), legend, empty `#print-report` container |
| `styles.css` | All styling: design tokens on `:root`, components, Leaflet skin, keyframes, responsive (bottom sheet ≤ 760px), `@media print` report styles at the end |
| `app.js` | UI controller: Leaflet map, drone ports (layers, draggable markers, port cards), results list, tabs, mobile sheet, search, route analysis, print + Excel export |
| `coverage.mjs` | Multi-port coverage model (pure, tested): `assessPoint` (covering / serving / nearest port), `summarizePorts`, port slots and `PORT_COLORS` (dark + light variants) |
| `about.mjs` | App name and copyright (`© 2026 Radoniaina Ratovondriaka`), reused by the report and the Excel export; the same text is hard-coded in `index.html` (meta tags, boot screen, panel footer) and in the `@page` footer of `styles.css` — keep them in sync |
| `study.mjs` | Study file format (pure, tested): `serializeStudy` / `parseStudy` (validation, French errors, slot reassignment), `dataFingerprint`, `studyFileName`, `localDate` |
| `workbook.mjs` | Builds the Excel sheets from the coverage state (pure, tested) |
| `geo.mjs` | Haversine distance, point-in-polygon boundary lookup (pure, tested) |
| `routes.mjs` | Chef-lieu parsing/alignment and OSRM batching (pure + fetch, used by the prepare script), `createRouteLookup` reading the pre-computed table in the app (tested) |
| `places.mjs` | Photon geocoder search (tested) |
| `report.mjs` | Builds the printable A4 study report DOM (SVG maps drawn from data, not tiles) |
| `xlsx.mjs` | Dependency-free .xlsx writer (store-only ZIP + SpreadsheetML), tested |
| `scripts/prepare-data.mjs` | Node script: pre-computes CSB region/district attribution on full boundaries → `data/app/csb.json`, and Douglas–Peucker-simplified boundaries with a `label` anchor per area → `data/app/{regions,districts}.geojson` |
| `scripts/prepare-routes.mjs` | Node script (needs local OSRM): road distance chef-lieu → every CSB → `data/app/routes.json`, one entry per row of `csb.json` (distance in metres or a status code), plus the origins used per district and the source hashes |
| `data/app/` | Generated startup data (~1.8 MB total). Never edit by hand; regenerate with the script |
| `data/` | Source GeoJSON inputs (some files are 10–30 MB) and prepared OSRM files — never rewrite or reformat them |

Keep business logic in the `.mjs` modules (testable in Node, no DOM) and DOM work in `app.js` / `report.mjs`.

## Conventions

- Vanilla JS, no framework, no bundler. External scripts only via CDN with SRI (Leaflet 1.9.4 from unpkg). Don't add npm dependencies; prefer small in-repo modules (as done for xlsx).
- Build DOM with the `element()` helper / `textContent`. Never inject data (CSB names, search results, file contents) through `innerHTML`.
- Numbers shown to users use French formatting (`toLocaleString('fr-FR')`, decimal comma via `formatKm`).
- Design system: dark "flight deck" theme. Tokens in `:root` (`--signal` lime accent, `--glass`, `--line`, `--ease-out`, `--ease-spring`, fonts Geist / Geist Mono / Instrument Serif). Reuse tokens instead of new hard-coded colours.
- Animations must stay disabled under `prefers-reduced-motion` (global rule at the end of the screen styles; JS checks `reducedMotion.matches`).
- Study files: format `drone-coverage-study`, `version` 1 (bump it and keep `parseStudy` backward compatible if the format changes). Saved/opened only as local `.json` files — no browser storage, no server. `applyStudy()` rebuilds everything through `createPort()` + a single `recompute()` with `studyReady = false`, so restoring does not mark the study dirty. `markDirty()` is called by `recompute()`, port renames, basemap and label changes, and the study-name field; an emptied study (no port, no exclusion, no name) is a new study. Route results are not saved. The file stores a `data` fingerprint of the source hashes in `data/app/csb.json` to warn when the data changed.
- Dates shown in file names use `localDate()` (local calendar day), never `toISOString().slice(0, 10)` which is UTC.
- District exclusion: `excludedDistricts` (a Set of district names) feeds `assessCsb()` in `coverage.mjs`. A CSB of an excluded district that is inside a radius gets `excluded: true`, empty `covering`/`serving`, and keeps the ports in `inRange`; it is never counted as covered (KPIs, port stats, list, routes, report, Excel). `exclusionSummary` holds the removed CSB per district. Exclusions survive port changes and are cleared by `resetAll()`.
- District labels: anchors come from `properties.label` in `data/app/districts.geojson` (pole of inaccessibility, computed by `labelPoint()` in the prepare script; a test checks each one lies inside its area). Labels are Leaflet divIcon markers in the `labels` pane, created/updated by `updateDistrictLabels()` (called from `applyHighlights()`), and `layoutLabels()` hides overlapping ones (largest districts first) after each update and zoom. Clicking a label toggles the exclusion.
- Drone ports: each port has a `slot` (0–7) that fixes its number, default name and colour; freed slots are reused. A CSB is covered if inside at least one radius and is **served** by the nearest covering port (not simply the nearest port); distances shown/exported are to the serving port. Keep this rule in `coverage.mjs` and reuse it everywhere (list, popup, report, Excel).
- Map overlay colours depend on the basemap: `document.body.dataset.basemap` is `map-dark` | `map-standard` | `map-satellite`. Port colours come from `PORT_COLORS[slot]` — `dark` variant on Nuit/Satellite, `light` (darker, readable on light tiles) on Plan and in print; port 1 is lime on dark and fuchsia on Plan. JS applies them (`stylePort`, `styleCsb`, `refreshColors()` on basemap change) via Leaflet styles and a `--c` CSS variable on radar / marker / ring elements. CSS overrides under `[data-basemap="map-standard"]` only handle labels and the legend; never override circle colours in CSS (CSS beats Leaflet's SVG attributes and would erase port colours).

## Performance (measured: idle map went from ~19 to ~50 fps, zoom from ~13 to ~34 fps)

- CSB dots are `circleMarker`s on a dedicated **Canvas** renderer (`csbRenderer`, `tolerance: 1` so clicks next to a dot still add a port). They have no DOM element: never style them with CSS classes. Their look comes only from `csbStyle()` (`CSB_STYLES[variant][state]` + port colour), hover from `hoverCsb()`. `styleCsb` only restyles when the state/basemap changes (`csb.styleKey`).
- Port circles live in their own pane (`port-zones`) with their own SVG renderer (`portRenderer`), never in the same layer as the CSB dots.
- No infinite CSS animation, `filter` or `drop-shadow` on map layers that cover large areas: an animated layer is repainted on every frame (the old marching-dash circles + drop-shadow repainted all 2 011 dots continuously). Prefer finite entrance animations (`ring-in`).
- Radar: only the selected port sweeps (`.radar.is-active`), the sweep is its own GPU layer (`will-change: transform`, no `overflow: hidden` parent), hidden above 2 400 px, and `body.map-moving` (set on `movestart`/`zoomstart`) pauses decorative animations while the map moves.
- Radius slider: `onSliderInput` coalesces events to one per frame and calls `recompute({ light: true })` (coverage, dot colours, KPIs, port cards only); the results list, highlights and labels (`renderAll`) follow 220 ms later or on `change`. Use `recompute()` (full) everywhere else.
- Glass blur is 14 px; district labels have no `backdrop-filter` (dozens of blurred labels over a moving map are expensive).
- Port cards are created once per port and updated in place (`updatePortCard`); don't rebuild the list on each recompute (it would reset the name input focus and replay entrance animations).

## Gotchas

- Startup loading is deliberately staged: boot waits only for `data/app/csb.json`; simplified boundaries load in the background (`applyHighlights()` re-applies colours once ready); the pre-computed `data/app/routes.json` is fetched only on the first "Afficher les trajets routiers". The 17 MB `districts-fournis.geojson` is never loaded by the app: the chef-lieu "outside its district" check (full-resolution polygons) is done once in `prepare-routes.mjs` and stored in `routes.json`. Don't move heavy files back onto the startup path, and don't use the simplified boundaries for any computation.

- Never set `position` on a Leaflet `divIcon` class (`.port-marker`, `.radar`, `.click-ripple`, `.search-marker`…). Leaflet relies on `.leaflet-marker-icon { position: absolute }`; a `position: relative` override makes markers stack in normal flow, so with several ports each marker drifts further down (22 px per port). Pseudo-elements are already anchored by the absolute positioning.
- Never animate or set `transform` on an element Leaflet positions itself (`.leaflet-popup`, `.leaflet-marker-icon`, `.leaflet-tooltip`, panes): Leaflet places them with an inline `transform: translate3d(…)`, and a CSS animation/transition on `transform` overrides it — the popup then jumps to the map's top-left corner. Animate the independent `translate` / `scale` / `rotate` properties (as `@keyframes popup-in` does), or animate a child element instead.
- A map click adds a port, except when it only closes an open popup (`popupOpen` / `popupClosedAt` guard in `init`). Keep that guard if you touch map click handling.
- CARTO basemaps now require an API key; the "Nuit" basemap uses Esri `Canvas/World_Dark_Gray_Base` + `Reference` instead (`maxNativeZoom: 16`).
- The panel floats over the map: use `visibleCenter()` / `mapPadding()` in `app.js` when flying or fitting bounds so targets are not hidden behind it (desktop: left panel; mobile: bottom sheet height in `--sheet-h`).
- `window.print()` blocks browser automation; to check the report, dispatch `beforeprint` and inject the `@media print` rules as a screen style instead.
- Excel export writes all covered CSB (the list filter is not applied). It was validated by opening in Excel; keep the worksheet element order (`dimension, sheetViews, sheetFormatPr, cols, sheetData, autoFilter`) or Excel will ask to repair the file.
- Data caveats (boundaries provenance, Antananarivo Renivohitra has no single chef-lieu, 11 chefs-lieux outside their district, flight distance ≠ operational validation) are documented in README and must remain visible in the UI, report and export.

## Privacy

- Search terms go to the public Photon service (warning shown in UI). CSB coordinates must only be sent to the **local** OSRM engine, never to a third-party service.
