// Drives the built server the way an AI app does.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
const SERVER = process.env.YIT_SERVER || fileURLToPath(new URL("../dist/server.mjs", import.meta.url));
export async function connect(home, env = {}) {
  const t = new StdioClientTransport({ command: process.execPath, args: [env.YIT_SERVER || SERVER], env: { ...process.env, YIT_HOME: home, YIT_SILENT: "1", ...env }, stderr: "pipe" });
  let log = ""; t.stderr.on("data", (d) => { log += d; });
  const c = new Client({ name: "test", version: "1" });
  await c.connect(t);
  const call = async (name, args = {}) => {
    const at = Date.now(), r = await c.callTool({ name, arguments: args }, undefined, { timeout: 70000 });
    const text = r.content[0].text;
    return { ms: Date.now() - at, error: r.isError ? text : null, ...(r.isError ? {} : JSON.parse(text)) };
  };
  return { call, client: c, pid: t.pid, log: () => log, close: () => c.close() };
}
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
