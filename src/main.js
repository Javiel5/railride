import './style.css';

import {
  getSettings, saveSettings, DEFAULT_SETTINGS,
  getGTFSCache, clearGTFSCache,
  getActiveTrip, saveActiveTrip, clearActiveTrip,
} from './lib/storage.js';

import {
  loadGTFS, getNextDepartures,
  countdownMs, formatCountdown, isImminent,
  minutesToDisplay,
  etTimeToUTCDate, fetchRealtimeDelays,
} from './lib/gtfs.js';

import { fetchWeather, getRainWarning, rainColorClass } from './lib/weather.js';
import { sendNow, sendScheduled, cancelScheduled, generateMessageId, sendTest } from './lib/ntfy.js';
import { initMap, startGPS, stopGPS, invalidateMapSize } from './lib/map.js';

// ── App state ─────────────────────────────────────────────────────────────────

const state = {
  direction:      'MIA_TO_DEL',
  trains:         [],
  delays:         {},
  selectedIdx:    0,
  weather:        { mia: null, del: null },
  mapExpanded:    false,
  mapInitialized: false,
  tripActive:     false,
  gtfsCache:      null,
  settings:       { ...DEFAULT_SETTINGS },
  rainNotified:   false,
  leaveByNotified: false,
};

// ── Boot ──────────────────────────────────────────────────────────────────────

async function init() {
  state.settings = getSettings();
  state.direction = state.settings.preferredDirection;

  registerSW();
  bindEvents();
  applySettingsToUI();
  showScreen('home');
  updateDirectionUI();

  setStatus('Loading schedule…');

  try {
    state.gtfsCache = await loadGTFS();
    setStatus('');
    refreshTrains();
  } catch (err) {
    console.error('GTFS load failed:', err);
    // Try stale cache even if expired
    const stale = getGTFSCache();
    if (stale) {
      state.gtfsCache = stale;
      setStatus('Using cached schedule', true);
      refreshTrains();
    } else {
      setStatus('Schedule unavailable — check connection', true);
      document.getElementById('trains-list').innerHTML = `
        <div class="placeholder-msg">Schedule unavailable.<br>Check your connection and try again.</div>
        <button class="refresh-btn" id="btn-refresh-inline">Refresh Schedule</button>
      `;
      document.getElementById('btn-refresh-inline')?.addEventListener('click', () => {
        clearGTFSCache();
        location.reload();
      });
      document.getElementById('leave-by-card').classList.add('hidden');
    }
  }

  // Weather (non-blocking)
  loadWeather();

  // Check for existing active trip on resume
  const active = getActiveTrip();
  if (active) {
    state.tripActive = true;
    setTripActiveUI(true);
  }

  // Countdowns tick every second
  setInterval(tick, 1000);
  // Refresh schedule every 60 s
  setInterval(refreshTrains, 60_000);
  // Refresh weather every 30 min
  setInterval(loadWeather, 30 * 60_000);
  // Poll GTFS-RT every 2 min
  setInterval(refreshDelays, 2 * 60_000);
}

// ── Schedule ──────────────────────────────────────────────────────────────────

function refreshTrains() {
  if (!state.gtfsCache) return;
  state.trains = getNextDepartures(state.gtfsCache, state.direction, 3);
  if (state.selectedIdx >= state.trains.length) state.selectedIdx = 0;
  renderTrains();
  renderLeaveBy();
}

function renderTrains() {
  const list = document.getElementById('trains-list');
  if (!state.trains.length) {
    list.innerHTML = `
      <div class="placeholder-msg">No more trains today in this direction.</div>
      <button class="refresh-btn" id="btn-refresh-inline">Refresh Schedule</button>
    `;
    document.getElementById('btn-refresh-inline')?.addEventListener('click', () => {
      clearGTFSCache();
      location.reload();
    });
    document.getElementById('btn-start-trip').disabled = true;
    renderLeaveBy();
    return;
  }

  list.innerHTML = '';
  state.trains.forEach((t, i) => {
    const delay = (state.delays[t.tripId] ?? 0);
    const adjDep = minutesToDisplay(t.departureMinutes + delay);
    const adjArr = minutesToDisplay(t.arrivalMinutes + delay);

    const card = document.createElement('div');
    card.className = `train-card${i === state.selectedIdx ? ' selected' : ''}`;
    card.dataset.idx = i;
    card.innerHTML = `
      <div class="train-times">
        <div class="train-time-block">
          <div class="train-time-label">Departs</div>
          <div class="train-depart">${adjDep}</div>
        </div>
        <div class="train-time-arrow">→</div>
        <div class="train-time-block">
          <div class="train-time-label">Arrives</div>
          <div class="train-arrive">${adjArr}</div>
        </div>
      </div>
      <div class="train-delay${delay > 0 ? '' : ' hidden'}">+${delay} min delay</div>
      <div class="train-countdown" id="train-cd-${i}">…</div>
    `;
    card.addEventListener('click', () => selectTrain(i));
    list.appendChild(card);
  });

  document.getElementById('btn-start-trip').disabled = false;
  updateStartTripLabel();
  tick(); // immediate first render of countdowns
}

function selectTrain(idx) {
  state.selectedIdx = idx;
  document.querySelectorAll('.train-card').forEach((c, i) => {
    c.classList.toggle('selected', i === idx);
  });
  renderLeaveBy();
  updateStartTripLabel();
}

function renderLeaveBy() {
  const card = document.getElementById('leave-by-card');
  const t = state.trains[state.selectedIdx];
  if (!t) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');

  const delay = state.delays[t.tripId] ?? 0;
  const lbMs = countdownMs(t.departureTime) + delay * 60_000
               - state.settings.walkBuffer * 60_000;
  const leaveByDate = new Date(Date.now() + lbMs);

  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric', minute: '2-digit', hour12: true,
  });
  document.getElementById('leave-by-time').textContent = fmt.format(leaveByDate);
}

// ── Countdown tick ────────────────────────────────────────────────────────────

function tick() {
  state.trains.forEach((t, i) => {
    const delay = state.delays[t.tripId] ?? 0;
    const ms = countdownMs(t.departureTime) + delay * 60_000;
    const cd = document.getElementById(`train-cd-${i}`);
    if (cd) {
      cd.textContent = formatCountdown(ms);
      cd.classList.toggle('imminent', isImminent(ms));
    }
  });

  // Leave By countdown
  const t = state.trains[state.selectedIdx];
  if (t) {
    const delay = state.delays[t.tripId] ?? 0;
    const lbMs = countdownMs(t.departureTime) + delay * 60_000
                 - state.settings.walkBuffer * 60_000;
    const cdEl = document.getElementById('leave-by-countdown');
    if (cdEl) {
      if (lbMs <= 0) {
        cdEl.textContent = 'Time to go!';
        cdEl.classList.add('urgent');
        // Fire leave-by ntfy (once per session)
        if (!state.leaveByNotified && lbMs > -2 * 60_000) {
          state.leaveByNotified = true;
          const topic = state.settings.ntfyTopic;
          if (topic) {
            sendNow(topic, '🚆 Leave Now!', `Head to the station — your train departs in ${state.settings.walkBuffer} min.`).catch(() => {});
          }
        }
      } else {
        cdEl.textContent = `in ${formatCountdown(lbMs)}`;
        cdEl.classList.remove('urgent');
      }
    }
  }
}

// ── Weather ───────────────────────────────────────────────────────────────────

async function loadWeather() {
  try {
    state.weather = await fetchWeather();
  } catch {
    return;
  }

  const { mia, del } = state.weather;

  setRainBadge('mia', mia);
  setRainBadge('del', del);

  const warnings = getRainWarning(state.weather, state.settings.rainThreshold);
  const banner   = document.getElementById('rain-warning');
  const warnText = document.getElementById('rain-warning-text');

  if (warnings.length) {
    warnText.textContent = `🌧️ Rain likely at ${warnings.join(' & ')} — Onewheel not recommended`;
    banner.classList.remove('hidden');

    // Fire immediate ntfy rain warning (once per session)
    if (!state.rainNotified && state.settings.ntfyTopic) {
      state.rainNotified = true;
      sendNow(
        state.settings.ntfyTopic,
        '🌧️ Rain Warning',
        `High rain probability at ${warnings.join(' & ')}. Consider not bringing the Onewheel.`,
      ).catch(() => {});
    }
  } else {
    banner.classList.add('hidden');
  }

  document.getElementById('weather-note').textContent = '';
}

function setRainBadge(key, pct) {
  const el   = document.getElementById(`rain-pct-${key}`);
  const badge = document.getElementById(`rain-badge-${key}`);
  if (!el || !badge) return;

  if (pct === null) {
    el.textContent = '--';
    el.className = 'rain-pct';
    badge.classList.remove('warn');
    return;
  }

  el.textContent = pct;
  el.className = `rain-pct ${rainColorClass(pct)}`;
  const threshold = state.settings.rainThreshold;
  badge.classList.toggle('warn', pct >= threshold);
}

// ── GTFS-RT delays ────────────────────────────────────────────────────────────

async function refreshDelays() {
  if (!state.trains.length) return;
  const delays = await fetchRealtimeDelays(state.trains);
  if (!Object.keys(delays).length) return;

  let changed = false;
  for (const [tid, min] of Object.entries(delays)) {
    if (state.delays[tid] !== min) {
      state.delays[tid] = min;
      changed = true;
    }
  }
  if (!changed) return;

  renderTrains();
  // If trip is active and selected train has a delay, offer to update alert
  const sel = state.trains[state.selectedIdx];
  if (state.tripActive && sel && (state.delays[sel.tripId] ?? 0) > 0) {
    showUpdateAlertBanner(state.delays[sel.tripId]);
  }
}

function showUpdateAlertBanner(delayMin) {
  const existing = document.getElementById('delay-update-banner');
  if (existing) existing.remove();

  const banner = document.createElement('div');
  banner.id = 'delay-update-banner';
  banner.className = 'rain-warning'; // reuse the red banner style
  banner.innerHTML = `
    <div class="rain-warning-text">⚠️ Train delayed +${delayMin} min</div>
    <button id="btn-update-alert" class="uber-btn" style="background:#f0a830;color:#000">Update Alert</button>
  `;

  document.getElementById('trains-list').before(banner);
  document.getElementById('btn-update-alert').addEventListener('click', () => {
    banner.remove();
    rescheduleAlert(delayMin);
  });
}

// ── Trip / Alerts ─────────────────────────────────────────────────────────────

async function startTrip() {
  const t = state.trains[state.selectedIdx];
  if (!t || !state.settings.ntfyTopic) {
    if (!state.settings.ntfyTopic) {
      alert('Enter your ntfy topic in Settings first.');
      return;
    }
    return;
  }

  const delay = state.delays[t.tripId] ?? 0;
  const alertInterval = state.settings.alertInterval;
  const arrivalUTC = etTimeToUTCDate(t.arrivalTime);
  arrivalUTC.setMinutes(arrivalUTC.getMinutes() + delay);
  const alertAt = new Date(arrivalUTC.getTime() - alertInterval * 60_000);

  const direction = state.direction === 'MIA_TO_DEL' ? 'Delray Beach' : 'MIA Airport';
  const msgId = generateMessageId();
  const topic = state.settings.ntfyTopic;

  try {
    await sendScheduled(
      topic,
      '🚆 Train Alert',
      `${direction} in ${alertInterval} min — gather your things!`,
      alertAt,
      msgId,
    );
    saveActiveTrip({ tripId: t.tripId, messageId: msgId, direction });
    state.tripActive = true;
    state.leaveByNotified = false;
    setTripActiveUI(true);
    startGPS();
  } catch (err) {
    alert(`Could not schedule alert: ${err.message}\nCheck your ntfy topic in Settings.`);
  }
}

async function cancelTrip() {
  const active = getActiveTrip();
  if (active?.messageId && state.settings.ntfyTopic) {
    cancelScheduled(state.settings.ntfyTopic, active.messageId).catch(() => {});
  }
  clearActiveTrip();
  state.tripActive = false;
  setTripActiveUI(false);
  stopGPS();
  document.getElementById('delay-update-banner')?.remove();
}

async function rescheduleAlert(_extraDelayMin) {
  const active = getActiveTrip();
  const t = state.trains[state.selectedIdx];
  if (!active || !t || !state.settings.ntfyTopic) return;

  const topic = state.settings.ntfyTopic;
  const delay = (state.delays[t.tripId] ?? 0);
  const alertInterval = state.settings.alertInterval;
  const arrivalUTC = etTimeToUTCDate(t.arrivalTime);
  arrivalUTC.setMinutes(arrivalUTC.getMinutes() + delay);
  const alertAt = new Date(arrivalUTC.getTime() - alertInterval * 60_000);

  await cancelScheduled(topic, active.messageId).catch(() => {});

  const newMsgId = generateMessageId();
  const direction = active.direction ?? 'Destination';

  try {
    await sendScheduled(
      topic,
      '🚆 Train Alert (Updated)',
      `${direction} in ${alertInterval} min — gather your things! (train was delayed +${delay} min)`,
      alertAt,
      newMsgId,
    );
    saveActiveTrip({ ...active, messageId: newMsgId });
  } catch (err) {
    console.error('rescheduleAlert failed:', err);
  }
}

function setTripActiveUI(active) {
  const startBtn  = document.getElementById('btn-start-trip');
  const cancelBtn = document.getElementById('btn-cancel-trip');
  startBtn.classList.toggle('active', active);
  startBtn.textContent = active ? '🚆 Trip Started' : '🚆 Start Trip';
  startBtn.disabled = active;
  cancelBtn.classList.toggle('hidden', !active);
}

function updateStartTripLabel() {
  const t = state.trains[state.selectedIdx];
  if (!t) return;
  const btn = document.getElementById('btn-start-trip');
  if (!state.tripActive) {
    const delay = state.delays[t.tripId] ?? 0;
    btn.textContent = `🚆 Start Trip (${minutesToDisplay(t.departureMinutes + delay)})`;
  }
}

// ── UI helpers ────────────────────────────────────────────────────────────────

function showScreen(name) {
  document.getElementById('screen-home').classList.toggle('active', name === 'home');
  document.getElementById('screen-settings').classList.toggle('active', name === 'settings');
  document.getElementById('screen-home').classList.toggle('hidden', name !== 'home');
  document.getElementById('screen-settings').classList.toggle('hidden', name !== 'settings');
}

function setStatus(msg, isError = false) {
  const el = document.getElementById('status-msg');
  if (!msg) { el.classList.add('hidden'); return; }
  el.textContent = msg;
  el.className = `status-msg${isError ? ' error' : ''}`;
}

function updateDirectionUI() {
  const miaDel = document.getElementById('btn-mia-del');
  const delMia = document.getElementById('btn-del-mia');
  miaDel.classList.toggle('active', state.direction === 'MIA_TO_DEL');
  delMia.classList.toggle('active', state.direction === 'DEL_TO_MIA');
}

// ── Settings screen ───────────────────────────────────────────────────────────

function applySettingsToUI() {
  const s = state.settings;
  const topic = document.getElementById('ntfy-topic-input');
  if (topic) topic.value = s.ntfyTopic;

  setSlider('walk-buffer-slider', 'walk-buffer-val', s.walkBuffer);
  setSlider('alert-interval-slider', 'alert-interval-val', s.alertInterval);
  setSlider('rain-threshold-slider', 'rain-threshold-val', s.rainThreshold);
}

function setSlider(sliderId, valId, value) {
  const slider = document.getElementById(sliderId);
  const valEl  = document.getElementById(valId);
  if (slider) slider.value = value;
  if (valEl)  valEl.textContent = value;
}

function collectSettings() {
  return {
    ntfyTopic:     document.getElementById('ntfy-topic-input')?.value.trim() ?? '',
    walkBuffer:    parseInt(document.getElementById('walk-buffer-slider')?.value ?? 10),
    alertInterval: parseInt(document.getElementById('alert-interval-slider')?.value ?? 5),
    rainThreshold: parseInt(document.getElementById('rain-threshold-slider')?.value ?? 35),
    preferredDirection: state.direction,
  };
}

// ── Event binding ─────────────────────────────────────────────────────────────

function bindEvents() {
  // Direction toggle
  document.getElementById('btn-mia-del').addEventListener('click', () => {
    state.direction = 'MIA_TO_DEL';
    state.selectedIdx = 0;
    state.leaveByNotified = false;
    updateDirectionUI();
    refreshTrains();
    state.settings.preferredDirection = state.direction;
    saveSettings(state.settings);
  });

  document.getElementById('btn-del-mia').addEventListener('click', () => {
    state.direction = 'DEL_TO_MIA';
    state.selectedIdx = 0;
    state.leaveByNotified = false;
    updateDirectionUI();
    refreshTrains();
    state.settings.preferredDirection = state.direction;
    saveSettings(state.settings);
  });

  // Navigation
  document.getElementById('btn-settings').addEventListener('click', () => {
    applySettingsToUI();
    showScreen('settings');
  });

  document.getElementById('btn-back').addEventListener('click', () => {
    const newSettings = collectSettings();
    state.settings = { ...state.settings, ...newSettings };
    saveSettings(state.settings);
    // Re-apply rain threshold immediately
    setRainBadge('mia', state.weather.mia);
    setRainBadge('del', state.weather.del);
    showScreen('home');
  });

  // Trip buttons
  document.getElementById('btn-start-trip').addEventListener('click', startTrip);
  document.getElementById('btn-cancel-trip').addEventListener('click', cancelTrip);

  // Map toggle — lazy-init on first open so Leaflet can measure a visible container
  document.getElementById('btn-toggle-map').addEventListener('click', () => {
    state.mapExpanded = !state.mapExpanded;
    const container = document.getElementById('map-container');
    container.classList.toggle('hidden', !state.mapExpanded);
    document.getElementById('btn-toggle-map').textContent =
      state.mapExpanded ? 'Hide Map 🗺' : 'Show Map 🗺';
    if (state.mapExpanded) {
      if (!state.mapInitialized) {
        state.mapInitialized = true;
        if (state.gtfsCache) {
          try { initMap(state.gtfsCache); } catch { /* map optional */ }
        }
      } else {
        invalidateMapSize();
      }
    }
  });

  // Settings sliders — live preview
  document.getElementById('walk-buffer-slider')?.addEventListener('input', (e) => {
    document.getElementById('walk-buffer-val').textContent = e.target.value;
  });
  document.getElementById('alert-interval-slider')?.addEventListener('input', (e) => {
    document.getElementById('alert-interval-val').textContent = e.target.value;
  });
  document.getElementById('rain-threshold-slider')?.addEventListener('input', (e) => {
    document.getElementById('rain-threshold-val').textContent = e.target.value;
  });

  // ntfy test
  document.getElementById('btn-test-ntfy')?.addEventListener('click', async () => {
    const topic = document.getElementById('ntfy-topic-input')?.value.trim();
    if (!topic) { alert('Enter a ntfy topic first.'); return; }
    try {
      await sendTest(topic);
      alert('Test notification sent! Check your ntfy app.');
    } catch (err) {
      alert(`Failed: ${err.message}`);
    }
  });

  // Clear cache
  document.getElementById('btn-clear-cache')?.addEventListener('click', () => {
    clearGTFSCache();
    alert('Cache cleared. Reload the page to re-download the schedule.');
  });
}

// ── Service Worker ────────────────────────────────────────────────────────────

function registerSW() {
  if ('serviceWorker' in navigator) {
    const base = import.meta.env.BASE_URL;
    navigator.serviceWorker.register(`${base}sw.js`).catch(() => {});
  }
}


// ── Start ─────────────────────────────────────────────────────────────────────

init();
