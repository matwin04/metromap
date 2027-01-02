// /agencies/{id}/trips/{trip}: one trip's stops, with predicted times and where the vehicle is.

let tripMap = null;

function tripPage(t) {
  const look = routeLook(t.route);
  if (!tripMap) {
    document.title = `${look.name}${t.headsign ? ` to ${t.headsign}` : ""} · ${AGENCY.name}`;
    CONTENT.innerHTML = `
      <header class="item-head">${badge(t.route)}<div><h2>${esc(t.headsign ? `To ${t.headsign}` : look.name)}</h2><p>${esc(look.name)}, ${esc(dayName(t.date))}</p></div></header>
      <p id="state"></p>
      <div class="small-map" id="map-trip" aria-label="Map of this trip"></div>
      <h3>${esc(PAGE.stopsWord)}</h3>
      <ol class="line-stops timed" id="stops" style="--route:${esc(look.color)}"></ol>`;
    tripMap = smallMap(document.getElementById("map-trip"));
  }
  const at = (s) => s.time ?? s.scheduled;
  // Stops are behind it once their time has passed, and so is every stop before one of those.
  const done = t.stops.reduce((last, s, i) => (at(s) != null && at(s) < t.now - 30 ? i : last), -1);
  const next = t.stops.find((s, i) => i > done && !s.skipped);
  const started = done >= 0 || t.vehicle;
  const state = t.canceled ? "" : t.vehicle ? `Vehicle ${t.vehicle.label}${t.vehicle.time ? `, ${ago(t.vehicle.time, t.now)}` : ""}` : !next ? "This trip has finished." : t.live ? "" : started ? "No live data for this trip." : "Not running yet.";
  const showBadge = t.canceled || (next && (t.live || started));
  document.getElementById("state").innerHTML = `${showBadge ? delayBadge({ delay: next?.delay, canceled: t.canceled, live: next?.time != null }) : ""} <span data-updated>${esc(state)}</span>`;

  document.getElementById("stops").innerHTML = t.stops
    .map((s, i) => {
      const moved = s.time != null && s.scheduled != null && Math.abs(s.time - s.scheduled) >= 60;
      const time = at(s) == null ? "" : `${moved ? `<s>${clock(s.scheduled)}</s> ` : ""}<strong>${clock(at(s))}</strong>`;
      const off = s.skipped || t.canceled;
      return `<li class="${i <= done ? "done" : ""}${s === next && !off ? " next" : ""}${off ? " off" : ""}">${s.id ? `<a href="${esc(link("stops", s.id))}">${esc(s.name)}</a>` : esc(s.name)}<span>${s.skipped ? "Skipped" : time}</span></li>`;
    })
    .join("");
  const items = t.stops.map((s) => (s.id ? stopItem(s) : { ...s, label: esc(s.name) }));
  if (t.vehicle) items.push(vehicleItem({ ...t.vehicle, headsign: t.headsign }, t.route, t.now));
  tripMap.draw(items, { color: look.color, key: "trip" });
}

const day = params.get("date");
load(() => api(`trips/${encodeURIComponent(PAGE.item)}${day ? `?date=${encodeURIComponent(day)}` : ""}`), tripPage, { every: LIVE_REFRESH_MS });
