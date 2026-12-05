// server/swiftly.js
// Proxy for Swiftly's API, used only if the browser can't call api.goswift.ly
// directly (CORS). /api/swiftly?path=real-time/lametro-rail/predictions?stop=…
// Only the Swiftly agencies named in agencies.json are allowed.
import { AGENCY_DATA } from "./agencies.js";

const BASE = "https://api.goswift.ly/";
const KEY = process.env.SWIFTLY_API_KEY || "a083dc68622b251fd4fa2a63e055c3c9";
export const SWIFTLY_KEYS = new Set(
  Object.values(AGENCY_DATA)
    .filter((a) => a.predictions === "swiftly")
    .flatMap((a) => (typeof a.swiftly === "string" ? [a.swiftly] : Object.values(a.swiftly || {})))
);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ALLOWED = new RegExp(`^(real-time|info)/(${[...SWIFTLY_KEYS].map(escape).join("|")})/[a-z-]+(\\?.*)?$`);

export async function swiftlyProxy(req, res) {
  const path = String(req.query.path || "");
  if (!ALLOWED.test(path)) {
    res.status(400).json({ success: false, error: "unsupported path" });
    return;
  }
  try {
    const upstream = await fetch(BASE + path, { headers: { Authorization: KEY } });
    const body = await upstream.text();
    res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/json");
    res.setHeader("Cache-Control", path.startsWith("info/") ? "s-maxage=3600" : "s-maxage=10");
    res.status(upstream.status).send(body);
  } catch (err) {
    res.status(502).json({ success: false, error: String(err) });
  }
}
