# CLAUDE.md — OpenSprinkler Dashboard

Context for future work on this repo (AI agents and human contributors). See `README.md` for install and `docs/ENTITIES.md` for the full entity map.

## What this is

A real-time, YAML-mode Home Assistant Lovelace dashboard for an OpenSprinkler system via the `vinteo/hass-opensprinkler` integration. It's generic: zones, programs, schedules, and station count are read from entities at runtime — no per-install hardcoding.

## Architecture

- **`dashboards/opensprinkler.yaml`** — four tabs (Now / Manual / Programs / Logs). Uses Mushroom, button-card, auto-entities, and the custom cards below.
- **`www/opensprinkler-dashboard.js`** — six custom elements: `osd-status-card`, `-running-card`, `-queue-card`, `-next-card`, `-programs-card` (native entity rows via `loadCardHelpers()`), and the invisible `-toast-watcher`. Rendering is deliberately **client-side**: the integration polls ~5s, and neither timer-bar-card (can't template names; shows a raw "On" at completion) nor button-card (no per-second client ticker) could do a smooth countdown with clean names. The running card ticks via `setInterval`.
- **`packages/opensprinkler_scripts.yaml`** — `run_station` / `clear_and_run_station`. They pass `queue_option: append` so a manual run queues even while a program is running.
- **Helper** — `input_number.opensprinkler_manual_duration` (the manual-run duration).

## Non-obvious entity facts (hard-won — don't re-derive)

- `number.<prog>_starting_in_days` = **days0 = weekday bitmask** for weekly programs (bit0=Mon … bit6=Sun), *not* days-until-run. `number.<prog>_interval_days` = days1. Interval match: `(calendarDayNumber % days1) == days0`, where `calendarDayNumber = Date.UTC(y,m,d)/86400000` (matches the firmware's local day count).
- `select.<prog>_type` = Weekly/Interval; `select.<prog>_restrictions` = None / Odd Days Only / Even Days Only; `time.<prog>_start_time` = resolved start-of-day (exact for Midnight offset; for Sunrise/Sunset it's today's resolved value, drifting ~1 min/day for future dates).
- Both `binary_sensor.*_station_running` **and** `sensor.*_station_status` carry `start_time`/`end_time` **even while a station is only queued** (future start). So: queued = `start_time` in the future; running = `start <= now < end`; idle = no `start_time`.
- `sensor.opensprinkler_last_run` attrs: `last_run_station` (0-based → `S{n+1}`), `last_run_program` (99 = manual, else program index), `last_run_duration` (seconds).
- Pause button uses `pause_duration: 3600` (1 h) → OpenSprinkler shifts all queue times +1 h; `sensor.opensprinkler_pause_end_time` gives the auto-resume time.
- A plain manual `run_station` (`/cm`) is rejected when the station is already queued; `queue_option: append` routes through the run-once queue so it works mid-program.

## Gotchas

- **Cache-bust the JS.** Register the resource as `/local/opensprinkler-dashboard.js?v=N` and bump `N` on every change. Otherwise a new custom element shows "Configuration error" (HA calls `setConfig` on an undefined element from the stale cached module).
- **HA does not follow symlinks in `www` / `/local`** (aiohttp 404s them). Only files physically under `config/www` are served at `/local`. Don't clone the whole repo into `www` — that serves dashboard/packages/`.git` unauthenticated.
- **Never put entity-provided names into `innerHTML`** (zone/program names are attacker-settable → stored XSS). Use the `osFillRows()` / `textContent` helpers. All `innerHTML` assignments in the JS must stay static templates.
- **HA conditional cards reject `condition: template`** on some cores → use simple `entity`/`state` conditions, or self-hiding custom cards.
- **Lovelace only updates the active view's cards.** Logic that must run regardless of tab needs an instance on each tab (that's why `-toast-watcher` is placed on Now and Manual).
- **Toasts:** firing `hass-notification` from a deep card didn't paint reliably (only on page change), so `osToast()` renders its own element into `document.body`.

## Dev / validation

- `node --check www/opensprinkler-dashboard.js`
- `python3 -c "import yaml; yaml.safe_load(open('dashboards/opensprinkler.yaml'))"` (and each file in `packages/`)
- Station count: `OS_STATIONS` (24) in the JS with guarded loops; the zone grid and Logs tab use auto-entities, so they adapt automatically.

## Conventions

- Keep it generic — read zones/programs/schedules at runtime; no install-specific values in committed files.
- No secrets, screenshots-with-location, or property images in git (see `.gitignore`). Curated README screenshots live in `images/`.
