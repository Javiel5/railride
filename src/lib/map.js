import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Fix Leaflet's broken default icon path with bundlers
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: new URL('leaflet/dist/images/marker-icon-2x.png', import.meta.url).href,
  iconUrl:       new URL('leaflet/dist/images/marker-icon.png',    import.meta.url).href,
  shadowUrl:     new URL('leaflet/dist/images/marker-shadow.png',  import.meta.url).href,
});

let map = null;
let userMarker = null;
let trainMarker = null;
let gpsWatchId = null;

const STATION_ICON = (color) => L.divIcon({
  className: '',
  html: `<div style="width:14px;height:14px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.5)"></div>`,
  iconAnchor: [7, 7],
  popupAnchor: [0, -10],
});

const TRAIN_ICON = L.divIcon({
  className: '',
  html: `<div style="font-size:22px;line-height:1;filter:drop-shadow(0 1px 3px rgba(0,0,0,.6))">🚆</div>`,
  iconAnchor: [11, 11],
});

const USER_ICON = L.divIcon({
  className: '',
  html: `<div style="width:16px;height:16px;border-radius:50%;background:#4f9cf0;border:3px solid #fff;box-shadow:0 0 0 2px rgba(79,156,240,.4)"></div>`,
  iconAnchor: [8, 8],
});

export function initMap(cacheData) {
  const el = document.getElementById('map');
  if (!el) return;

  try {
    map = L.map('map', {
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://openstreetmap.org">OpenStreetMap</a>',
      maxZoom: 18,
    }).addTo(map);

    // Route polyline
    const shape = cacheData?.routeShape ?? [];
    if (shape.length > 1) {
      L.polyline(shape, { color: '#4f9cf0', weight: 3, opacity: 0.8 }).addTo(map);
    }

    // Station markers
    const miaCoords = [cacheData?.miaLat ?? 25.7953, cacheData?.miaLng ?? -80.2928];
    const delCoords = [cacheData?.delLat ?? 26.4615, cacheData?.delLng ?? -80.0728];

    const miaMarker = L.marker(miaCoords, { icon: STATION_ICON('#e84040') }).addTo(map);
    const delMarker = L.marker(delCoords, { icon: STATION_ICON('#4caf7d') }).addTo(map);

    miaMarker.bindPopup('<b>MIA Airport</b><br>Tri-Rail Station');
    delMarker.bindPopup('<b>Delray Beach</b><br>Tri-Rail Station');

    // Fit bounds to show both stations
    map.fitBounds([miaCoords, delCoords], { padding: [40, 40] });

    // Trigger resize after container is shown
    setTimeout(() => map?.invalidateSize(), 100);
  } catch (e) {
    console.error('Map init failed:', e);
    showMapFallback();
  }
}

export function startGPS() {
  if (!map || !navigator.geolocation) return;
  if (gpsWatchId != null) return;

  const opts = { enableHighAccuracy: false, maximumAge: 30000, timeout: 30000 };

  function onPos(pos) {
    const { latitude: lat, longitude: lon } = pos.coords;
    if (!userMarker) {
      userMarker = L.marker([lat, lon], { icon: USER_ICON }).addTo(map);
    } else {
      userMarker.setLatLng([lat, lon]);
    }
    map.panTo([lat, lon]);
  }

  gpsWatchId = navigator.geolocation.watchPosition(onPos, null, opts);
}

export function stopGPS() {
  if (gpsWatchId != null) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
  }
  if (userMarker) {
    userMarker.remove();
    userMarker = null;
  }
}

export function updateTrainPosition(lat, lon) {
  if (!map) return;
  if (!trainMarker) {
    trainMarker = L.marker([lat, lon], { icon: TRAIN_ICON }).addTo(map);
  } else {
    trainMarker.setLatLng([lat, lon]);
  }
}

export function invalidateMapSize() {
  setTimeout(() => map?.invalidateSize(), 150);
}

export function destroyMap() {
  stopGPS();
  if (map) {
    map.remove();
    map = null;
  }
}

function showMapFallback() {
  document.getElementById('map')?.classList.add('hidden');
  document.getElementById('map-fallback')?.classList.remove('hidden');
}
