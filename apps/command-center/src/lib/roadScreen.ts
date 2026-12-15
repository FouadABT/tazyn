import type { Geography, HeightField } from "./geo/height";

type Link = [number, number, number, number];
type Path = (number | null)[];
const radius = 4; // metres on each side of the centreline, with a round cap at each end

function terrain(field: HeightField, [ax, ay, bx, by]: Link) {
  const { x0, y0, step, cols, rows } = field;
  const inside = (x: number, y: number) =>
    x >= x0 && y >= y0 && x <= x0 + (cols - 1) * step && y <= y0 + (rows - 1) * step;
  const dx = bx - ax,
    dy = by - ay,
    length = Math.hypot(dx, dy);
  // HeightField.at clamps outside the DEM. Refuse those links before sampling.
  if (!inside(ax, ay) || !inside(bx, by) || !length)
    throw new RangeError("A road link needs two distinct points within the terrain grid.");

  // The mesh is planar between grid lines and SW–NE diagonals (x - y = constant).
  // Sampling those crossings avoids averaging a short uphill and downhill into a flat grade.
  const cuts = [1];
  function crossings(a: number, b: number) {
    for (let i = Math.floor(Math.min(a, b)) + 1; i < Math.max(a, b); i++) cuts.push((i - a) / (b - a));
  }
  const x = (ax - x0) / step,
    y = (ay - y0) / step;
  crossings(x, x + dx / step);
  crossings(y, y + dy / step);
  crossings(x - y, x - y + (dx - dy) / step);
  const start = field.at(ax, ay),
    end = field.at(bx, by);
  let previous = start,
    last = 0,
    peakGrade = 0;
  for (const t of cuts.sort((a, b) => a - b)) {
    if (t - last < 1e-10) continue; // coincident crossings at grid corners
    const z = t === 1 ? end : field.at(ax + dx * t, ay + dy * t);
    peakGrade = Math.max(peakGrade, (100 * Math.abs(z - previous)) / ((t - last) * length));
    previous = z;
    last = t;
  }
  if (!Number.isFinite(peakGrade) || !Number.isFinite(end - start))
    throw new RangeError("Missing terrain along a road link.");
  return { peakGrade, elevationChange: end - start };
}

function near(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax,
    dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 <= radius ** 2 + 1e-9;
}

function touches([ax, ay, bx, by]: Link, p: Path, closed: boolean) {
  const first = closed ? p.length - 2 : 0;
  let x = p[first]!,
    y = p[first + 1]!,
    inside = false;
  if (near(x, y, ax, ay, bx, by)) return true;
  for (let i = closed ? 1 : 2; i < p.length; i += 2) {
    const u = p[i]!,
      v = p[i + 1]!;
    // For non-crossing segments the closest pair includes at least one endpoint.
    if (near(u, v, ax, ay, bx, by) || near(ax, ay, x, y, u, v) || near(bx, by, x, y, u, v)) return true;
    const det = (bx - ax) * (v - y) - (by - ay) * (u - x);
    if (det !== 0) {
      const t = ((x - ax) * (v - y) - (y - ay) * (u - x)) / det;
      const s = ((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / det;
      if (t >= 0 && t <= 1 && s >= 0 && s <= 1) return true;
    }
    // A link wholly inside a large footprint may never approach an edge.
    if (closed && y > ay !== v > ay && ax < x + ((ay - y) * (u - x)) / (v - y)) inside = !inside;
    x = u;
    y = v;
  }
  return inside;
}

function counts(paths: Path[], closed: boolean, links: Link[]) {
  const candidates = links.map((link) => {
    const [ax, ay, bx, by] = link;
    const length = Math.hypot(bx - ax, by - ay);
    return {
      link,
      hits: 0,
      nx: (ay - by) / length,
      ny: (bx - ax) / length,
      left: Math.min(ax, bx) - radius,
      right: Math.max(ax, bx) + radius,
      bottom: Math.min(ay, by) - radius,
      top: Math.max(ay, by) + radius,
    };
  });
  for (const p of paths) {
    // Building rows start with height or null. Crossing rows are open XY polylines.
    let left = Infinity,
      right = -Infinity,
      bottom = Infinity,
      top = -Infinity;
    for (let i = closed ? 1 : 0; i < p.length; i += 2) {
      left = Math.min(left, p[i]!);
      right = Math.max(right, p[i]!);
      bottom = Math.min(bottom, p[i + 1]!);
      top = Math.max(top, p[i + 1]!);
    }
    const cx = (left + right) / 2,
      cy = (bottom + top) / 2;
    for (const c of candidates) {
      if (right < c.left || left > c.right || top < c.bottom || bottom > c.top) continue;
      // Long diagonal links can span the city. Reject boxes outside the narrow strip too.
      const distance = Math.abs((cx - c.link[0]) * c.nx + (cy - c.link[1]) * c.ny);
      if (distance > radius + Math.abs((right - cx) * c.nx) + Math.abs((top - cy) * c.ny) + 1e-9) continue;
      if (touches(c.link, p, closed)) c.hits++;
    }
  }
  return candidates.map((c) => c.hits);
}

/** Screen straight SUMO XY links against the local surface and mapped geometry.
 * Count each footprint or span once within 4 m, regardless of its height or layer.
 * Throws RangeError for an invalid link rather than extrapolating outside the DEM.
 */
export function screenLinks(geo: Geography, links: Link[]) {
  if (!links.length) return [];
  const profiles = links.map((link) => terrain(geo.field, link));
  const buildings = counts(geo.footprints.buildings, true, links);
  const spans = counts(
    geo.spans.map((s) => s.p),
    false,
    links,
  );
  return profiles.map((profile, i) => ({ ...profile, buildings: buildings[i]!, spans: spans[i]! }));
}
