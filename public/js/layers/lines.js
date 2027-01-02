// =========================
// RAIL LINES
// Every rail route (subway, light rail, commuter rail), drawn straight from the points
// in its agency's GTFS shapes.txt, by way of the server's /api/static/{agency}/lines. Drawn
// while the "Rail lines" layer, the agency's feed and the line's mode are all on.
// =========================

const railLines = {}; // mode -> [{ kind, paths: [polyline] }], null while it's loading
let linesOn = false;

const lineWeight = () => (map.getZoom() >= DETAIL_ZOOM ? 6 : map.getZoom() >= LABEL_ZOOM ? 5 : 3.5);

function buildLine(mode, line) {
  const route = routeFor(mode, line.route);
  const color = (mode === "rail" && route?.color) || line.color || GTFS_RT_AGENCIES[mode].color;
  const name = mode === "rail" && route ? route.name : line.name;
  return {
    kind: line.kind,
    // on the stops' canvas, so stops stay clickable on top of the lines
    paths: line.shapes.map(({ points }) =>
      // smoothFactor 0: Leaflet would otherwise drop points when zoomed out
      L.polyline(points, { renderer: stopRenderer, color, weight: lineWeight(), smoothFactor: 0 }).bindTooltip(
        `<strong>${esc(name)}</strong> · ${esc(GTFS_RT_AGENCIES[mode].name)}`,
        { sticky: true }
      )
    )
  };
}

async function loadLines(mode) {
  if (mode in railLines) return;
  railLines[mode] = null;
  try {
    const data = await fetchJson(`${STATIC_API}/${encodeURIComponent(mode)}/lines`);
    railLines[mode] = data.lines.map((line) => buildLine(mode, line));
    renderLines();
  } catch (err) {
    console.error("Rail lines failed to load:", err);
    delete railLines[mode]; // try again the next time a layer changes
  }
}

function renderLines() {
  const show = [];
  for (const mode of MODES) {
    const modeOn = linesOn && shownLayers[mode];
    if (modeOn && feedKinds(mode).some((k) => k !== "bus")) loadLines(mode);
    for (const line of railLines[mode] || []) {
      if (modeOn && kindOn(line.kind)) show.push(...line.paths);
      else line.paths.forEach((p) => layers.lines.removeLayer(p));
    }
  }
  // Last to first, each to the back, so all of them are under the stops.
  for (const p of show.reverse()) {
    if (!layers.lines.hasLayer(p)) layers.lines.addLayer(p);
    p.bringToBack();
  }
  if (linesOn) setLayerCount("lines", "");
}

function restyleLines() {
  for (const line of Object.values(railLines).flatMap((l) => l || [])) line.paths.forEach((p) => p.setStyle({ weight: lineWeight() }));
}

function startLines() {
  linesOn = true;
}

function stopLines() {
  linesOn = false;
}
