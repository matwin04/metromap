// /agencies/{id}/schedules: the timetable of a route, one day and one direction at a time.

const shortClock = (s) => dayClock(s).replace(/ (A|P)M/, (m, x) => x.toLowerCase());

function schedulePage([summary, { routes }]) {
  const expired = !summary.end || summary.end < summary.today;
  const listed = routes.filter((r) => r.trips).concat(routes.filter((r) => !r.trips));
  let route = routes.some((r) => r.id === params.get("route")) ? params.get("route") : listed[0]?.id;
  let date = /^\d{8}$/.test(params.get("date") || "") ? params.get("date") : summary.today;
  let dir = params.get("dir");

  const iso = (d) => (d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : "");
  CONTENT.innerHTML = `
    ${summary.start && summary.end ? `<p class="${expired ? "notice" : "count"}">${expired ? "This schedule has expired. It covered" : "Schedule covers"} ${fullDate(summary.start)} to ${fullDate(summary.end)}.</p>` : ""}
    <div class="filters">
      <select class="form-select" id="route" aria-label="Route">${routeOptions(routes, route)}</select>
      <input type="date" class="form-control" id="date" aria-label="Date" value="${iso(date)}" min="${iso(summary.start)}" max="${iso(summary.end)}" />
    </div>
    <div class="days" role="group" aria-label="Day">${summary.days
      .slice(0, 7)
      .map((d) => `<button type="button" data-day="${d.date}"><strong>${esc(d.date === summary.today ? "Today" : `${dayName(d.date, { weekday: "short" })} ${Number(d.date.slice(6))}`)}</strong>${d.trips ? `${formatCount(d.trips)} trips` : "No service"}</button>`)
      .join("")}</div>
    <div id="timetable"></div>`;
  const node = document.getElementById("timetable");
  const dateInput = document.getElementById("date");

  function draw(data) {
    const look = routeLook(data.route);
    const found = data.directions.findIndex((d) => d.dir === dir);
    const d = data.directions[Math.max(0, found)];
    node.innerHTML = `
      <header class="item-head">${badge(data.route)}<div><h2>${esc(look.name)}</h2><p>${esc(dayName(data.date, { weekday: "long", month: "long", day: "numeric" }))}</p></div></header>
      <div class="btn-group ways" role="group" aria-label="Direction">${data.directions.map((x) => `<button type="button" class="btn btn-outline-secondary${x === d ? " active" : ""}" aria-pressed="${x === d}" data-dir="${esc(x.dir)}">${esc(x.headsign ? `To ${x.headsign}` : "Trips")}</button>`).join("")}</div>
      ${d?.trips.length ? table(d, data) : `<p class="empty">No trips ${data.date === data.today ? "today" : "that day"}.</p>`}`;
    node.querySelectorAll("[data-dir]").forEach((b) =>
      b.addEventListener("click", () => {
        dir = b.dataset.dir;
        setParam("dir", dir);
        draw(data);
      })
    );
    // start at the next trip, not at 4 AM
    const box = node.querySelector(".timetable");
    const next = box?.querySelector("th.next");
    if (next) box.scrollLeft = next.offsetLeft - box.querySelector("tbody th").offsetWidth;
  }

  // Stops down the side, a column for each trip.
  function table(d, data) {
    const now = data.date === data.today ? Date.now() / 1000 - data.dayStart : -Infinity;
    const next = d.trips.findIndex((t) => t.times.some((x) => x != null && x >= now));
    const cell = (x) => (x == null ? `<td aria-label="Doesn’t stop">·</td>` : `<td${x < now ? ` class="past"` : ""}>${shortClock(x)}</td>`);
    return `
      <p class="count">${plural(d.trips.length, "trip")}. Pick the top of a column to see that trip.</p>
      <div class="timetable" tabindex="0" role="region" aria-label="Timetable">
        <table>
          <thead><tr><th scope="col">Stop</th>${d.trips
            .map((t, i) => {
              const first = t.times.find((x) => x != null);
              const label = `${first == null ? "Trip" : `${shortClock(first)} trip`}${t.headsign ? ` to ${t.headsign}` : ""}`;
              return `<th scope="col"${i === next && now > 0 ? ` class="next"` : ""}><a href="${esc(link("trips", t.id))}?date=${data.date}" title="${esc(label)}" aria-label="${esc(label)}"><i class="mdi mdi-arrow-top-right" aria-hidden="true"></i></a></th>`;
            })
            .join("")}</tr></thead>
          <tbody>${d.stops.map((s, i) => `<tr><th scope="row"><a href="${esc(link("stops", s.id))}">${esc(s.name)}</a></th>${d.trips.map((t) => cell(t.times[i])).join("")}</tr>`).join("")}</tbody>
        </table>
      </div>`;
  }

  let asked = 0;
  async function show() {
    const mine = ++asked;
    setParam("route", route);
    setParam("date", date === summary.today ? "" : date);
    dateInput.value = iso(date);
    CONTENT.querySelectorAll("[data-day]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.day === date));
    if (!route) return (node.innerHTML = `<p class="empty">The schedule has no routes.</p>`);
    try {
      const data = await api(`routes/${encodeURIComponent(route)}?date=${date}`);
      if (mine === asked) draw(data);
    } catch (err) {
      console.error(err);
      if (mine === asked) node.innerHTML = `<p class="notice" role="alert">Couldn’t load the timetable: ${esc(err.message)}.</p>`;
    }
  }
  document.getElementById("route").addEventListener("change", (e) => {
    route = e.target.value;
    dir = null;
    setParam("dir", "");
    show();
  });
  dateInput.addEventListener("change", () => {
    if (!dateInput.value) return;
    date = dateInput.value.replaceAll("-", "");
    show();
  });
  CONTENT.querySelectorAll("[data-day]").forEach((b) =>
    b.addEventListener("click", () => {
      date = b.dataset.day;
      show();
    })
  );
  show();
}

load(() => Promise.all([api("summary"), api("routes")]), schedulePage);
