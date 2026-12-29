import { api } from '@/lib/api';

export interface Coordinates {
  lat: number;
  lng: number;
}

const COORDINATE_PATTERNS: RegExp[] = [
  // The !3d/!4d marker pins the actual place; @lat,lng is only the map's
  // viewport center and may be less precise if present in the same URL.
  /!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/,
  /@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/,
  /[?&]q=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/,
  // The format a maps.app.goo.gl "share location" link redirects to:
  // .../maps/search/7.306780,+80.634834/...
  /\/maps\/search\/(-?\d{1,3}\.\d+),\s*\+?\s*(-?\d{1,3}\.\d+)/,
  // A bare "lat, lng" pair pasted as plain text.
  /^\s*(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/,
];

/** Pure, synchronous extraction — no network call. */
export function parseCoordinatesFromText(text: string): Coordinates | null {
  for (const pattern of COORDINATE_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng };
    }
  }
  return null;
}

const MAPS_HOSTS = ['google.com', 'www.google.com', 'maps.google.com', 'goo.gl', 'maps.app.goo.gl'];

export function looksLikeMapsLink(text: string): boolean {
  if (!/^https?:\/\//i.test(text.trim())) return false;
  try {
    const host = new URL(text.trim()).host.toLowerCase();
    return MAPS_HOSTS.includes(host);
  } catch {
    return false;
  }
}

const RESOLVE_TIMEOUT_MS = 8_000;

/** Follows a maps.app.goo.gl-style short link server-side (CORS blocks this from the browser) and extracts its coordinates. */
export async function resolveLocationLink(url: string): Promise<Coordinates | null> {
  const request = api
    .post<{ latitude: number; longitude: number }>('/v1/customers/resolve-location-link', { url })
    .then((response) => (response.data ? { lat: response.data.latitude, lng: response.data.longitude } : null))
    .catch(() => null);

  // The underlying fetch has no cancellation hook here, so this doesn't abort
  // the request — it just stops the UI from waiting on it past a few seconds.
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), RESOLVE_TIMEOUT_MS));

  return Promise.race([request, timeout]);
}
