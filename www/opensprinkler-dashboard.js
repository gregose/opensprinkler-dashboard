/*
 * OpenSprinkler dashboard cards
 * -----------------------------
 * Custom Lovelace cards that render client-side, so the running countdown ticks
 * smoothly every second (via setInterval) — like timer-bar-card — and the whole
 * activity section stays consistent/instant instead of lagging the poll.
 *
 *   custom:osd-status-card   — headline: active run ↔ last run
 *   custom:osd-running-card  — live running-station countdown + bar
 *   custom:osd-queue-card    — upcoming queued stations, aligned table
 *   custom:osd-next-card     — computed next scheduled program runs
 *   custom:osd-programs-card — view and edit every watering program
 *   custom:osd-toast-watcher — invisible; toasts "X added to queue"
 *
 * Install:
 *   1. Copy this file to  <config>/www/opensprinkler-dashboard.js
 *   2. Register the resource  /local/opensprinkler-dashboard.js?v=1  (type: module)
 *      Bump ?v=N whenever you update this file to bypass the browser cache.
 *   3. Hard-reload the dashboard (Ctrl/Cmd-Shift-R)
 *
 * Assumes vinteo/hass-opensprinkler entity naming:
 *   binary_sensor.opensprinkler_sNN_station_running  (attrs: start_time, end_time)
 *   sensor.opensprinkler_sNN_station_status          (attrs: start_time, end_time)
 *   switch.opensprinkler_sNN_station_enabled         (friendly_name → zone name)
 *   binary_sensor.opensprinkler_paused
 *   binary_sensor.<program>_program_running          (attr: name)
 *   sensor.opensprinkler_last_run                    (attrs: last_run_station,
 *                                                     last_run_program, last_run_duration)
 *
 * Local change: osd-next-card shows each run's total duration (sum of the
 * program's zone durations) as a fourth column.
 */

// Highest station number to scan. Missing stations are skipped, so leaving this
// at the OpenSprinkler max (24 = master + 2 expanders) works for any install.
// Raise it only if you run more than 24 stations.
const OS_STATIONS = 24;
const OS_IDLE_STATES = ["idle", "unknown", "unavailable"];

// Entity IDs differ per install (re-adding the integration gives "_2" suffixes
// or a device-name prefix), so resolve entities by the integration's own
// attributes instead of by name: stations carry opensprinkler_type "station" +
// a 0-based index; the controller switch carries opensprinkler_type
// "controller", and its id prefix/suffix locates paused / last_run /
// pause_end_time. Cached per hass.states object (replaced on every update).
let _osMapFor = null;
let _osMap = null;
function osMap(st) {
  if (st === _osMapFor && _osMap) return _osMap;
  const m = { station: {}, paused: null, lastRun: null, pauseEnd: null };
  let ctrl = null;
  Object.keys(st).forEach((id) => {
    const a = st[id].attributes || {};
    if (a.opensprinkler_type === "station" && typeof a.index === "number") {
      const dom = id.slice(0, id.indexOf("."));
      const key = dom === "sensor" ? "status" : dom === "binary_sensor" ? "running" : dom === "switch" ? "enabled" : null;
      if (key) (m.station[a.index] = m.station[a.index] || {})[key] = st[id];
    } else if (a.opensprinkler_type === "controller" && id.indexOf("switch.") === 0) {
      ctrl = id;
    }
  });
  const mm = ctrl ? ctrl.match(/^switch\.(.+)_enabled(_\d+)?$/) : null;
  const pre = mm ? mm[1] : "opensprinkler";
  const suf = mm && mm[2] ? mm[2] : "";
  const pick = (dom, name) => st[dom + "." + pre + "_" + name + suf] || st[dom + "." + pre + "_" + name] || st[dom + ".opensprinkler_" + name] || null;
  m.paused = pick("binary_sensor", "paused");
  m.lastRun = pick("sensor", "last_run");
  m.pauseEnd = pick("sensor", "pause_end_time");
  _osMapFor = st;
  _osMap = m;
  return m;
}

// Station entity by 1-based two-digit sid ("01") and kind: status | running | enabled.
function osSt(st, sid, kind) {
  const e = osMap(st).station[parseInt(sid, 10) - 1];
  return (e && e[kind]) || null;
}

function osPad(i) {
  return i < 10 ? "0" + i : "" + i;
}

// Two-digit zero-pad for clock seconds/minutes.
function osTwo(n) {
  return n < 10 ? "0" + n : "" + n;
}

function osZoneName(hass, sid) {
  const sw = osSt(hass.states, sid, "enabled");
  if (sw && sw.attributes && sw.attributes.name) return String(sw.attributes.name).trim() || "S" + sid;
  const fn = sw && sw.attributes ? sw.attributes.friendly_name : null;
  if (!fn) return "S" + sid;
  return (
    fn
      .replace(/^opensprinkler\s+/i, "")
      .replace(/\s+station\s+(enabled|running|status)$/i, "")
      .trim() || "S" + sid
  );
}

function osFmtTime(ms) {
  const d = new Date(ms);
  let h = d.getHours();
  const m = d.getMinutes();
  const ap = h < 12 ? "AM" : "PM";
  h = h % 12 || 12;
  return h + ":" + (m < 10 ? "0" + m : "" + m) + " " + ap;
}

function osFmtDayTime(ms) {
  const d = new Date(ms);
  const now = new Date();
  const yest = new Date(now.getTime() - 86400000);
  let day;
  if (d.toDateString() === now.toDateString()) day = "Today";
  else if (d.toDateString() === yest.toDateString()) day = "Yesterday";
  else day = d.getMonth() + 1 + "/" + d.getDate();
  return day + " " + osFmtTime(ms);
}

const OS_WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function osFmtFutureDay(dt, now) {
  const a = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const b = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  const diff = Math.round((b - a) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return OS_WD[dt.getDay()] + " " + (dt.getMonth() + 1) + "/" + dt.getDate();
}

// While paused, sensor.opensprinkler_pause_end_time gives the auto-resume time.
// Returns e.g. "resumes in 58m (11:17 PM)" or "" if not available. Lowercase so
// it reads naturally after a "·" separator in the status secondary.
function osPauseResumeText(hass) {
  const pe = osMap(hass.states).pauseEnd;
  if (!pe || OS_IDLE_STATES.indexOf(pe.state) !== -1) return "";
  const endMs = Date.parse(pe.state);
  if (!endMs) return "";
  const remMin = Math.round((endMs - Date.now()) / 60000);
  return remMin >= 1
    ? "resumes in " + remMin + "m (" + osFmtTime(endMs) + ")"
    : "resumes " + osFmtTime(endMs);
}

// Self-contained toast rendered into document.body. HA's own hass-notification
// toast only painted on a page change from a deep card, so we don't depend on
// it. Explicit colors (no CSS vars — this lives outside HA's shadow DOM).
function osToast(message) {
  try {
    let host = document.getElementById("os-toast-host");
    if (!host) {
      host = document.createElement("div");
      host.id = "os-toast-host";
      host.style.cssText =
        "position:fixed;left:0;right:0;bottom:24px;z-index:99999;display:flex;" +
        "flex-direction:column;align-items:center;gap:8px;pointer-events:none;";
      document.body.appendChild(host);
    }
    const t = document.createElement("div");
    t.textContent = message;
    t.style.cssText =
      "background:#2c2c2e;color:#fff;padding:10px 18px;border-radius:10px;" +
      "font:500 14px Roboto,system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35);" +
      "max-width:90vw;opacity:0;transform:translateY(12px);transition:opacity .2s ease,transform .2s ease;";
    host.appendChild(t);
    requestAnimationFrame(() => {
      t.style.opacity = "1";
      t.style.transform = "translateY(0)";
    });
    setTimeout(() => {
      t.style.opacity = "0";
      t.style.transform = "translateY(12px)";
      setTimeout(() => {
        if (t.parentNode) t.parentNode.removeChild(t);
      }, 250);
    }, 3000);
  } catch (e) {
    console.error("opensprinkler toast failed:", e);
  }
}

// Safely (re)populate a <tbody> from rows of cells using textContent. Entity
// names are untrusted (anyone who configures the controller sets them), so they
// must never be interpolated into innerHTML — this builds DOM nodes instead.
//   rows: Array<Array<{ text: string, cls?: string }>>
function osFillRows(tbody, rows) {
  tbody.textContent = "";
  rows.forEach((cells) => {
    const tr = document.createElement("tr");
    cells.forEach((c) => {
      const td = document.createElement("td");
      if (c.cls) td.className = c.cls;
      td.textContent = c.text;
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
}

// Render an error into a card element without putting the (possibly
// entity-derived) message through innerHTML.
function osErrorCard(el, label, err) {
  el.innerHTML =
    '<ha-card><div class="os-err" style="padding:12px 16px;' +
    'color:var(--error-color,#e53935);font-size:.8rem"></div></ha-card>';
  el.querySelector(".os-err").textContent =
    label + ": " + (err && err.message ? err.message : err);
}

// Detect stations newly entering the run/queue set and toast about them.
// `prev` is the previously-seen set (or null to seed silently). Returns the
// current set to store for next time. Must run on the ACTIVE view — Lovelace
// doesn't update cards on inactive tabs, which is why this lives in a watcher
// card placed on every tab rather than only in the Now-tab status card.
function osDetectQueueAdds(hass, prev) {
  const st = hass.states;
  const cur = {};
  for (let i = 1; i <= OS_STATIONS; i++) {
    const sid = osPad(i);
    const status = osSt(st, sid, "status");
    if (status && OS_IDLE_STATES.indexOf(status.state) === -1) cur[sid] = true;
  }
  if (!prev) return cur; // seed silently

  const added = [];
  Object.keys(cur).forEach((sid) => {
    if (!prev[sid]) added.push(sid);
  });
  if (added.length) {
    if (added.length >= 3) {
      let prog = "";
      Object.keys(st).forEach((eid) => {
        if (eid.indexOf("binary_sensor.") === 0 && /_program_running$/.test(eid) && st[eid].state === "on") {
          prog = (st[eid].attributes && st[eid].attributes.name) || prog;
        }
      });
      osToast(
        prog
          ? prog + " started · " + added.length + " zones queued"
          : added.length + " zones added to queue"
      );
    } else {
      added.sort().forEach((sid) => osToast(osZoneName(hass, sid) + " added to queue"));
    }
  }
  return cur;
}

// Replicates the firmware's check_day_match to compute a program's next run.
// Reads the schedule straight from the integration's entities:
//   select._type (Weekly/Interval), number._starting_in_days (days0 = weekday
//   bitmask bit0=Mon..bit6=Sun for weekly / remainder for interval),
//   number._interval_days (days1), select._restrictions (odd/even),
//   time._start_time (resolved start-of-day; exact for Midnight, ~1min/day
//   approximation for Sunrise/Sunset offsets). Validated against Program Preview.
function osProgramNextRuns(hass, p, now, count) {
  count = count || 3;
  const st = hass.states;
  const g = (id) => (st[id] ? st[id].state : undefined);
  const type = g("select." + p + "_type") || "Weekly";
  const days0 = parseInt(g("number." + p + "_starting_in_days"), 10) || 0;
  const days1 = parseInt(g("number." + p + "_interval_days"), 10) || 0;
  const restr = g("select." + p + "_restrictions") || "None";
  const tS = g("time." + p + "_start_time");
  // Skip entirely if the start time isn't a real HH:MM (e.g. 'unknown' during a
  // reload) rather than silently scheduling the program at midnight.
  if (!tS || tS.indexOf(":") < 0) return [];
  const tp = tS.split(":");
  const sh = parseInt(tp[0], 10) || 0;
  const sm = parseInt(tp[1], 10) || 0;

  const out = [];
  for (let off = 0; off <= 400 && out.length < count; off++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + off);
    let match = false;
    if (type === "Interval") {
      if (days1 > 0) {
        const epochDay = Math.floor(
          Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000
        );
        match = epochDay % days1 === days0;
      }
    } else {
      const osWd = (d.getDay() + 6) % 7; // JS Sun=0..Sat=6 → OS Mon=0..Sun=6
      match = (days0 & (1 << osWd)) !== 0;
    }
    if (!match) continue;
    const dom = d.getDate();
    if (restr === "Even Days Only" && dom % 2 !== 0) continue;
    if (
      restr === "Odd Days Only" &&
      (dom % 2 !== 1 || dom === 31 || (d.getMonth() === 1 && dom === 29))
    )
      continue;
    const run = new Date(d.getFullYear(), d.getMonth(), d.getDate(), sh, sm, 0, 0);
    if (off === 0 && run.getTime() <= now.getTime()) continue;
    out.push(run);
  }
  return out;
}

// Total run length of a program in minutes: the sum of its zone durations.
// A program's duration entities are matched by entity_id prefix (older
// entities, e.g. number.trees_*_station_duration) or by friendly name starting
// with the program name (newer entities, e.g. "Barn sprinkler controller West
// Garden North Lawn Station Duration"). Seconds/hours units are converted;
// unitless values are treated as minutes, matching the dashboard's tiles.
// Base durations only — the firmware's weather adjustment isn't applied.
function osProgramDurationMin(hass, p, name) {
  const st = hass.states;
  const pname = name ? name.toLowerCase() + " " : null;
  let total = 0;
  Object.keys(st).forEach((id) => {
    if (id.indexOf("number.") !== 0 || !/_station_duration(_\d+)?$/.test(id)) return;
    const a = st[id].attributes || {};
    const byId = id.indexOf("number." + p + "_") === 0;
    let byName = false;
    if (!byId && pname) {
      const fn = (a.friendly_name || "")
        .toLowerCase()
        .replace(/^(opensprinkler|barn sprinkler controller)\s+/, "");
      byName = fn.indexOf(pname) === 0;
    }
    if (!byId && !byName) return;
    let v = parseFloat(st[id].state) || 0;
    if (a.unit_of_measurement === "s") v = v / 60;
    else if (a.unit_of_measurement === "h") v = v * 60;
    if (v > 0) total += v;
  });
  return total;
}

// "~45m", "~1h 20m", "<1m"; "" when no zones have a duration.
function osFmtDur(mins) {
  if (!(mins > 0)) return "";
  if (mins < 1) return "<1m";
  const r = Math.round(mins);
  const h = Math.floor(r / 60);
  const m = r % 60;
  return "~" + (h > 0 ? h + "h" + (m > 0 ? " " + m + "m" : "") : m + "m");
}

// Scan all stations once; returns activity summary used by several cards.
function osScan(hass) {
  const st = hass.states;
  const now = Date.now();
  let anyActive = false;
  let count = 0;
  // A station reads "on" even while merely QUEUED (a future start_time), so the
  // truly-running one is whichever has already started (start <= now < end).
  // `running` tracks that; `onFallback` (earliest-start among all "on") covers
  // the brief post-resume window before the resumed zone's start settles, so we
  // never flash a lower-indexed queued zone in the running bar.
  let running = null;
  let onFallback = null;
  let earliestStart = null;
  for (let i = 1; i <= OS_STATIONS; i++) {
    const sid = osPad(i);
    const status = osSt(st, sid, "status");
    const bs = osSt(st, sid, "running");
    if (status && OS_IDLE_STATES.indexOf(status.state) === -1) {
      anyActive = true;
      count++;
    }
    if (bs && bs.state === "on") {
      const a = bs.attributes || {};
      const s = a.start_time ? Date.parse(a.start_time) : 0;
      const e = a.end_time ? Date.parse(a.end_time) : 0;
      if (!onFallback || (s || Infinity) < onFallback.start) {
        onFallback = { sid: sid, bs: bs, start: s || Infinity };
      }
      const started = s && s <= now && (!e || e > now);
      if (started && (!running || s < running.start)) {
        running = { sid: sid, bs: bs, start: s };
      }
      if (s && (earliestStart === null || s < earliestStart)) earliestStart = s;
    }
  }
  return { anyActive, count, running: running || onFallback, earliestStart };
}

/* ── Status headline: active run ↔ last run ──────────────────────────────── */
class OpenSprinklerStatusCard extends HTMLElement {
  setConfig(config) {
    this._config = config || {};
  }
  set hass(hass) {
    this._hass = hass;
    try {
      if (!this._built) this._build();
      this._update();
    } catch (err) {
      console.error("osd-status-card error:", err);
      osErrorCard(this, "status-card", err);
      this._built = false;
    }
  }
  _build() {
    this.innerHTML = `
      <style>
        .oss-row { display: flex; align-items: center; gap: 12px; padding: 12px 16px; }
        .oss-badge { width: 36px; height: 36px; border-radius: 50%; flex: none;
                     display: flex; align-items: center; justify-content: center; }
        .oss-badge ha-icon { --mdc-icon-size: 20px; width: 20px; height: 20px;
                             color: #fff; display: flex; align-items: center; justify-content: center; }
        .oss-info { flex: 1; min-width: 0; }
        .oss-primary { font-size: 1rem; font-weight: 700; color: var(--primary-text-color);
                       white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .oss-secondary { font-size: .85rem; color: var(--secondary-text-color);
                         white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      </style>
      <ha-card><div class="oss-row">
        <div class="oss-badge"><ha-icon></ha-icon></div>
        <div class="oss-info"><div class="oss-primary"></div><div class="oss-secondary"></div></div>
      </div></ha-card>`;
    this._badge = this.querySelector(".oss-badge");
    this._bicon = this.querySelector(".oss-badge ha-icon");
    this._primary = this.querySelector(".oss-primary");
    this._secondary = this.querySelector(".oss-secondary");
    this._built = true;
  }
  _update() {
    if (!this._hass) return;
    const st = this._hass.states;
    const scan = osScan(this._hass);

    const paused = osMap(st).paused;
    const isPaused = paused && paused.state === "on";

    let icon, color, primary, secondary;
    if (scan.anyActive) {
      // Same structure whether running or paused: primary = the run (program or
      // "Manual run"); secondary = "N zones active · started H:MM" or
      // "N zones paused · resumes in Nm (H:MM)". Only the icon/colour differ.
      let prog = "";
      Object.keys(st).forEach((eid) => {
        if (
          eid.indexOf("binary_sensor.") === 0 &&
          /_program_running$/.test(eid) &&
          st[eid].state === "on"
        ) {
          prog = (st[eid].attributes && st[eid].attributes.name) || prog;
        }
      });
      primary = prog || "Manual run";
      const n = scan.count;
      if (isPaused) {
        icon = "mdi:pause-circle";
        color = "var(--warning-color, #ffa726)";
        const resume = osPauseResumeText(this._hass);
        secondary =
          n + (n === 1 ? " zone paused" : " zones paused") + (resume ? "  ·  " + resume : "");
      } else {
        icon = "mdi:play-circle";
        color = "var(--success-color, #43a047)";
        secondary =
          n +
          (n === 1 ? " zone active" : " zones active") +
          (scan.earliestStart ? "  ·  started " + osFmtTime(scan.earliestStart) : "");
      }
    } else {
      const lr = osMap(st).lastRun;
      const la = lr && lr.attributes ? lr.attributes : {};
      const stn = (parseInt(la.last_run_station, 10) || 0) + 1;
      const stname = osZoneName(this._hass, osPad(stn));
      const pid = parseInt(la.last_run_program, 10);
      let progName = "Program " + (isNaN(pid) ? "?" : pid);
      if (isNaN(pid) || pid >= 90) {
        progName = "Manual";
      } else {
        Object.keys(st).forEach((eid) => {
          if (eid.indexOf("switch.") === 0 && /_program_enabled$/.test(eid) && st[eid].attributes) {
            const idx = parseInt(st[eid].attributes.index, 10);
            if (idx === pid || idx === pid - 1) progName = st[eid].attributes.name || progName;
          }
        });
      }
      const when =
        lr && OS_IDLE_STATES.indexOf(lr.state) === -1 ? osFmtDayTime(Date.parse(lr.state)) : "unknown";
      const d = parseInt(la.last_run_duration, 10) || 0;
      const dstr = d < 60 ? d + "s" : Math.floor(d / 60) + "m " + (d % 60) + "s";
      icon = "mdi:history";
      color = "var(--secondary-text-color, #9e9e9e)";
      primary = "Last run";
      secondary = progName + "  ·  " + stname + "  ·  " + when + "  ·  ran " + dstr;
    }

    this._badge.style.background = color;
    this._bicon.setAttribute("icon", icon);
    this._primary.textContent = primary;
    this._secondary.textContent = secondary;
  }
  getCardSize() {
    return 1;
  }
}

/* ── Running station: live countdown ─────────────────────────────────────── */
class OpenSprinklerRunningCard extends HTMLElement {
  setConfig(config) {
    this._config = config || {};
  }

  set hass(hass) {
    this._hass = hass;
    this._tick();
  }

  _tick() {
    try {
      if (!this._built) this._build();
      this._update();
    } catch (err) {
      console.error("osd-running-card error:", err);
      osErrorCard(this, "running-card", err);
      this._built = false;
    }
  }

  connectedCallback() {
    if (this._built) this._tick();
    // Client-side ticker — this is what makes the countdown smooth.
    this._timer = setInterval(() => this._tick(), 250);
  }

  disconnectedCallback() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  _build() {
    this.innerHTML = `
      <style>
        @keyframes osspin { to { transform: rotate(360deg); } }
        ha-card { overflow: hidden; }
        .os-run { display: flex; align-items: center; gap: 12px; padding: 12px 16px; }
        .os-ico { width: 22px; height: 22px; flex: none; color: var(--primary-color); }
        .os-spin { animation: osspin 1.6s linear infinite; }
        .os-mid { flex: 1; min-width: 0; }
        .os-name { font-size: .95rem; font-weight: 700; color: var(--primary-color);
                   white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .os-track { margin-top: 6px; height: 6px; background: var(--divider-color, #e0e0e0);
                    border-radius: 3px; overflow: hidden; }
        .os-fill { height: 100%; width: 0%; background: var(--primary-color);
                   transition: width .25s linear; }
        .os-time { font-size: .95rem; font-weight: 700; color: var(--primary-color);
                   min-width: 3.8em; text-align: right; font-variant-numeric: tabular-nums; }
        .os-msg { padding: 14px 16px; font-size: .9rem; color: var(--secondary-text-color);
                  font-style: italic; text-align: center; }
      </style>
      <ha-card><div class="os-body"></div></ha-card>`;
    this._body = this.querySelector(".os-body");
    this._mode = null; // "running" | "paused" | "msg" — DOM rebuilt only on change
    // Original run length per station (ms). Pause/resume re-bases start/end to the
    // remaining segment, so we remember the full total to keep the bar continuous.
    this._origTotals = {};
    this._built = true;
  }

  _update() {
    if (!this._hass || !this._body) return;
    const st = this._hass.states;
    const scan = osScan(this._hass);

    // Drop cached run totals for stations that have gone idle (run finished).
    // A station stays non-idle across a pause, so its total survives resume.
    for (const sid in this._origTotals) {
      const status = osSt(st, sid, "status");
      if (!status || OS_IDLE_STATES.indexOf(status.state) !== -1) delete this._origTotals[sid];
    }

    // Hide the whole card when nothing is active (idle timeline stays clean).
    this.style.display = scan.anyActive ? "" : "none";
    if (!scan.anyActive) {
      this._mode = null;
      return;
    }

    const paused = osMap(st).paused;
    if (paused && paused.state === "on") return this._renderPaused();
    if (!scan.running) return this._renderMsg("Starting next zone…");
    return this._renderRunning(scan.running);
  }

  // Live countdown. Builds its DOM once per mode, then only updates text/width.
  _renderRunning(running) {
    if (this._mode !== "running") {
      this._body.innerHTML =
        '<div class="os-run">' +
        '<ha-icon class="os-ico"></ha-icon>' +
        '<div class="os-mid"><div class="os-name"></div>' +
        '<div class="os-track"><div class="os-fill"></div></div></div>' +
        '<div class="os-time"></div></div>';
      this._runEls = {
        icon: this._body.querySelector(".os-ico"),
        name: this._body.querySelector(".os-name"),
        fill: this._body.querySelector(".os-fill"),
        time: this._body.querySelector(".os-time"),
      };
      this._mode = "running";
    }
    const a = running.bs.attributes || {};
    const startMs = a.start_time ? Date.parse(a.start_time) : 0;
    const endMs = a.end_time ? Date.parse(a.end_time) : 0;
    const curTotal = endMs > startMs ? endMs - startMs : 0;
    // Keep the largest total seen for this station while it's in play, so a
    // pause/resume (which shrinks end-start to the remaining time) doesn't reset
    // the bar — it stays anchored to the original run length.
    const prev = this._origTotals[running.sid];
    const totalMs = prev !== undefined && prev > curTotal ? prev : curTotal;
    this._origTotals[running.sid] = totalMs;
    const remMs = Math.max(0, endMs - Date.now());
    const pct = totalMs > 0 ? Math.max(0, Math.min(100, (remMs / totalMs) * 100)) : 0;
    const remSec = Math.floor(remMs / 1000);
    const done = endMs > 0 && remMs <= 0;
    const els = this._runEls;
    // Settled check when complete; spinning loader while running.
    if (done) {
      els.icon.setAttribute("icon", "mdi:check-circle");
      els.icon.classList.remove("os-spin");
      els.icon.style.color = "var(--success-color, #43a047)";
    } else {
      els.icon.setAttribute("icon", "mdi:loading");
      els.icon.classList.add("os-spin");
      els.icon.style.color = "var(--primary-color)";
    }
    els.name.textContent = osZoneName(this._hass, running.sid);
    els.fill.style.width = pct + "%";
    els.time.textContent = done
      ? "Complete"
      : Math.floor(remSec / 60) + ":" + osTwo(remSec % 60);
  }

  // Paused: a frozen copy of the running state — same layout (zone + progress
  // bar + time), coloured amber and stopped. The frozen zone is the one that
  // resumes first (earliest future start); its bar sits where it was paused,
  // using the cached original total. The headline shows the resume time + count.
  // The icon is the zone sprinkler (amber), not a pause symbol — the status
  // card already owns the pause icon, so this avoids two stacked pause circles.
  _renderPaused() {
    if (this._mode !== "paused") {
      this._body.innerHTML =
        '<div class="os-run">' +
        '<ha-icon class="os-ico" icon="mdi:sprinkler-variant" style="color:var(--warning-color)"></ha-icon>' +
        '<div class="os-mid"><div class="os-name" style="color:var(--warning-color)"></div>' +
        '<div class="os-track"><div class="os-fill" style="background:var(--warning-color)"></div></div></div>' +
        '<div class="os-time" style="color:var(--warning-color)"></div></div>';
      this._pausedEls = {
        name: this._body.querySelector(".os-name"),
        fill: this._body.querySelector(".os-fill"),
        time: this._body.querySelector(".os-time"),
      };
      this._mode = "paused";
    }
    // Find the frozen zone (earliest future start) and how far it got.
    const st = this._hass.states;
    const now = Date.now();
    let frozen = null;
    let best = Infinity;
    for (let i = 1; i <= OS_STATIONS; i++) {
      const sid = osPad(i);
      const status = osSt(st, sid, "status");
      if (!status || !status.attributes) continue;
      const s = status.attributes.start_time ? Date.parse(status.attributes.start_time) : 0;
      const e = status.attributes.end_time ? Date.parse(status.attributes.end_time) : 0;
      if (s > now && s < best) {
        best = s;
        frozen = { sid: sid, name: osZoneName(this._hass, sid), remMs: e > s ? e - s : 0 };
      }
    }
    if (!frozen) {
      this._pausedEls.name.textContent = "Paused";
      this._pausedEls.fill.style.width = "0%";
      this._pausedEls.time.textContent = "";
      return;
    }
    const remMs = frozen.remMs;
    const orig = this._origTotals[frozen.sid];
    const totalMs = orig !== undefined && orig > remMs ? orig : remMs;
    const pct = totalMs > 0 ? Math.max(0, Math.min(100, (remMs / totalMs) * 100)) : 0;
    const remSec = Math.floor(remMs / 1000);
    this._pausedEls.name.textContent = frozen.name;
    this._pausedEls.fill.style.width = pct + "%";
    this._pausedEls.time.textContent = Math.floor(remSec / 60) + ":" + osTwo(remSec % 60);
  }

  _renderMsg(text) {
    if (this._mode !== "msg") {
      this._body.innerHTML = '<div class="os-msg"></div>';
      this._msgEl = this._body.querySelector(".os-msg");
      this._mode = "msg";
    }
    this._msgEl.textContent = text;
  }

  getCardSize() {
    return 1;
  }
}

/* ── Queue: upcoming stations (future start_time), sorted, aligned table ──── */
class OpenSprinklerQueueCard extends HTMLElement {
  setConfig(config) {
    this._config = config || {};
  }

  set hass(hass) {
    this._hass = hass;
    try {
      this._update();
    } catch (err) {
      console.error("osd-queue-card error:", err);
      osErrorCard(this, "queue-card", err);
      this._built = false;
    }
  }

  _update() {
    if (!this._hass) return;
    const st = this._hass.states;
    const now = Date.now();

    const rows = [];
    for (let i = 1; i <= OS_STATIONS; i++) {
      const sid = osPad(i);
      const status = osSt(st, sid, "status");
      if (!status) continue;
      const a = status.attributes || {};
      const startMs = a.start_time ? Date.parse(a.start_time) : 0;
      const endMs = a.end_time ? Date.parse(a.end_time) : 0;
      if (startMs > now) {
        const mins = endMs > startMs ? Math.round((endMs - startMs) / 60000) : 0;
        rows.push({
          startMs: startMs,
          name: osZoneName(this._hass, sid),
          dur: mins < 1 ? "<1 min" : mins + " min",
        });
      }
    }
    rows.sort((x, y) => x.startMs - y.startMs);

    // While paused, the earliest upcoming station is the frozen one already
    // shown in the running tile as "Paused" — drop it here so it isn't listed
    // twice. (Unpaused, the active station has a past start and isn't here.)
    const paused = osMap(st).paused;
    if (paused && paused.state === "on" && rows.length) rows.shift();

    this.style.display = rows.length ? "" : "none";
    if (!rows.length) {
      this.innerHTML = "";
      this._built = false;
      return;
    }

    if (!this._built) {
      this.innerHTML = `
        <style>
          .osq-wrap { padding: 12px 16px; }
          .osq-head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
          .osq-head ha-icon { color: var(--warning-color, #f9a825); width: 22px; height: 22px; }
          .osq-title { font-weight: 700; font-size: 1rem; }
          table.osq { width: 100%; border-collapse: collapse; font-size: .9rem; }
          table.osq td { padding: 3px 0; vertical-align: baseline; }
          table.osq td.z { white-space: nowrap; color: var(--primary-text-color); }
          table.osq td.s { text-align: right; padding: 3px 14px; white-space: nowrap;
                           color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
          table.osq td.d { text-align: right; white-space: nowrap;
                           color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
        </style>
        <ha-card><div class="osq-wrap">
          <div class="osq-head"><ha-icon icon="mdi:tray-full"></ha-icon><span class="osq-title">Queue</span></div>
          <table class="osq"><tbody></tbody></table>
        </div></ha-card>`;
      this._tbody = this.querySelector("table.osq tbody");
      this._built = true;
    }

    osFillRows(
      this._tbody,
      rows.map((r) => [
        { text: r.name, cls: "z" },
        { text: osFmtTime(r.startMs), cls: "s" },
        { text: r.dur, cls: "d" },
      ])
    );
  }

  getCardSize() {
    return 2;
  }
}

/* ── Next scheduled: computed next run per enabled program ───────────────── */
// "Today" / "Yesterday" / "Sat" (within a week) / "12/14" for a past date.
function osFmtPastDay(dt, now) {
  const a = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const b = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  const diff = Math.round((a - b) / 86400000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return OS_WD[dt.getDay()];
  return dt.getMonth() + 1 + "/" + dt.getDate();
}

// Last-run tracker written by the "OpenSprinkler Zone Last Runs" trigger
// template sensor: attributes.runs = { "<station running entity_id>": {start, end} }.
// It survives recorder purges; recorder history fills in before it existed.
function osLastRunTracker(st) {
  const t = st["sensor.opensprinkler_zone_last_runs"];
  if (t && t.attributes && t.attributes.runs && typeof t.attributes.runs === "object") return t.attributes.runs;
  let found = null;
  Object.keys(st).forEach((id) => {
    if (found || id.indexOf("sensor.") !== 0) return;
    const r = st[id].attributes && st[id].attributes.runs;
    if (r && typeof r === "object" && Object.keys(r).some((k) => /_station_running(_\d+)?$/.test(k))) found = r;
  });
  return found || {};
}

class OpenSprinklerNextCard extends HTMLElement {
  setConfig(config) {
    this._config = config || {};
  }
  set hass(hass) {
    this._hass = hass;
    try {
      this._update();
    } catch (err) {
      console.error("osd-next-card error:", err);
      osErrorCard(this, "next-card", err);
      this._built = false;
    }
  }
  connectedCallback() {
    // Recompute each minute so the day/time rolls over and passed runs advance.
    this._timer = setInterval(() => this._update(), 60000);
    // Refresh last-run history every 15 min (also refetched when a program
    // starts or stops, see _update).
    this._histTimer = setInterval(() => this._fetchHistory(), 900000);
  }
  disconnectedCallback() {
    if (this._timer) clearInterval(this._timer);
    if (this._histTimer) clearInterval(this._histTimer);
    this._timer = null;
    this._histTimer = null;
  }
  // Last on-period per zone from recorder history (covers runs before the
  // tracker sensor existed; limited by the recorder's purge_keep_days).
  async _fetchHistory() {
    if (!this._hass || this._histBusy || !this._runIds || !this._runIds.length) return;
    this._histBusy = true;
    try {
      const days = (this._config && this._config.history_days) || 14;
      const res = await this._hass.callWS({
        type: "history/history_during_period",
        start_time: new Date(Date.now() - days * 86400000).toISOString(),
        entity_ids: this._runIds,
        minimal_response: true,
        no_attributes: true,
        significant_changes_only: false,
      });
      const t = (x) => (x.lc !== undefined ? x.lc : x.lu) * 1000;
      const minMs = this._minRunMs();
      const out = {};
      Object.keys(res || {}).forEach((eid) => {
        const list = res[eid] || [];
        // Newest completed on-period long enough to count as a real watering.
        for (let i = list.length - 2; i >= 0; i--) {
          if (list[i].s !== "on") continue;
          const start = t(list[i]);
          const end = t(list[i + 1]);
          if (end - start >= minMs) {
            out[eid] = { start: start, end: end };
            break;
          }
        }
      });
      this._hist = out;
      this._histAt = Date.now();
    } catch (err) {
      console.warn("osd-next-card: history fetch failed", err);
    } finally {
      this._histBusy = false;
    }
    this._update();
  }
  // Runs shorter than this (brief manual tests, a start cut off by a pause)
  // are ignored so the list shows the last real watering. Config:
  // min_run_minutes (default 2).
  _minRunMs() {
    const m = this._config && this._config.min_run_minutes;
    return (typeof m === "number" && m >= 0 ? m : 2) * 60000;
  }
  // Most recent run per zone: newest of the tracker sensor and history.
  _lastRuns() {
    const st = this._hass.states;
    const tracker = osLastRunTracker(st);
    const hist = this._hist || {};
    const minMs = this._minRunMs();
    return (this._programs || []).map((pr) => {
      const cands = [];
      const tr = tracker[pr.runId];
      if (tr && tr.start && tr.end) {
        const c = { start: Date.parse(tr.start), end: Date.parse(tr.end) };
        if (c.end - c.start >= minMs) cands.push(c);
      }
      if (hist[pr.runId]) cands.push(hist[pr.runId]);
      let best = null;
      cands.forEach((c) => {
        if (c.start && !isNaN(c.start) && (!best || c.start > best.start)) best = c;
      });
      const rs = st[pr.runId];
      const running = !!(rs && rs.state === "on");
      const since = running ? Date.parse(rs.last_changed) : null;
      return { name: pr.name, last: best, running: running, since: since };
    });
  }
  _update() {
    if (!this._hass) return;
    const st = this._hass.states;
    const now = new Date();

    // Enabled zones in station order, for the Last run list. A station's
    // binary "running" sensor is on only while it actually waters (queued
    // shows as "waiting" on the status sensor), so its on-periods are runs.
    const programs = [];
    const smap = osMap(st).station;
    Object.keys(smap)
      .map(Number)
      .sort((a, b) => a - b)
      .forEach((idx) => {
        const e = smap[idx];
        if (!e.running) return;
        if (e.enabled && e.enabled.state !== "on") return;
        const a = e.running.attributes || {};
        const nm = String(a.name || "").trim() || "S" + osPad(idx + 1);
        programs.push({ name: nm, runId: e.running.entity_id });
      });
    this._programs = programs;
    const ids = programs.map((x) => x.runId);
    const sig = programs.map((x) => x.runId + "=" + (st[x.runId] && st[x.runId].state)).join(",");
    if (ids.join(",") !== (this._runIds || []).join(",") || sig !== this._runSig) {
      this._runIds = ids;
      this._runSig = sig;
      this._fetchHistory();
    }

    const perProgram = (this._config && this._config.runs) || 3;
    let rows = [];
    Object.keys(st).forEach((eid) => {
      if (eid.indexOf("switch.") === 0 && /_program_enabled$/.test(eid) && st[eid].state === "on") {
        const p = eid.slice("switch.".length).replace(/_program_enabled$/, "");
        const nm = (st[eid].attributes && st[eid].attributes.name) || p.replace(/_/g, " ");
        // Same total for every run of a program, so compute it once.
        const dur = osFmtDur(osProgramDurationMin(this._hass, p, nm));
        osProgramNextRuns(this._hass, p, now, perProgram).forEach((dt) => {
          rows.push({ name: nm, dt: dt, dur: dur });
        });
      }
    });
    rows.sort((a, b) => a.dt - b.dt);
    // Cap the merged list so multiple programs don't produce a wall of rows.
    rows = rows.slice(0, (this._config && this._config.max_rows) || 6);

    const last = this._lastRuns();
    this.style.display = rows.length || last.length ? "" : "none";
    if (!rows.length && !last.length) {
      this.innerHTML = "";
      this._built = false;
      return;
    }

    if (!this._built) {
      this.innerHTML = `
        <style>
          .osn-wrap { padding: 12px 16px; }
          .osn-head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
          .osn-head ha-icon { color: var(--blue-color, #2196f3); width: 22px; height: 22px; }
          .osn-title { font-weight: 700; font-size: 1rem; }
          table.osn { width: 100%; border-collapse: collapse; font-size: .9rem; }
          table.osn td { padding: 3px 0; vertical-align: baseline; }
          table.osn td.z { white-space: nowrap; color: var(--primary-text-color); padding-right: 14px; }
          table.osn td.s { text-align: right; padding-right: 14px; white-space: nowrap;
                           color: var(--secondary-text-color); }
          table.osn td.d { text-align: right; white-space: nowrap;
                           color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
          table.osn td.u { text-align: right; padding-left: 14px; white-space: nowrap;
                           color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
          table.osn td.r { color: var(--success-color, #43a047); }
          table.osn td.n { color: var(--disabled-text-color); white-space: nowrap; }
          .osn-head2 { margin-top: 14px; }
          .osn-head2 ha-icon { color: var(--secondary-text-color); }
        </style>
        <ha-card><div class="osn-wrap">
          <div class="osn-head"><ha-icon icon="mdi:calendar-clock"></ha-icon><span class="osn-title">Scheduled</span></div>
          <table class="osn osn-next"><tbody></tbody></table>
          <div class="osn-head osn-head2"><ha-icon icon="mdi:history"></ha-icon><span class="osn-title">Last run</span></div>
          <table class="osn osn-last"><tbody></tbody></table>
        </div></ha-card>`;
      this._tbody = this.querySelector("table.osn-next tbody");
      this._tbodyLast = this.querySelector("table.osn-last tbody");
      this._built = true;
    }

    let prevName = null;
    osFillRows(
      this._tbody,
      rows.map((r) => {
        const showName = r.name !== prevName;
        prevName = r.name;
        return [
          { text: showName ? r.name : "", cls: "z" },
          { text: osFmtFutureDay(r.dt, now), cls: "s" },
          { text: osFmtTime(r.dt.getTime()), cls: "d" },
          { text: r.dur, cls: "u" },
        ];
      })
    );

    // Last run: one row per enabled zone; duration is the actual run length.
    const pending = !this._histAt;
    osFillRows(
      this._tbodyLast,
      last.map((r) => {
        if (r.running) {
          return [
            { text: r.name, cls: "z" },
            { text: "Running now", cls: "s r" },
            { text: r.since ? "since " + osFmtTime(r.since) : "", cls: "d" },
            { text: "", cls: "u" },
          ];
        }
        if (!r.last) {
          return [
            { text: r.name, cls: "z" },
            { text: pending ? "…" : "No run in last 5+ days", cls: "s n" },
            { text: "", cls: "d" },
            { text: "", cls: "u" },
          ];
        }
        const mins = r.last.end ? (r.last.end - r.last.start) / 60000 : 0;
        return [
          { text: r.name, cls: "z" },
          { text: osFmtPastDay(new Date(r.last.start), now), cls: "s" },
          { text: osFmtTime(r.last.start), cls: "d" },
          { text: osFmtDur(mins), cls: "u" },
        ];
      })
    );
  }
  getCardSize() {
    return 3;
  }
}

/* ── Programs: view and edit every watering program ──────────────────────── */
const OS_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

// Entity-id suffix → role, per domain. First match wins, so the bare "_type"
// comes after the longer "..._type" suffixes. Repeat / additional start-time
// entities are deliberately not mapped (not shown).
const OS_PROGRAM_ROLES = {
  switch: [
    ["_program_enabled", "enabled"],
    ["_program_use_weather", "weather"],
    ["_enable_date_range", "rangeOn"],
  ].concat(OS_DAYS.map((d) => ["_" + d + "_enabled", d])),
  select: [
    ["_additional_start_time_type", null],
    ["_start_time_offset_type", "startBase"],
    ["_time_offset_type", null],
    ["_restrictions", "restrictions"],
    ["_type", "type"],
  ],
  number: [
    ["_interval_days", "interval"],
    ["_starting_in_days", "startingIn"],
    ["_day_of_month", "dayOfMonth"],
    ["_start_time_offset", "offset"],
  ],
  time: [["_start_time", "start"]],
  date: [
    ["_single_run_start_date", "singleDate"],
    ["_date_range_from_date", "rangeFrom"],
    ["_date_range_to_date", "rangeTo"],
  ],
  text: [["_program_name", "name"]],
};

// All programs, in controller order: { index, name, ids: {role: entity_id},
// zones: [{ id, name }] }. Found by the integration's attributes, so entity-id
// prefixes don't matter. Zones disabled on the controller are left out unless
// the program still waters them.
function osPrograms(st) {
  const progs = {};
  const durations = [];
  Object.keys(st).forEach((id) => {
    const a = st[id].attributes || {};
    if (a.opensprinkler_type !== "program" || typeof a.index !== "number") return;
    const p = (progs[a.index] = progs[a.index] || { index: a.index, name: "", ids: {}, zones: [] });
    if (a.name) p.name = String(a.name).trim();
    const dom = id.slice(0, id.indexOf("."));
    const bare = id.replace(/_\d+$/, "");
    if (dom === "number" && bare.endsWith("_station_duration")) {
      durations.push([p, id]);
      return;
    }
    const role = (OS_PROGRAM_ROLES[dom] || []).find((r) => bare.endsWith(r[0]));
    if (role && role[1]) p.ids[role[1]] = id;
  });

  const smap = osMap(st).station;
  const stations = Object.keys(smap)
    .map(Number)
    .sort((x, y) => x - y)
    .filter((i) => smap[i].enabled)
    .map((i) => ({
      name: String(smap[i].enabled.attributes.name || "").trim().toLowerCase(),
      on: smap[i].enabled.state === "on",
    }));

  durations.forEach(([p, id]) => {
    const fn = String(st[id].attributes.friendly_name || id).replace(/\s+station\s+duration$/i, "");
    // "<device> <program> <zone>": take the "<device> <program>" part from the
    // program's enable switch, whose name has the same start.
    const en = p.ids.enabled && st[p.ids.enabled].attributes.friendly_name;
    const pre = en ? String(en).replace(/\s+program\s+enabled$/i, "") + " " : "";
    const name = (pre && fn.indexOf(pre) === 0 ? fn.slice(pre.length) : fn).trim();
    const pos = stations.findIndex((s) => s.name === name.toLowerCase());
    if (pos >= 0 && !stations[pos].on && !(parseFloat(st[id].state) > 0)) return;
    p.zones.push({ id: id, name: name, pos: pos < 0 ? stations.length : pos });
  });

  return Object.keys(progs)
    .map((k) => progs[k])
    .filter((p) => p.ids.enabled)
    .sort((x, y) => x.index - y.index)
    .map((p) => {
      p.zones.sort((x, y) => x.pos - y.pos);
      return p;
    });
}

// One line describing the schedule, e.g.
// "Every 3 days, next in 2 days · 30 min before sunrise (5:12 AM) · 45 min total".
function osProgramSummary(st, p) {
  const val = (role) => (p.ids[role] && st[p.ids[role]] ? st[p.ids[role]].state : "");
  const num = (role) => parseInt(val(role), 10) || 0;
  const parts = [];
  if (val("enabled") !== "on") parts.push("Disabled");

  const type = val("type");
  if (type === "Weekly") {
    // For weekly programs starting_in_days holds the weekday bitmask (bit 0 = Mon).
    const mask = num("startingIn");
    const days = OS_DAYS.filter((d, i) => mask & (1 << i)).map((d) => d[0].toUpperCase() + d.slice(1, 3));
    parts.push(days.join(", ") || "No days selected");
  } else if (type === "Interval") {
    const s = num("startingIn");
    const n = num("interval");
    parts.push(
      (n === 1 ? "Every day" : "Every " + n + " days") +
        ", next " + (s === 0 ? "today" : s === 1 ? "tomorrow" : "in " + s + " days")
    );
  } else if (type === "Monthly") {
    parts.push(num("dayOfMonth") ? "Monthly, day " + num("dayOfMonth") : "Monthly, last day");
  } else if (type === "Single-run") {
    parts.push("Once, on " + val("singleDate"));
  } else {
    parts.push("Schedule unavailable");
  }

  const t = val("start").split(":");
  if (t.length > 1) {
    const clock = osFmtTime(new Date(2000, 0, 1, parseInt(t[0], 10), parseInt(t[1], 10)).getTime());
    const base = val("startBase");
    if (base === "Sunrise" || base === "Sunset") {
      const o = num("offset");
      const rel = o ? Math.abs(o) + " min " + (o < 0 ? "before " : "after ") : "at ";
      parts.push(rel + base.toLowerCase() + " (" + clock + ")");
    } else {
      parts.push(clock);
    }
  }
  const total = p.zones.reduce((sum, z) => sum + (parseFloat(st[z.id].state) || 0), 0);
  parts.push(Math.round(total) + " min total");
  return parts.join("  ·  ");
}

// Rows for Home Assistant's own entities card, limited to the settings that
// apply to the current schedule type.
function osProgramRows(st, p) {
  const val = (role) => (p.ids[role] && st[p.ids[role]] ? st[p.ids[role]].state : "");
  const rows = (list) =>
    list.filter((r) => p.ids[r[0]] && st[p.ids[r[0]]]).map((r) => ({ entity: p.ids[r[0]], name: r[1] }));
  const zone = (z) => ({ entity: z.id, name: z.name });
  const type = val("type");
  const base = val("startBase");

  const schedule = [["enabled", "Program enabled"], ["type", "Schedule type"]];
  if (type === "Interval") {
    schedule.push(["interval", "Repeat every (days)"], ["startingIn", "Next run in (days, 0 = today)"]);
  } else if (type === "Monthly") {
    schedule.push(["dayOfMonth", "Day of month (0 = last day)"]);
  } else if (type === "Single-run") {
    schedule.push(["singleDate", "Run date"]);
  }
  schedule.push(["startBase", "Start time based on"]);
  // Setting the time entity rewrites the start as a fixed clock time, so for
  // sunrise/sunset programs offer the offset instead.
  if (base === "Sunrise" || base === "Sunset") schedule.push(["offset", "Offset (min, negative = before)"]);
  else schedule.push(["start", "Start time"]);

  const more = [
    ["weather", "Adjust for weather"],
    ["restrictions", "Odd/even day limit"],
    ["rangeOn", "Limit to date range"],
  ];
  if (val("rangeOn") === "on") more.push(["rangeFrom", "From"], ["rangeTo", "To"]);
  more.push(["name", "Program name"]);

  return {
    schedule: rows(schedule),
    weekly: type === "Weekly",
    active: p.zones.filter((z) => parseFloat(st[z.id].state) > 0).map(zone),
    zones: p.zones.map(zone),
    more: rows(more),
  };
}

class OpenSprinklerProgramsCard extends HTMLElement {
  setConfig(config) {
    this._config = config || {};
  }

  set hass(hass) {
    this._hass = hass;
    if (this._helpers) {
      this._safeUpdate();
    } else if (!this._loading) {
      // HA's own card factory: gives native, editable entity rows.
      this._loading = Promise.resolve()
        .then(() => window.loadCardHelpers())
        .then((h) => {
          this._helpers = h;
          this._safeUpdate();
        })
        .catch((err) => osErrorCard(this, "programs-card", err));
    }
  }

  _safeUpdate() {
    try {
      this._update();
    } catch (err) {
      console.error("osd-programs-card error:", err);
      osErrorCard(this, "programs-card", err);
      this._wrap = null;
    }
  }

  _update() {
    const st = this._hass.states;
    const programs = osPrograms(st);
    if (!this._wrap) {
      this.innerHTML = `
        <style>
          .osp-wrap { display: grid; gap: 16px; padding: 8px; align-items: start;
                      grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); }
          .osp-prog { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
          .osp-title { font-weight: 700; font-size: 1.2rem; color: var(--primary-text-color); }
          .osp-sub, .osp-note { font-size: .85rem; color: var(--secondary-text-color); }
          .osp-days { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; }
          .osp-day { padding: 12px 0; border: 1px solid var(--divider-color); border-radius: 8px;
                     font: inherit; font-size: .8rem; font-weight: 700; cursor: pointer;
                     background: var(--card-background-color); color: var(--primary-text-color); }
          .osp-day.on { background: var(--primary-color); color: var(--text-primary-color, #fff); }
          .osp-prog summary { cursor: pointer; padding: 6px 4px; color: var(--secondary-text-color); }
        </style>
        <div class="osp-wrap"></div>`;
      this._wrap = this.querySelector(".osp-wrap");
      this._blocks = {};
    }

    const seen = {};
    programs.forEach((p) => {
      seen[p.index] = true;
      let b = this._blocks[p.index];
      if (!b) {
        const root = document.createElement("div");
        root.className = "osp-prog";
        b = this._blocks[p.index] = { root: root, open: {}, cards: [], days: [] };
      }
      const rows = osProgramRows(st, p);
      // Rebuild only when the set of rows changes, so a value update doesn't
      // discard what the user is typing.
      const sig = JSON.stringify([rows, OS_DAYS.map((d) => p.ids[d] || "")]);
      if (sig !== b.sig) {
        this._build(b, p, rows);
        b.sig = sig;
      }
      b.title.textContent = p.name || "Program " + (p.index + 1);
      b.sub.textContent = osProgramSummary(st, p);
      b.days.forEach((d) => {
        const on = !!st[d.id] && st[d.id].state === "on";
        d.el.classList.toggle("on", on);
        d.el.setAttribute("aria-pressed", String(on));
      });
      b.cards.forEach((c) => {
        c.hass = this._hass;
      });
    });
    Object.keys(this._blocks).forEach((k) => {
      if (seen[k]) return;
      this._blocks[k].root.remove();
      delete this._blocks[k];
    });
    programs.forEach((p, i) => {
      const root = this._blocks[p.index].root;
      if (this._wrap.children[i] !== root) this._wrap.insertBefore(root, this._wrap.children[i] || null);
    });
  }

  _build(b, p, rows) {
    const div = (cls, text) => {
      const el = document.createElement("div");
      el.className = cls;
      if (text) el.textContent = text;
      return el;
    };
    b.cards = [];
    b.days = [];
    const card = (entities, title) => {
      const cfg = { type: "entities", show_header_toggle: false, entities: entities };
      if (title) cfg.title = title;
      const el = this._helpers.createCardElement(cfg);
      b.cards.push(el);
      return el;
    };
    const fold = (key, label, entities) => {
      const d = document.createElement("details");
      d.open = !!b.open[key];
      d.addEventListener("toggle", () => {
        b.open[key] = d.open;
      });
      const s = document.createElement("summary");
      s.textContent = label;
      d.append(s, card(entities));
      return d;
    };

    b.title = div("osp-title");
    b.sub = div("osp-sub");
    const parts = [b.title, b.sub, card(rows.schedule)];
    if (rows.weekly) {
      const days = OS_DAYS.filter((d) => p.ids[d]);
      if (days.length) {
        const grid = div("osp-days");
        days.forEach((d) => {
          const el = document.createElement("button");
          el.type = "button";
          el.className = "osp-day";
          el.textContent = d[0].toUpperCase() + d.slice(1, 3);
          el.addEventListener("click", () =>
            this._hass.callService("switch", "toggle", { entity_id: p.ids[d] })
          );
          grid.appendChild(el);
          b.days.push({ id: p.ids[d], el: el });
        });
        parts.push(grid);
      } else {
        parts.push(div("osp-note", "To change the days, enable this program's weekday entities (see README)."));
      }
    }
    if (rows.active.length) parts.push(card(rows.active, "Minutes per zone"));
    if (rows.zones.length) parts.push(fold("zones", "All zones (set to 0 to remove)", rows.zones));
    if (rows.more.length) parts.push(fold("more", "More settings", rows.more));
    b.root.replaceChildren(...parts);
  }

  getCardSize() {
    return 12;
  }
}

/* ── Toast watcher: invisible, toasts on queue additions ─────────────────── */
// Place one on every tab that can add stations. Only the active tab's card
// receives hass updates, so this ensures the toast fires on the tab you're on
// (e.g. tapping a zone on the Manual tab) rather than waiting for a page change.
class OpenSprinklerToastWatcher extends HTMLElement {
  setConfig(config) {
    this._config = config || {};
  }
  connectedCallback() {
    this.style.display = "none";
    // Re-seed on (re)connect so returning to a tab doesn't toast stale adds.
    this._prev = null;
  }
  set hass(hass) {
    try {
      this._prev = osDetectQueueAdds(hass, this._prev);
    } catch (e) {
      console.error("osd-toast-watcher error:", e);
    }
  }
  getCardSize() {
    return 0;
  }
}

customElements.define("osd-status-card", OpenSprinklerStatusCard);
customElements.define("osd-running-card", OpenSprinklerRunningCard);
customElements.define("osd-queue-card", OpenSprinklerQueueCard);
customElements.define("osd-next-card", OpenSprinklerNextCard);
customElements.define("osd-programs-card", OpenSprinklerProgramsCard);
customElements.define("osd-toast-watcher", OpenSprinklerToastWatcher);

window.customCards = window.customCards || [];
window.customCards.push(
  {
    type: "osd-status-card",
    name: "OpenSprinkler Status",
    description: "Headline: current run or last run",
  },
  {
    type: "osd-running-card",
    name: "OpenSprinkler Running",
    description: "Live running-station countdown with a smooth depleting bar",
  },
  {
    type: "osd-queue-card",
    name: "OpenSprinkler Queue",
    description: "Upcoming queued stations with scheduled start times",
  },
  {
    type: "osd-next-card",
    name: "OpenSprinkler Next Scheduled",
    description: "Computed next run per enabled program",
  },
  {
    type: "osd-programs-card",
    name: "OpenSprinkler Programs",
    description: "View and edit every watering program",
  }
);

console.info("%c OPENSPRINKLER-DASHBOARD %c loaded ", "background:#039be5;color:#fff;border-radius:3px 0 0 3px;padding:2px 4px", "background:#333;color:#fff;border-radius:0 3px 3px 0;padding:2px 4px");