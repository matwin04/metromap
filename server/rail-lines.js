// rail-lines.js
// The tracks to draw for an agency's rail routes, worked out from its static GTFS
// (shapes.txt). Raw shapes repeat the same track for each direction and short turn,
// and lines that share track sit exactly on top of each other. So each route keeps
// one copy of its track plus any branches, and each stretch says how many earlier
// lines already run there, for the map to draw in alternating colours.

const STEP_M = 25; // spacing used to compare tracks
const SAME_ROUTE_M = 60; // both directions' tracks count as one line within this
const SHARED_M = 60; // two lines this close share the track
const MIN_RUN_M = 300; // shorter stretches are crossings or noise
const SIMPLIFY_M = 4;
const STOP_NEAR_M = 500; // a shape passes a station within this
const MIN_COVERAGE = 0.75; // a guessed shape must pass this share of the route's stations

// What runs on a route, from GTFS route_type (and its extended types): the map's mode filter.
export function routeKind(type) {
  if (type === "") return "bus";
  const t = Number(type);
  if (t === 1 || (t >= 400 && t < 500)) return "subway";
  if (t === 0 || t === 5 || (t >= 900 && t < 1000)) return "lightrail";
  if (t === 2 || t === 12 || (t >= 100 && t < 200)) return "rail";
  return "bus";
}

// Flat x/y metres, accurate enough at city scale.
const LAT_M = 111320;
const LON_M = LAT_M * Math.cos((34 * Math.PI) / 180);
const toXY = ([lat, lon]) => [lon * LON_M, lat * LAT_M];
const toLatLon = ([x, y]) => [Math.round((y / LAT_M) * 1e5) / 1e5, Math.round((x / LON_M) * 1e5) / 1e5];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function lengthOf(points) {
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += dist(points[i - 1], points[i]);
  return sum;
}

// Adds points so none are more than STEP_M apart.
function densify(points) {
  const out = points.slice(0, 1);
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const n = Math.ceil(dist(a, b) / STEP_M);
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

// Douglas-Peucker
function simplify(points) {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop();
    const [a, b] = [points[from], points[to]];
    const len2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    let worst = SIMPLIFY_M;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const p = points[i];
      const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / len2)) : 0;
      const d = dist(p, [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      if (d > worst) [worst, at] = [d, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    stack.push([from, at], [at, to]);
  }
  return points.filter((_, i) => keep[i]);
}

// Points already drawn, in a grid, each tagged with the line it belongs to.
function trackIndex(cell) {
  const grid = new Map();
  const key = (x, y) => `${x},${y}`;
  return {
    add(points, tag) {
      for (const p of points) {
        const k = key(Math.floor(p[0] / cell), Math.floor(p[1] / cell));
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push([p, tag]);
      }
    },
    // how many different lines pass within `cell` metres
    count(p) {
      const [x, y] = [Math.floor(p[0] / cell), Math.floor(p[1] / cell)];
      const tags = new Set();
      for (let i = x - 1; i <= x + 1; i++) {
        for (let j = y - 1; j <= y + 1; j++) {
          for (const [q, tag] of grid.get(key(i, j)) || []) if (!tags.has(tag) && dist(p, q) <= cell) tags.add(tag);
        }
      }
      return tags.size;
    }
  };
}

// Cuts a track wherever the number of lines already there changes: [{ n, points }],
// neighbours sharing their end point. Stretches too short to matter join the one before.
function runs(points, index) {
  const out = [];
  for (const p of points) {
    const n = index.count(p);
    const last = out[out.length - 1];
    if (last?.n === n) last.points.push(p);
    else out.push({ n, points: [p] });
  }
  const merged = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && (last.n === r.n || r.points.length * STEP_M < MIN_RUN_M)) last.points.push(...r.points);
    else if (last && last.points.length * STEP_M < MIN_RUN_M) {
      last.points.push(...r.points);
      last.n = r.n;
    } else merged.push({ n: r.n, points: [...r.points] });
  }
  for (let i = 1; i < merged.length; i++) merged[i].points.unshift(merged[i - 1].points.at(-1));
  return merged;
}

// Metrolink's trips don't name their shape. Take the shortest unclaimed one that passes
// the route's stations, else join the stations up.
function guessShape(stations, shapes) {
  let best = null;
  for (const shape of shapes) {
    const near = stations.filter((s) => shape.some((p) => dist(p, s) <= STOP_NEAR_M)).length / stations.length;
    const length = lengthOf(shape);
    if (near >= MIN_COVERAGE && (!best || near > best.near || (near === best.near && length < best.length))) best = { near, length, shape };
  }
  return best?.shape || stations;
}

// routes: [{ id, name, color, kind, shapeIds, stations: [[lat, lon], …] }], in drawing order
// shapes: Map(shape id -> [[lat, lon], …])
// Returns [{ route, name, color, kind, paths: [{ shared, points }] }].
export function railLines(routes, shapes) {
  const tracks = new Map([...shapes].filter(([, pts]) => pts.length > 1).map(([id, pts]) => [id, densify(pts.map(toXY))]));
  const claimed = new Set(routes.flatMap((r) => r.shapeIds));
  const spare = [...tracks].filter(([id]) => !claimed.has(id)).map(([, points]) => points);
  const drawn = trackIndex(SHARED_M);
  const lines = [];

  for (const r of routes) {
    let own = r.shapeIds.map((id) => tracks.get(id)).filter(Boolean);
    if (!own.length && r.stations.length > 1) own = [densify(guessShape(r.stations.map(toXY), spare))];
    if (!own.length) continue;
    own.sort((a, b) => b.length - a.length);

    const mine = trackIndex(SAME_ROUTE_M);
    const parts = [];
    for (const track of own) {
      const fresh = parts.length ? runs(track, mine).filter((run) => !run.n && run.points.length * STEP_M >= MIN_RUN_M) : [{ points: track }];
      for (const { points } of fresh) {
        parts.push(points);
        mine.add(points, 0);
      }
    }
    const paths = parts.flatMap((points) => runs(points, drawn)).map((run) => ({ shared: run.n, points: simplify(run.points).map(toLatLon) }));
    for (const points of parts) drawn.add(points, r.id);
    lines.push({ route: r.id, name: r.name, color: r.color, kind: r.kind, paths });
  }
  return lines;
}
