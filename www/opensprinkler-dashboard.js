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
 */

// Highest station number to scan. Missing stations are skipped, so leaving this
// at the OpenSprinkler max (24 = master + 2 expanders) works for any install.
// Raise it only if you run more than 24 stations.
const OS_STATIONS = 24;
const OS_IDLE_STATES = ["idle", "unknown", "unavailable"];

function osPad(i) {
  return i < 10 ? "0" + i : "" + i;
}

// Two-digit zero-pad for clock seconds/minutes.
function osTwo(n) {
  return n < 10 ? "0" + n : "" + n;
}

function osZoneName(hass, sid) {
  const sw = hass.states["switch.opensprinkler_s" + sid + "_station_enabled"];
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
  const pe = hass.states["sensor.opensprinkler_pause_end_time"];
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
    const status = st["sensor.opensprinkler_s" + sid + "_station_status"];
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
    const status = st["sensor.opensprinkler_s" + sid + "_station_status"];
    const bs = st["binary_sensor.opensprinkler_s" + sid + "_station_running"];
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

    const paused = st["binary_sensor.opensprinkler_paused"];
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
      const lr = st["sensor.opensprinkler_last_run"];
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
      const status = st["sensor.opensprinkler_s" + sid + "_station_status"];
      if (!status || OS_IDLE_STATES.indexOf(status.state) !== -1) delete this._origTotals[sid];
    }

    // Hide the whole card when nothing is active (idle timeline stays clean).
    this.style.display = scan.anyActive ? "" : "none";
    if (!scan.anyActive) {
      this._mode = null;
      return;
    }

    const paused = st["binary_sensor.opensprinkler_paused"];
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
      const status = st["sensor.opensprinkler_s" + sid + "_station_status"];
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
      const status = st["sensor.opensprinkler_s" + sid + "_station_status"];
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
    const paused = st["binary_sensor.opensprinkler_paused"];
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
  }
  disconnectedCallback() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }
  _update() {
    if (!this._hass) return;
    const st = this._hass.states;
    const now = new Date();

    const perProgram = (this._config && this._config.runs) || 3;
    let rows = [];
    Object.keys(st).forEach((eid) => {
      if (eid.indexOf("switch.") === 0 && /_program_enabled$/.test(eid) && st[eid].state === "on") {
        const p = eid.slice("switch.".length).replace(/_program_enabled$/, "");
        const nm = (st[eid].attributes && st[eid].attributes.name) || p.replace(/_/g, " ");
        osProgramNextRuns(this._hass, p, now, perProgram).forEach((dt) => {
          rows.push({ name: nm, dt: dt });
        });
      }
    });
    rows.sort((a, b) => a.dt - b.dt);
    // Cap the merged list so multiple programs don't produce a wall of rows.
    rows = rows.slice(0, (this._config && this._config.max_rows) || 6);

    this.style.display = rows.length ? "" : "none";
    if (!rows.length) {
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
        </style>
        <ha-card><div class="osn-wrap">
          <div class="osn-head"><ha-icon icon="mdi:calendar-clock"></ha-icon><span class="osn-title">Scheduled</span></div>
          <table class="osn"><tbody></tbody></table>
        </div></ha-card>`;
      this._tbody = this.querySelector("table.osn tbody");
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
        ];
      })
    );
  }
  getCardSize() {
    return 2;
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
  }
);

console.info("%c OPENSPRINKLER-DASHBOARD %c loaded ", "background:#039be5;color:#fff;border-radius:3px 0 0 3px;padding:2px 4px", "background:#333;color:#fff;border-radius:0 3px 3px 0;padding:2px 4px");
