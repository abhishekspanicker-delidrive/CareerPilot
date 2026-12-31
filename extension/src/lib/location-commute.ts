export interface LatLon {
  lat: number;
  lon: number;
}

const CITY_ALIASES: Record<string, string> = {
  bangalore: 'bengaluru',
  bengaluru: 'bengaluru',
  cochin: 'kochi',
  kochi: 'kochi',
  trivandrum: 'thiruvananthapuram',
  thiruvananthapuram: 'thiruvananthapuram',
  calicut: 'kozhikode',
  kozhikode: 'kozhikode',
  bombay: 'mumbai',
  mumbai: 'mumbai',
  madras: 'chennai',
  chennai: 'chennai',
  calcutta: 'kolkata',
  kolkata: 'kolkata',
  gurgaon: 'gurugram',
  gurugram: 'gurugram',
  'new delhi': 'delhi',
  delhi: 'delhi',
  mysore: 'mysuru',
  mysuru: 'mysuru',
  mangalore: 'mangaluru',
  mangaluru: 'mangaluru',
  pondicherry: 'puducherry',
  puducherry: 'puducherry',
  baroda: 'vadodara',
  vadodara: 'vadodara',
  vizag: 'visakhapatnam',
  visakhapatnam: 'visakhapatnam',
  nyc: 'new york',
  'new york city': 'new york',
  sf: 'san francisco',
  'bay area': 'san francisco',
};

export const KNOWN_CITIES: Array<{ name: string; lat: number; lon: number }> = [
  // India
  { name: 'Bengaluru', lat: 12.9716, lon: 77.5946 },
  { name: 'Kochi', lat: 9.9312, lon: 76.2673 },
  { name: 'Thiruvananthapuram', lat: 8.5241, lon: 76.9366 },
  { name: 'Kozhikode', lat: 11.2588, lon: 75.7804 },
  { name: 'Chennai', lat: 13.0827, lon: 80.2707 },
  { name: 'Hyderabad', lat: 17.385, lon: 78.4867 },
  { name: 'Mumbai', lat: 19.076, lon: 72.8777 },
  { name: 'Navi Mumbai', lat: 19.033, lon: 73.0297 },
  { name: 'Thane', lat: 19.2183, lon: 72.9781 },
  { name: 'Pune', lat: 18.5204, lon: 73.8567 },
  { name: 'Delhi', lat: 28.6139, lon: 77.209 },
  { name: 'Gurugram', lat: 28.4595, lon: 77.0266 },
  { name: 'Noida', lat: 28.5355, lon: 77.391 },
  { name: 'Greater Noida', lat: 28.4744, lon: 77.504 },
  { name: 'Faridabad', lat: 28.4089, lon: 77.3178 },
  { name: 'Ghaziabad', lat: 28.6692, lon: 77.4538 },
  { name: 'Kolkata', lat: 22.5726, lon: 88.3639 },
  { name: 'Ahmedabad', lat: 23.0225, lon: 72.5714 },
  { name: 'Gandhinagar', lat: 23.2156, lon: 72.6369 },
  { name: 'Jaipur', lat: 26.9124, lon: 75.7873 },
  { name: 'Chandigarh', lat: 30.7333, lon: 76.7794 },
  { name: 'Mohali', lat: 30.7046, lon: 76.7179 },
  { name: 'Coimbatore', lat: 11.0168, lon: 76.9558 },
  { name: 'Mysuru', lat: 12.2958, lon: 76.6394 },
  { name: 'Mangaluru', lat: 12.9141, lon: 74.856 },
  { name: 'Indore', lat: 22.7196, lon: 75.8577 },
  { name: 'Bhubaneswar', lat: 20.2961, lon: 85.8245 },
  { name: 'Nagpur', lat: 21.1458, lon: 79.0882 },
  { name: 'Surat', lat: 21.1702, lon: 72.8311 },
  { name: 'Vadodara', lat: 22.3072, lon: 73.1812 },
  { name: 'Visakhapatnam', lat: 17.6868, lon: 83.2185 },
  { name: 'Lucknow', lat: 26.8467, lon: 80.9462 },
  // Global hubs
  { name: 'New York', lat: 40.7128, lon: -74.006 },
  { name: 'Jersey City', lat: 40.7178, lon: -74.0431 },
  { name: 'San Francisco', lat: 37.7749, lon: -122.4194 },
  { name: 'San Jose', lat: 37.3382, lon: -121.8863 },
  { name: 'Palo Alto', lat: 37.4419, lon: -122.143 },
  { name: 'Mountain View', lat: 37.3861, lon: -122.0839 },
  { name: 'Sunnyvale', lat: 37.3688, lon: -122.0363 },
  { name: 'Oakland', lat: 37.8044, lon: -122.2712 },
  { name: 'Seattle', lat: 47.6062, lon: -122.3321 },
  { name: 'Bellevue', lat: 47.6101, lon: -122.2015 },
  { name: 'Austin', lat: 30.2672, lon: -97.7431 },
  { name: 'Boston', lat: 42.3601, lon: -71.0589 },
  { name: 'Chicago', lat: 41.8781, lon: -87.6298 },
  { name: 'Los Angeles', lat: 34.0522, lon: -118.2437 },
  { name: 'Toronto', lat: 43.6532, lon: -79.3832 },
  { name: 'Mississauga', lat: 43.589, lon: -79.6441 },
  { name: 'Vancouver', lat: 49.2827, lon: -123.1207 },
  { name: 'London', lat: 51.5072, lon: -0.1276 },
  { name: 'Reading', lat: 51.4543, lon: -0.9781 },
  { name: 'Manchester', lat: 53.4808, lon: -2.2426 },
  { name: 'Dublin', lat: 53.3498, lon: -6.2603 },
  { name: 'Berlin', lat: 52.52, lon: 13.405 },
  { name: 'Munich', lat: 48.1351, lon: 11.582 },
  { name: 'Amsterdam', lat: 52.3676, lon: 4.9041 },
  { name: 'Singapore', lat: 1.3521, lon: 103.8198 },
  { name: 'Dubai', lat: 25.2048, lon: 55.2708 },
  { name: 'Sydney', lat: -33.8688, lon: 151.2093 },
  { name: 'Melbourne', lat: -37.8136, lon: 144.9631 },
];

const COORD_MAP: Record<string, LatLon> = Object.fromEntries(
  KNOWN_CITIES.map((c) => [c.name.toLowerCase(), { lat: c.lat, lon: c.lon }]),
);

function normalizeCityToken(raw: string): string {
  const lower = raw.toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  return CITY_ALIASES[lower] ?? lower;
}

export function resolveCityCoordinates(locationText: string): {
  city: string;
  coords: LatLon;
} | null {
  const lower = locationText.toLowerCase();
  // Check comma/pipe-separated segments first (e.g., "Whitefield, Bengaluru, Karnataka")
  const segments = lower
    .split(/[,|/\-()]+/)
    .map((s) => normalizeCityToken(s))
    .filter(Boolean);

  for (const seg of segments) {
    const coords = COORD_MAP[seg];
    if (coords) return { city: seg, coords };
  }

  // Fallback: match known city or alias anywhere in the string by word boundary
  for (const [alias, canonical] of Object.entries(CITY_ALIASES)) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|\\W)${escaped}(?:$|\\W)`, 'i').test(lower)) {
      const coords = COORD_MAP[canonical];
      if (coords) return { city: canonical, coords };
    }
  }

  for (const cityEntry of KNOWN_CITIES) {
    const key = cityEntry.name.toLowerCase();
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|\\W)${escaped}(?:$|\\W)`, 'i').test(lower)) {
      return { city: key, coords: { lat: cityEntry.lat, lon: cityEntry.lon } };
    }
  }

  return null;
}

export function haversineKm(a: LatLon, b: LatLon): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinDLon * sinDLon;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type CommuteMatchResult =
  | { withinRadius: true; distanceKm: number; reason: string }
  | { withinRadius: false; distanceKm: number | null; reason: string }
  | { withinRadius: null; distanceKm: null; reason: string };

export function evaluateCommuteRadius(
  commuteCity: string,
  radiusKm: number,
  jobLocation: string,
): CommuteMatchResult {
  const homeRaw = commuteCity.trim();
  const jobRaw = jobLocation.trim();
  if (!homeRaw || !jobRaw) {
    return {
      withinRadius: null,
      distanceKm: null,
      reason: 'Missing commute city or job location.',
    };
  }

  const homeNorm = normalizeCityToken(homeRaw);
  const jobLower = jobRaw.toLowerCase();

  // Direct city/alias match inside job location (0 km)
  const homeAliases = Object.entries(CITY_ALIASES)
    .filter(([, canon]) => canon === homeNorm)
    .map(([alias]) => alias);
  const matchTerms = Array.from(new Set([homeNorm, homeRaw.toLowerCase(), ...homeAliases]));
  for (const term of matchTerms) {
    if (term.length < 2) continue;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|\\W)${escaped}(?:$|\\W)`, 'i').test(jobLower)) {
      return {
        withinRadius: true,
        distanceKm: 0,
        reason: `Job location "${jobRaw}" matches ${homeRaw}.`,
      };
    }
  }

  const homeResolved = resolveCityCoordinates(homeRaw);
  const jobResolved = resolveCityCoordinates(jobRaw);

  if (!homeResolved || !jobResolved) {
    return {
      withinRadius: null,
      distanceKm: null,
      reason: `Could not compare distance between "${homeRaw}" and "${jobRaw}".`,
    };
  }

  const dist = Math.round(haversineKm(homeResolved.coords, jobResolved.coords));
  if (dist <= radiusKm) {
    return {
      withinRadius: true,
      distanceKm: dist,
      reason: `Job is ~${dist} km from ${homeRaw} (within ${radiusKm} km radius).`,
    };
  }

  return {
    withinRadius: false,
    distanceKm: dist,
    reason: `Job is ~${dist} km from ${homeRaw} (outside ${radiusKm} km radius).`,
  };
}
