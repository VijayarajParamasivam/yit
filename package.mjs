// Makes yit.mcpb, the file people double-click to install in Claude Desktop.
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
const versions = ["package.json", "manifest.json", "gemini-extension.json"].map((f) => JSON.parse(readFileSync(f, "utf8")).version);
if (new Set(versions).size > 1) throw new Error(`Versions differ: ${versions.join(", ")}`);
rmSync(".bundle", { recursive: true, force: true });
mkdirSync(".bundle/dist", { recursive: true });
for (const f of ["manifest.json", "LICENSE", "README.md", "dist/server.mjs"]) cpSync(f, `.bundle/${f}`);
const mcpb = "node_modules/@anthropic-ai/mcpb/dist/cli/cli.js";
execFileSync(process.execPath, [mcpb, "validate", ".bundle/manifest.json"], { stdio: "inherit" });
execFileSync(process.execPath, [mcpb, "pack", ".bundle", "yit.mcpb"], { stdio: "inherit" });
