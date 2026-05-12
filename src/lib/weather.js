const ENDPOINTS = {
  del: 'https://api.open-meteo.com/v1/forecast?latitude=26.4615&longitude=-80.0728&hourly=precipitation_probability&forecast_days=1&timezone=America%2FNew_York',
  mia: 'https://api.open-meteo.com/v1/forecast?latitude=25.7953&longitude=-80.2928&hourly=precipitation_probability&forecast_days=1&timezone=America%2FNew_York',
};

async function fetchWithTimeout(url, ms = 10000) {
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

function getCurrentETHour() {
  return parseInt(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hour: 'numeric', hour12: false,
  }).format(new Date()), 10);
}

async function fetchStation(key) {
  const res = await fetchWithTimeout(ENDPOINTS[key]);
  if (!res.ok) throw new Error(`Weather fetch failed: ${res.status}`);
  const json = await res.json();
  const times = json?.hourly?.time ?? [];
  const probs = json?.hourly?.precipitation_probability ?? [];

  const nowHour = getCurrentETHour();
  // Max rain % in next 3 hours (current + 2 ahead)
  let maxPct = 0;
  for (let i = 0; i < times.length; i++) {
    const hourInDay = parseInt(times[i].slice(11, 13), 10);
    if (hourInDay >= nowHour && hourInDay < nowHour + 3) {
      maxPct = Math.max(maxPct, probs[i] ?? 0);
    }
  }
  return maxPct;
}

export async function fetchWeather() {
  const [delPct, miaPct] = await Promise.all([
    fetchStation('del').catch(() => null),
    fetchStation('mia').catch(() => null),
  ]);
  return { del: delPct, mia: miaPct };
}

export function getRainWarning(weather, threshold) {
  const warnings = [];
  if (weather.del !== null && weather.del >= threshold) warnings.push('Delray Beach');
  if (weather.mia !== null && weather.mia >= threshold) warnings.push('MIA');
  return warnings; // empty = no warning
}

export function rainColorClass(pct) {
  if (pct === null || pct === undefined) return '';
  if (pct >= 60) return 'high';
  if (pct >= 35) return 'mid';
  return 'low';
}
