const KEYS = {
  SETTINGS:     'railride_settings_v1',
  GTFS_CACHE:   'railride_gtfs_cache_v2',
  ACTIVE_TRIP:  'railride_active_trip_v1',
};

export const DEFAULT_SETTINGS = {
  ntfyTopic:          '',
  walkBuffer:         10,
  alertInterval:      5,
  rainThreshold:      35,
  preferredDirection: 'MIA_TO_DEL',
};

// ── Settings ─────────────────────────────────────────────────────────────────

export function getSettings() {
  try {
    const raw = localStorage.getItem(KEYS.SETTINGS);
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings));
  } catch {
    // quota exceeded — silently ignore
  }
}

// ── GTFS Cache ────────────────────────────────────────────────────────────────

const GTFS_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function getGTFSCache() {
  try {
    const raw = localStorage.getItem(KEYS.GTFS_CACHE);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (Date.now() - data.timestamp > GTFS_TTL_MS) return null;
    return data;
  } catch {
    return null;
  }
}

export function saveGTFSCache(data) {
  try {
    localStorage.setItem(KEYS.GTFS_CACHE, JSON.stringify({ ...data, timestamp: Date.now() }));
  } catch {
    // quota exceeded — silently ignore
  }
}

export function clearGTFSCache() {
  localStorage.removeItem(KEYS.GTFS_CACHE);
}

// ── Active Trip ───────────────────────────────────────────────────────────────

export function getActiveTrip() {
  try {
    const raw = localStorage.getItem(KEYS.ACTIVE_TRIP);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveActiveTrip(trip) {
  try {
    localStorage.setItem(KEYS.ACTIVE_TRIP, JSON.stringify(trip));
  } catch {}
}

export function clearActiveTrip() {
  localStorage.removeItem(KEYS.ACTIVE_TRIP);
}
