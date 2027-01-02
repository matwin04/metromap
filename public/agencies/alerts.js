// /agencies/{id}/alerts: the agency's service alerts.

const when = (unix) => new Date(unix * 1000).toLocaleDateString("en-US", { timeZone: ZONE, month: "short", day: "numeric", year: "numeric" });

function period(p, now) {
  if (!p) return "";
  const start = p.start && p.start > now ? `Starts ${when(p.start)}` : p.start ? `Since ${when(p.start)}` : "";
  const end = p.end && p.end < now + 5 * 365 * 86400 ? `until ${when(p.end)}` : ""; // some feeds "end" decades out
  const text = [start, end].filter(Boolean).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function alertsPage({ now, routes, alerts }) {
  CONTENT.innerHTML = `<p class="count" data-updated>${plural(alerts.length, "alert")}, updated ${clock(now)}</p>` + (alerts.length ? "" : `<p class="empty">No alerts right now.</p>`) +
    alerts
      .map((a) => `
        <article class="feed-card alert-card">
          <h2>${esc(a.title || "Service alert")}</h2>
          <p class="count">${esc(period(a.period, now))}</p>
          ${a.routes.length ? `<p class="badges">${a.routes.map((r) => badge(routes[r])).join("")}</p>` : ""}
          ${a.body && a.body !== a.title ? `<p class="alert-body">${esc(a.body)}</p>` : ""}
          ${a.stops.length ? `<p>${a.stops.slice(0, 12).map((s) => `<a href="${esc(link("stops", s.id))}">${esc(s.name)}</a>`).join(", ")}${a.stops.length > 12 ? ` and ${a.stops.length - 12} more` : ""}</p>` : ""}
          ${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noreferrer">More from ${esc(AGENCY.name)}</a>` : ""}
        </article>`)
      .join("");
}

load(() => api("alerts"), alertsPage, { every: 60000 });
