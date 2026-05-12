import JSZip from 'jszip';
import { getGTFSCache, saveGTFSCache } from './storage.js';

const GTFS_URL = 'https://www.tri-rail.com/GTDF/Current/google_transit.zip';
const GTFS_URL_HTTP = 'http://www.tri-rail.com/GTDF/Current/google_transit.zip';

const CORS_PROXIES = [
  (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
  (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
  (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
  (u) => `https://thingproxy.freeboard.io/fetch/${u}`,
];

// Fallback stop IDs if name parsing fails
const FALLBACK_IDS = {
  MIA: 'MIA',
  DEL: 'DEL',
};

// ── Public API ────────────────────────────────────────────────────────────────

export async function loadGTFS() {
  const cached = getGTFSCache();
  if (cached) return cached;

  const data = await fetchAndProcess();
  saveGTFSCache(data);
  return data;
}

export function getNextDepartures(cacheData, direction, count = 3) {
  const trips = direction === 'MIA_TO_DEL'
    ? cacheData.northbound
    : cacheData.southbound;

  const activeIds = getActiveServiceIds(cacheData.calendar, cacheData.calendarDates);
  const nowMin = getCurrentETMinutes();

  return trips
    .filter(t => activeIds.has(t.serviceId) && t.departureMinutes > nowMin)
    .sort((a, b) => a.departureMinutes - b.departureMinutes)
    .slice(0, count);
}

export function getStopIds(cacheData) {
  return { mia: cacheData.miaStopId, del: cacheData.delStopId };
}

export function getRouteShape(cacheData) {
  return cacheData.routeShape || [];
}

export function getStationCoords(cacheData) {
  return {
    mia: [cacheData.miaLat, cacheData.miaLng],
    del: [cacheData.delLat, cacheData.delLng],
  };
}

// ── Time helpers ──────────────────────────────────────────────────────────────

export function timeToMinutes(t) {
  if (!t) return 0;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToDisplay(min) {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  const p = h >= 12 ? 'PM' : 'AM';
  const dh = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return `${dh}:${String(m).padStart(2, '0')} ${p}`;
}

export function getCurrentETMinutes() {
  const now = new Date();
  const etNow = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  return etNow.getHours() * 60 + etNow.getMinutes();
}

// Returns a Date object representing the scheduled time today in ET, in UTC terms
export function etTimeToUTCDate(timeStr) {
  const [h, m, s] = timeStr.split(':').map(Number);
  const now = new Date();
  const etNow = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const offset = now.getTime() - etNow.getTime(); // ms between local-as-ET and real UTC
  const fakeDate = new Date(etNow);
  fakeDate.setHours(h, m, s || 0, 0);
  return new Date(fakeDate.getTime() + offset);
}

// Countdown in ms between now and a departure timeStr (ET clock)
export function countdownMs(departureTimeStr) {
  return etTimeToUTCDate(departureTimeStr).getTime() - Date.now();
}

export function formatCountdown(ms) {
  if (ms <= 0) return 'Departed';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m >= 10) return `${m} min`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function isImminent(ms) {
  return ms > 0 && ms < 10 * 60 * 1000; // less than 10 min
}

// ── Calendar helpers ──────────────────────────────────────────────────────────

function getTodayET() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '');
}

function getDayNameET() {
  return new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'long' }).toLowerCase();
}

function getActiveServiceIds(calendar, calendarDates) {
  const today = getTodayET();
  const day = getDayNameET();
  const active = new Set();

  for (const svc of calendar) {
    if (svc.start_date <= today && today <= svc.end_date && svc[day] === '1') {
      active.add(svc.service_id);
    }
  }
  for (const ex of calendarDates) {
    if (ex.date === today) {
      if (ex.exception_type === '1') active.add(ex.service_id);
      else if (ex.exception_type === '2') active.delete(ex.service_id);
    }
  }
  return active;
}

// ── Fetch & parse ─────────────────────────────────────────────────────────────

async function fetchWithTimeout(url, ms = 12000) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    clearTimeout(id);
    return r;
  } catch (e) {
    clearTimeout(id);
    throw e;
  }
}

async function fetchGTFSBuffer() {
  // Try direct HTTPS, then HTTP, then each proxy against both URLs
  const direct = [GTFS_URL, GTFS_URL_HTTP];
  const proxied = CORS_PROXIES.flatMap(fn => [fn(GTFS_URL), fn(GTFS_URL_HTTP)]);
  for (const url of [...direct, ...proxied]) {
    try {
      const res = await fetchWithTimeout(url, 20000);
      if (res.ok) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 1000) return buf; // sanity-check not an error page
      }
    } catch {
      // try next
    }
  }
  throw new Error('All GTFS fetch attempts failed');
}

function parseCSV(text) {
  text = text.replace(/^﻿/, '').replace(/\r/g, '');
  const lines = text.split('\n');
  if (!lines.length) return [];
  const headers = splitCSVLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const vals = splitCSVLine(line);
    const row = {};
    headers.forEach((h, idx) => { row[h.trim()] = (vals[idx] ?? '').trim(); });
    rows.push(row);
  }
  return rows;
}

function splitCSVLine(line) {
  const fields = [];
  let field = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQ && line[i + 1] === '"') { field += '"'; i++; }
      else inQ = !inQ;
    } else if (c === ',' && !inQ) {
      fields.push(field); field = '';
    } else {
      field += c;
    }
  }
  fields.push(field);
  return fields;
}

function findStop(stops, terms) {
  const lower = terms.map(t => t.toLowerCase());
  return stops.find(s =>
    lower.some(t => (s.stop_name || '').toLowerCase().includes(t))
  );
}

async function fetchAndProcess() {
  const buf = await fetchGTFSBuffer();
  const zip = await JSZip.loadAsync(buf);

  const readFile = async (name) => {
    const f = zip.file(name);
    if (!f) return '';
    return f.async('text');
  };

  const [stopsTxt, tripsTxt, stopTimesTxt, calTxt, calDatesTxt, shapesTxt] =
    await Promise.all([
      readFile('stops.txt'),
      readFile('trips.txt'),
      readFile('stop_times.txt'),
      readFile('calendar.txt'),
      readFile('calendar_dates.txt'),
      readFile('shapes.txt'),
    ]);

  const stops       = parseCSV(stopsTxt);
  const trips       = parseCSV(tripsTxt);
  const stopTimes   = parseCSV(stopTimesTxt);
  const calendar    = parseCSV(calTxt);
  const calDates    = parseCSV(calDatesTxt);
  const shapes      = parseCSV(shapesTxt);

  // Find stop IDs
  const miaStop = findStop(stops, ['miami airport', 'mia airport', 'miami international airport'])
                  || stops.find(s => s.stop_id === FALLBACK_IDS.MIA);
  const delStop = findStop(stops, ['delray beach'])
                  || stops.find(s => s.stop_id === FALLBACK_IDS.DEL);

  if (!miaStop || !delStop) throw new Error('Could not find required stops in GTFS data');

  const miaId = miaStop.stop_id;
  const delId = delStop.stop_id;

  // Index stop_times by trip_id
  const byTrip = {};
  for (const st of stopTimes) {
    if (!byTrip[st.trip_id]) byTrip[st.trip_id] = [];
    byTrip[st.trip_id].push(st);
  }

  const northbound = [];
  const southbound = [];
  let routeShapeId = null;

  const tripMeta = {};
  for (const t of trips) tripMeta[t.trip_id] = t;

  for (const [tripId, stArr] of Object.entries(byTrip)) {
    stArr.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));

    const mia = stArr.find(s => s.stop_id === miaId);
    const del = stArr.find(s => s.stop_id === delId);
    if (!mia || !del) continue;

    const meta = tripMeta[tripId];
    if (!meta) continue;

    const miaSeq = Number(mia.stop_sequence);
    const delSeq = Number(del.stop_sequence);

    const entry = {
      tripId,
      serviceId:        meta.service_id,
      shapeId:          meta.shape_id,
      departureTime:    '',
      departureMinutes: 0,
      arrivalTime:      '',
      arrivalMinutes:   0,
    };

    if (miaSeq < delSeq) {
      // northbound: MIA → Delray
      entry.departureTime    = mia.departure_time;
      entry.departureMinutes = timeToMinutes(mia.departure_time);
      entry.arrivalTime      = del.arrival_time;
      entry.arrivalMinutes   = timeToMinutes(del.arrival_time);
      northbound.push(entry);
      if (!routeShapeId && meta.shape_id) routeShapeId = meta.shape_id;
    } else {
      // southbound: Delray → MIA
      entry.departureTime    = del.departure_time;
      entry.departureMinutes = timeToMinutes(del.departure_time);
      entry.arrivalTime      = mia.arrival_time;
      entry.arrivalMinutes   = timeToMinutes(mia.arrival_time);
      southbound.push(entry);
    }
  }

  // Extract route shape coordinates
  let routeShape = [];
  if (routeShapeId) {
    routeShape = shapes
      .filter(s => s.shape_id === routeShapeId)
      .sort((a, b) => Number(a.shape_pt_sequence) - Number(b.shape_pt_sequence))
      .map(s => [parseFloat(s.shape_pt_lat), parseFloat(s.shape_pt_lon)])
      .filter(([lat, lon]) => !isNaN(lat) && !isNaN(lon));
  }

  return {
    miaStopId: miaId,
    delStopId: delId,
    miaLat: parseFloat(miaStop.stop_lat) || 25.7953,
    miaLng: parseFloat(miaStop.stop_lon) || -80.2928,
    delLat: parseFloat(delStop.stop_lat) || 26.4615,
    delLng: parseFloat(delStop.stop_lon) || -80.0728,
    northbound,
    southbound,
    calendar,
    calendarDates: calDates,
    routeShape,
  };
}

// ── GTFS-RT (optional) ────────────────────────────────────────────────────────

export async function fetchRealtimeDelays(trips) {
  // Tri-Rail GTFS-RT is not publicly available without an API key.
  // Try Transitland as a best-effort; fail silently.
  try {
    const url = 'https://transit.land/api/v2/rest/feeds/f-dhw-tricouncycommuter/realtime/trip_updates';
    const res = await fetchWithTimeout(url, 8000);
    if (!res.ok) return {};
    const json = await res.json();
    const delays = {};
    for (const entity of (json?.entity ?? [])) {
      const tu = entity.trip_update;
      if (!tu) continue;
      const tid = tu.trip?.trip_id;
      if (!tid) continue;
      const maxDelay = Math.max(0, ...((tu.stop_time_update ?? []).map(u => u.departure?.delay ?? u.arrival?.delay ?? 0)));
      delays[tid] = Math.round(maxDelay / 60); // seconds → minutes
    }
    return delays;
  } catch {
    return {};
  }
}
