// Yit's usage counter, a Cloudflare Worker. It keeps daily totals only: no event log, no user IDs, no IP addresses.
const REPO = "VijayarajParamasivam/yit", PACKAGE = "yit-mcp", SINCE = "2026-12-29"; // the day 4.0.0 came out
const FROM = ["npm", "mcpb", "other"], MOST = 240; // minutes in one message; Yit sends the rest later
const day = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", ...headers } });

async function listen(req, env) {
  // The address is only used here, to stop floods. It is never stored.
  if (!(await env.LIMIT.limit({ key: req.headers.get("CF-Connecting-IP") || "none" })).success) return json({ error: "slow down" }, 429);
  const text = await req.text();
  let m;
  try { m = text.length <= 300 && JSON.parse(text); } catch { /* refused below */ }
  if (!m || !Number.isInteger(m.minutes) || m.minutes < 1 || m.minutes > MOST || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(m.version) || !FROM.includes(m.from)) return json({ error: "not understood" }, 400);
  await env.DB.prepare(`INSERT INTO usage (day, version, source, minutes, installs, people) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
    ON CONFLICT DO UPDATE SET minutes = minutes + ?4, installs = installs + ?5, people = people + ?6`)
    .bind(day(), m.version, m.from, m.minutes, m.first === true ? 1 : 0, m.new_month === true ? 1 : 0).run();
  return json({ ok: true });
}

// Cloudflare's addresses are shared, so GitHub sometimes refuses one because of other people's requests.
export async function get(url, waits = [2000, 8000], ask = fetch) {
  for (let i = 0; ; i++) {
    try {
      const r = await ask(url, { headers: { "User-Agent": "yit-counter" }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i >= waits.length) throw e;
      await new Promise((done) => setTimeout(done, waits[i]));
    }
  }
}
export async function npmDownloads(today = day(), fetchJson = (url) => get(url)) {
  let total = 0;
  for (let from = Date.parse(SINCE); from <= Date.parse(today); from += 365 * 86400000) { // npm cuts longer ranges short without saying so
    const to = Math.min(from + 364 * 86400000, Date.parse(today));
    total += (await fetchJson(`https://api.npmjs.org/downloads/point/${day(from)}:${day(to)}/${PACKAGE}`)).downloads;
  }
  return total;
}
export async function fileDownloads(fetchJson = (url) => get(url)) {
  let releases;
  try { releases = await fetchJson(`https://api.github.com/repos/${REPO}/releases?per_page=100`); } catch (refused) {
    // Shields.io reads the same number from GitHub. It rounds big ones ("1.2k"), so only an exact one counts.
    const badge = await fetchJson(`https://img.shields.io/github/downloads/${REPO}/yit.mcpb.json`).catch(() => null);
    const exact = /^(\d+)( \[|$)/.exec(badge?.value ?? "");
    if (!exact) throw refused;
    return Number(exact[1]);
  }
  return releases.flatMap((r) => r.assets).filter((a) => a.name.endsWith(".mcpb")).reduce((n, a) => n + a.download_count, 0);
}
async function saveDownloads(env) {
  // If one site doesn't answer, keep its last number instead of writing a zero, and say why on the stats page.
  const found = await Promise.allSettled([npmDownloads(), fileDownloads()]);
  const [npm, file] = found.map((r) => r.status === "fulfilled" && Number.isInteger(r.value) ? r.value : null);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO downloads (day, npm, mcpb) VALUES (?1, ?2, ?3)
      ON CONFLICT DO UPDATE SET npm = COALESCE(?2, npm), mcpb = COALESCE(?3, mcpb)`).bind(day(), npm, file),
    ...["npm", "github"].map((site, i) => {
      const ok = [npm, file][i] !== null, problem = ok ? null : String(found[i].reason?.message || "no number in the answer").slice(0, 200);
      return env.DB.prepare(`INSERT INTO checks (site, worked, problem) VALUES (?1, ?2, ?3)
        ON CONFLICT DO UPDATE SET worked = COALESCE(?2, worked), problem = ?3`).bind(site, ok ? new Date().toISOString().slice(0, 16) + "Z" : null, problem);
    }),
  ]);
}

async function totals(env) {
  const month = day().slice(0, 7), first = (q, ...a) => env.DB.prepare(q).bind(...a).first();
  const [all, now, by, npm, file, checks] = await Promise.all([
    first("SELECT COALESCE(SUM(minutes), 0) minutes, COALESCE(SUM(installs), 0) installs FROM usage"),
    first("SELECT COALESCE(SUM(minutes), 0) minutes, COALESCE(SUM(people), 0) people FROM usage WHERE day >= ?1", `${month}-01`),
    env.DB.prepare("SELECT source, SUM(installs) installs FROM usage GROUP BY source").all(),
    first("SELECT npm n FROM downloads WHERE npm IS NOT NULL ORDER BY day DESC LIMIT 1"),
    first("SELECT mcpb n FROM downloads WHERE mcpb IS NOT NULL ORDER BY day DESC LIMIT 1"),
    env.DB.prepare("SELECT site, worked, problem FROM checks ORDER BY site").all(),
  ]);
  const hours = (m) => Math.round(m / 6) / 10;
  return {
    hours_listened: hours(all.minutes), hours_this_month: hours(now.minutes), people_this_month: now.people,
    installs_counted: all.installs, installs_by_source: Object.fromEntries(by.results.map((r) => [r.source, r.installs])),
    downloads: { npm: npm?.n ?? null, yit_mcpb: file?.n ?? null, total: npm || file ? (npm?.n || 0) + (file?.n || 0) : null },
    download_checks: Object.fromEntries(checks.results.map((c) => [c.site, { last_worked: c.worked, ...(c.problem && { problem: c.problem }) }])),
  };
}

async function allowed(req, env) {
  if (env.PUBLIC === "yes") return true;
  const sent = req.headers.get("Authorization") || "";
  if (!env.STATS_PASSWORD || !sent.startsWith("Basic ")) return false;
  let pass; try { pass = atob(sent.slice(6)).split(":").slice(1).join(":"); } catch { return false; }
  const hash = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([hash(pass), hash(env.STATS_PASSWORD)]);
  return a.every((x, i) => x === b[i]);
}

const BADGES = { hours: ["listened", (t) => `${Math.floor(t.hours_listened).toLocaleString("en")} hours`], people: ["people this month", (t) => t.people_this_month.toLocaleString("en")], downloads: ["downloads", (t) => (t.downloads.total ?? 0).toLocaleString("en")] };

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname === "/v1/listen" && req.method === "POST") return listen(req, env);
    if (req.method !== "GET") return json({ error: "not found" }, 404);
    if (pathname === "/stats") {
      if (!await allowed(req, env)) return json({ error: "password needed" }, 401, { "WWW-Authenticate": 'Basic realm="Yit stats"' });
      return new Response(JSON.stringify(await totals(env), null, 2), { headers: { "Content-Type": "application/json", "Cache-Control": env.PUBLIC === "yes" ? "public, max-age=300" : "no-store" } });
    }
    const badge = env.PUBLIC === "yes" && pathname.startsWith("/badge/") && Object.hasOwn(BADGES, pathname.slice(7)) && BADGES[pathname.slice(7)];
    if (badge) return json({ schemaVersion: 1, label: badge[0], message: badge[1](await totals(env)) }, 200, { "Cache-Control": "public, max-age=300" });
    return json({ error: "not found" }, 404);
  },
  async scheduled(_event, env) { await saveDownloads(env); },
};
