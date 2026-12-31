import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
const got = []; let answer = 200;
const web = http.createServer(async (q, r) => { let t = ""; for await (const c of q) t += c; got.push(JSON.parse(t)); r.writeHead(answer).end("{}"); });
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const home = process.env.YIT_HOME = mkdtempSync(join(tmpdir(), "yit-stats-"));
delete process.env.DO_NOT_TRACK; delete process.env.YIT_STATS;
Object.assign(process.env, { YIT_STATS_URL: `http://127.0.0.1:${web.address().port}/v1/listen`, YIT_STATS_WAIT: "600", YIT_STATS_EVERY: "3600" });
const stats = await import("../src/stats.js");
const { npmDownloads, fileDownloads, get } = await import("../counter/worker.js");
const file = () => JSON.parse(readFileSync(join(home, "stats.json"), "utf8")), min = 60000, soon = () => new Promise((r) => setTimeout(r, 60));
test.after(() => web.close());

test("sends nothing before the user is told, or straight after", async () => {
  stats.add(600); await soon(); await stats.send(Date.now() + 99 * min); assert.equal(got.length, 0);
  assert.match(stats.notice(), /anonymously.*switch that off/); assert.equal(stats.notice(), null);
  await stats.send(Date.now() + 5 * min); assert.equal(got.length, 0);
});
test("sends only minutes, version, way of installing and two marks", async () => {
  await stats.send(Date.now() + 11 * min);
  assert.deepEqual(got, [{ minutes: 10, version: __VERSION__, from: "other", first: true, new_month: true }]);
  assert.equal(file().seconds, 0);
});
test("at most once an hour, and one person counts once a month", async () => {
  stats.add(150); await stats.send(Date.now() + 30 * min); assert.equal(got.length, 1);
  const s = file(); await stats.send(Date.now() + 72 * min);
  if (new Date(Date.now() + 72 * min).getUTCMonth() === new Date(Date.now() + 11 * min).getUTCMonth()) assert.deepEqual(got[1], { minutes: 2, version: __VERSION__, from: "other", first: false, new_month: false });
  assert.equal(s.seconds, 150); assert.equal(file().seconds, 30);
});
test("keeps the minutes when the counter is down", async () => {
  answer = 500; stats.add(120); await stats.send(Date.now() + 200 * min); assert.equal(file().seconds, 150);
  answer = 200; await stats.send(Date.now() + 300 * min); assert.equal(file().seconds, 30); assert.equal(got.at(-1).minutes, 2);
});
test("tries again after 5 minutes, then 10, and at most hourly once it arrives", async () => {
  const at = (m) => stats.send(Date.now() + m * min); let n = got.length; answer = 500; stats.add(120);
  await at(400); assert.equal(got.length, ++n); assert.equal(file().problem, "the counter answered 500");
  await at(404); assert.equal(got.length, n); await at(406); assert.equal(got.length, ++n);
  await at(412); assert.equal(got.length, n); answer = 200; await at(417); assert.equal(got.length, ++n);
  assert.equal(file().fails, undefined); assert.equal(file().problem, undefined); assert.equal(file().seconds, 30);
  stats.add(120); await at(430); assert.equal(got.length, n); await at(478); assert.equal(got.length, ++n);
});
test("a site that can't be reached is tried again too", async () => {
  const real = globalThis.fetch; globalThis.fetch = async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }); };
  try { stats.add(60); await stats.send(Date.now() + 600 * min); } finally { globalThis.fetch = real; }
  assert.equal(file().problem, "TypeError ECONNRESET"); assert.equal(file().fails, 1); assert.equal(file().seconds, 90);
  await stats.send(Date.now() + 606 * min); assert.equal(file().fails, undefined); assert.equal(file().seconds, 30);
});
test("off means nothing kept and nothing sent, and on again isn't a new install", async () => {
  const n = got.length; stats.add(600);
  assert.equal(stats.turn(false).usage_stats, "off"); stats.add(600);
  await stats.send(Date.now() + 999 * min); assert.equal(got.length, n); assert.equal(file().seconds, undefined);
  assert.equal(stats.turn(true).usage_stats, "on"); assert.equal(stats.notice(), null); assert.equal(stats.message(file()).first, false);
});
test("a damaged file counts as not told yet", async () => { writeFileSync(join(home, "stats.json"), "{oops"); const n = got.length; await stats.send(Date.now() + 9999 * min); assert.equal(got.length, n); });
test("knows how it was installed", () => {
  assert.equal(stats.source("file:///C:/Users/a/npm-cache/_npx/1/node_modules/yit-mcp/dist/server.mjs"), "npm"); assert.equal(stats.source("file:///C:/yit/dist/server.mjs"), "other");
  process.env.YIT_FROM = "mcpb"; assert.equal(stats.source(), "mcpb"); delete process.env.YIT_FROM;
});
test("adds up downloads: npm in yearly pieces, and only install files on GitHub", async () => {
  const asked = []; assert.equal(await npmDownloads("2028-02-01", async (u) => { asked.push(u.match(/point\/(.+)\/yit/)[1]); return { downloads: 5 }; }), 10);
  assert.deepEqual(asked, ["2026-12-29:2027-12-28", "2027-12-29:2028-02-01"]);
  assert.equal(await fileDownloads(async () => [{ assets: [{ name: "yit.mcpb", download_count: 4 }, { name: "yit.whl", download_count: 90 }] }, { assets: [] }, { assets: [{ name: "yit.mcpb", download_count: 3 }] }]), 7);
});

test("when GitHub refuses, takes the exact number from Shields.io, never a rounded one", async () => {
  const sites = (value) => async (url) => { if (url.includes("api.github.com")) throw new Error("api.github.com answered 403"); return { value }; };
  assert.equal(await fileDownloads(sites("16 [yit.mcpb]")), 16);
  for (const v of ["1.2k [yit.mcpb]", "invalid", undefined]) await assert.rejects(fileDownloads(sites(v)), /answered 403/);
});
test("the counter asks again when a site refuses, and gives up with the reason", async () => {
  let asked = 0; const site = (good) => async () => (++asked >= good ? { ok: true, json: async () => 16 } : { ok: false, status: 403 });
  assert.equal(await get("https://api.github.com/x", [0, 0], site(3)), 16); assert.equal(asked, 3);
  asked = 0; await assert.rejects(get("https://api.github.com/x", [0, 0], site(9)), /api\.github\.com answered 403/); assert.equal(asked, 3);
});
