// Multi drone-port coverage model (pure functions, no DOM).
import { distanceKm } from './geo.mjs';

export const MAX_PORTS = 8;
export const MIN_RADIUS_KM = 1;
export const MAX_RADIUS_KM = 300;

/**
 * One colour per port slot. `dark` is used on the dark / satellite basemaps, `light` on the light
 * "Plan" basemap and in print, where pale colours would not be readable. `ink` is the text colour
 * drawn on top of each variant.
 */
export const PORT_COLORS = [
  { dark: '#c5f82a', light: '#a21caf' },
  { dark: '#ffb547', light: '#c2410c' },
  { dark: '#ff7ac6', light: '#be123c' },
  { dark: '#56d3ff', light: '#0369a1' },
  { dark: '#b69cff', light: '#6d28d9' },
  { dark: '#5eead4', light: '#0f766e' },
  { dark: '#f8fafc', light: '#1e293b' },
  { dark: '#fde047', light: '#854d0e' }
];
export const PORT_INK = { dark: '#0b1000', light: '#ffffff' };

export function portColor(port, variant = 'dark') {
  return PORT_COLORS[port.slot % PORT_COLORS.length][variant];
}

/** Lowest free slot (0-based) so that deleting then adding a port reuses its number and colour. */
export function nextPortSlot(ports, max = MAX_PORTS) {
  const used = new Set(ports.map(port => port.slot));
  for (let slot = 0; slot < max; slot++) if (!used.has(slot)) return slot;
  return -1;
}

export function isValidRadius(km) {
  return Number.isFinite(km) && km >= MIN_RADIUS_KM && km <= MAX_RADIUS_KM;
}

/**
 * Assesses one point against every port.
 * - `covering`: ports whose radius reaches the point, nearest first;
 * - `serving`: the nearest covering port (the one expected to deliver), or null;
 * - `nearest`: the nearest port overall, covering or not (null without ports).
 */
export function assessPoint(point, ports) {
  let nearest = null;
  const covering = [];
  for (const port of ports) {
    const distance = distanceKm(port.coordinates, point);
    if (!nearest || distance < nearest.distance) nearest = { port, distance };
    if (distance <= port.radiusKm) covering.push({ port, distance });
  }
  covering.sort((a, b) => a.distance - b.distance);
  return { nearest, covering, serving: covering[0] ?? null };
}

/**
 * Assesses a CSB, honouring districts excluded from the study.
 * A CSB of an excluded district is never covered: `covering` / `serving` are emptied, while
 * `inRange` keeps the ports that would have covered it (to report what the exclusion removes).
 * CSB without a known district cannot be excluded.
 */
export function assessCsb(csb, ports, excludedDistricts = new Set()) {
  const assessment = assessPoint(csb.coordinates, ports);
  const inRange = assessment.covering;
  const excluded = inRange.length > 0 && Boolean(csb.district) && excludedDistricts.has(csb.district);
  return excluded
    ? { ...assessment, covering: [], serving: null, inRange, excluded: true }
    : { ...assessment, inRange, excluded: false };
}

/**
 * Per-port statistics from point assessments.
 * covered: points within the port radius; exclusive: covered by this port only.
 */
export function summarizePorts(assessments, ports) {
  const stats = new Map(ports.map(port => [port.id, { covered: 0, exclusive: 0, served: 0 }]));
  let covered = 0;
  let overlap = 0;
  for (const { covering, serving } of assessments) {
    if (!covering.length) continue;
    covered++;
    if (covering.length > 1) overlap++;
    for (const { port } of covering) stats.get(port.id).covered++;
    if (covering.length === 1) stats.get(covering[0].port.id).exclusive++;
    stats.get(serving.port.id).served++;
  }
  return { covered, overlap, perPort: stats };
}
