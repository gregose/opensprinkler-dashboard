# OpenSprinkler Dashboard for Home Assistant

A clean, real-time YAML-mode Lovelace dashboard for monitoring and manually controlling an [OpenSprinkler](https://opensprinkler.com/) irrigation system via the [`vinteo/hass-opensprinkler`](https://github.com/vinteo/hass-opensprinkler) integration.

It adapts to your system automatically — zones, programs, schedules, and station count are all read from your entities at runtime, so there's nothing per-install to hand-edit.

| Now | Manual |
|:---:|:------:|
| ![Now tab — status, running countdown, queue, next runs](images/now-dashboard.png) | ![Manual tab — programs and zones](images/manual-run.png) |

## Features

- **Now tab** — live status chips, Stop-All / Pause, a smooth per-second running countdown with a depleting bar, the upcoming queue with scheduled times, and the next few program runs (computed from each program's schedule).
- **Manual tab** — run any program once (with zone count + total runtime), and a zone grid: tap to add to the queue for a chosen duration, hold to stop everything and run just that zone. Haptic + a toast confirm each add.
- **Programs tab** — see and edit every watering program: schedule type, days, start time (fixed, or an offset from sunrise/sunset), minutes per zone, weather adjustment, odd/even limit, date range and name. Only the settings that apply to the program's schedule type are shown. Changes are written to the controller immediately.
- **Logs tab** — 7-day zone activity graph + run logbook.
- Pause shows its auto-resume time; paused state is reflected throughout.

The real-time pieces are custom cards (`www/opensprinkler-dashboard.js`) that tick client-side, so the countdown is smooth regardless of the integration's poll rate.

## Requirements

- Home Assistant with the **`vinteo/hass-opensprinkler`** integration set up.
- Frontend resources (install via HACS or manually register each as a resource):
  - [Mushroom](https://github.com/piitaya/lovelace-mushroom)
  - [button-card](https://github.com/custom-cards/button-card)
  - [auto-entities](https://github.com/thomasloven/lovelace-auto-entities)

## Installation

Clone the repo somewhere in your Home Assistant `config/` directory

1. **Clone** (example: `config/opensprinkler-dashboard/`):

   ```bash
   cd /config
   git clone https://github.com/gregose/opensprinkler-dashboard.git
   ```

2. **Copy the card JS into `www/`** (the only file served to the browser):

   ```bash
   cp opensprinkler-dashboard/www/opensprinkler-dashboard.js www/
   ```
   Re-copy this after a `git pull` when the card changes.

3. **Add to `configuration.yaml`** (merge into your existing keys):

   ```yaml
   homeassistant:
     packages:
       opensprinkler_scripts: !include opensprinkler-dashboard/packages/opensprinkler_scripts.yaml

   # Manual-run duration used by the zone tap/hold actions
   input_number:
     opensprinkler_manual_duration:
       name: OpenSprinkler Manual Run Duration
       min: 1
       max: 60
       step: 1
       unit_of_measurement: min

   lovelace:
     dashboards:
       opensprinkler:
         mode: yaml
         title: OpenSprinkler
         icon: mdi:sprinkler
         show_in_sidebar: true
         filename: opensprinkler-dashboard/dashboards/opensprinkler.yaml
   ```

4. **Register the card resource** — Settings → Dashboards → ⋮ (top-right) → Resources → Add:
   - **URL:** `/local/opensprinkler-dashboard.js?v=1`
   - **Type:** JavaScript Module

   Bump `?v=` whenever you replace the JS, to bypass the browser cache. (If your main dashboard runs in full YAML mode, you can instead add it under `lovelace: resources:` in `configuration.yaml`.)

5. **Restart Home Assistant**, then hard-reload the browser.

## Notes

- **Station count** — the cards scan up to 24 stations (master + 2 expanders) and skip any that don't exist, so no editing is needed for smaller systems. For more than 24, raise `OS_STATIONS` in `www/opensprinkler-dashboard.js`.
- **Pause** is a fixed 1 hour (`pause_duration: 3600` on the Pause button in the dashboard) — change it there if you prefer a different default.
- **Next-run** for sunrise/sunset-scheduled programs is approximated from today's resolved start time (drifts ~1 min/day); fixed times are exact.
- **Weekday buttons** (Programs tab) need the integration's `switch.<program>_monday_enabled` … `_sunday_enabled` entities, which are disabled by default. Enable them under Settings → Devices & services → Entities (show disabled entities). Without them the days are shown but can't be changed.
- **Changing a program's schedule type** — the controller reuses the same stored day values for every type, so check the days afterwards.
- `docs/ENTITIES.md` documents the integration's entity naming; the specific program prefix shown there is just an example — the dashboard derives it.

## Repository layout

```
dashboards/opensprinkler.yaml         the Lovelace dashboard
www/opensprinkler-dashboard.js            custom cards (status/running/queue/next/programs/toast)
packages/opensprinkler_scripts.yaml   run-station helper scripts
docs/ENTITIES.md                      entity reference
CLAUDE.md                             architecture & gotchas for contributors
```

## Credits & license

Built on [`vinteo/hass-opensprinkler`](https://github.com/vinteo/hass-opensprinkler), Mushroom, button-card, and auto-entities. MIT licensed — see [LICENSE](LICENSE).
