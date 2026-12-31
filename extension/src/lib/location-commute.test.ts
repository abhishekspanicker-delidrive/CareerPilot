import { describe, expect, it } from 'vitest';
import { evaluateCommuteRadius, KNOWN_CITIES } from './location-commute';

describe('evaluateCommuteRadius', () => {
  it('exposes known cities for the UI selector', () => {
    expect(KNOWN_CITIES.length).toBeGreaterThan(10);
    expect(KNOWN_CITIES.some((c) => c.name === 'Bengaluru')).toBe(true);
  });

  it('matches exact city and common aliases like Bangalore <-> Bengaluru', () => {
    const direct = evaluateCommuteRadius('Bengaluru', 25, 'Bengaluru, Karnataka, India');
    expect(direct.withinRadius).toBe(true);
    expect(direct.distanceKm).toBe(0);

    const alias = evaluateCommuteRadius('Bangalore', 25, 'Bengaluru, Karnataka, India');
    expect(alias.withinRadius).toBe(true);
  });

  it('accepts nearby metro cities within radius (Noida <-> Gurugram within 50 km)', () => {
    const nearby = evaluateCommuteRadius('Noida', 50, 'Gurugram, Haryana, India');
    expect(nearby.withinRadius).toBe(true);
    expect(nearby.distanceKm).not.toBeNull();
    expect(nearby.distanceKm as number).toBeLessThanOrEqual(50);
  });

  it('rejects distant cities outside radius (Pune <-> Mumbai with 50 km radius)', () => {
    const far = evaluateCommuteRadius('Pune', 50, 'Mumbai, Maharashtra, India');
    expect(far.withinRadius).toBe(false);
    expect(far.distanceKm).not.toBeNull();
    expect(far.distanceKm as number).toBeGreaterThan(50);
  });

  it('returns withinRadius: null when city or job location cannot be resolved', () => {
    const unknown = evaluateCommuteRadius('Bengaluru', 25, 'Mars Colony');
    expect(unknown.withinRadius).toBeNull();

    const empty = evaluateCommuteRadius('', 25, 'Bengaluru');
    expect(empty.withinRadius).toBeNull();
  });
});
