// Talks to one hidden mpv process over its control pipe.
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import WATCHDOG from "./watchdog.lua";
import { HOME, pipe } from "./store.js";
import * as tools from "./tools.js";

const PIPE = pipe("mpv");
export class Mpv extends EventEmitter {
  socket = null; next = 1; pending = new Map(); starting = null;

  connect() {
    return new Promise((ok, no) => {
      const s = net.connect(PIPE);
      s.once("error", no);
      s.once("connect", () => {
        s.off("error", no);
        let buf = "";
        s.setEncoding("utf8");
        s.on("data", (d) => {
          buf += d;
          for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) this.read(buf.slice(0, i));
        });
        s.on("error", () => {});
        s.on("close", () => this.gone(s));
        this.socket = s;
        this.beat = setInterval(() => this.send(["script-message", "yit-alive"]).catch(() => {}), 2000);
        this.beat.unref();
        ["time-pos", "pause", "duration"].forEach((p, i) => this.send(["observe_property", i + 1, p]).catch(() => {}));
        ok();
      });
    });
  }

  read(line) {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.event) return void this.emit("event", m);
    const p = this.pending.get(m.request_id);
    if (!p) return;
    this.pending.delete(m.request_id); clearTimeout(p.timer);
    if (m.error === "success") { p.sync?.(m.data); p.ok(m.data); } else p.no(new Error(`mpv: ${m.error}`));
  }

  gone(s) {
    if (this.socket !== s) return;
    this.socket = null; clearInterval(this.beat);
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.no(new Error("the audio player closed")); }
    this.pending.clear();
    this.emit("gone");
  }

  /** sync runs before any later event is handled, so replies and events can't be mixed up. */
  send(command, sync) {
    if (!this.socket) return Promise.reject(new Error("the audio player is not running"));
    const request_id = this.next++;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => { this.pending.delete(request_id); no(new Error("the audio player did not answer")); }, 5000);
      this.pending.set(request_id, { ok, no, sync, timer });
      this.socket.write(`${JSON.stringify({ command, request_id })}\n`);
    });
  }

  start(volume) {
    if (this.socket) return Promise.resolve();
    return (this.starting ||= (async () => {
      mkdirSync(HOME, { recursive: true });
      const script = join(HOME, "watchdog.lua");
      writeFileSync(script, WATCHDOG);
      const child = spawn(tools.path("mpv"), ["--no-config", "--idle=yes", "--no-video", "--force-window=no", "--no-terminal", "--no-ytdl",
        "--cache=yes", "--demuxer-max-bytes=64M", "--demuxer-max-back-bytes=32M", "--audio-client-name=Yit", `--volume=${volume}`, "--volume-max=100",
        `--script=${script}`, `--input-ipc-server=${PIPE}`, `--log-file=${join(HOME, "player.log")}`,
        ...(process.env.YIT_SILENT ? ["--ao=null"] : [])], { detached: true, stdio: "ignore", windowsHide: true });
      let failed = null;
      child.on("error", (e) => { failed = e; });
      child.on("exit", (code) => { failed ||= new Error(`it closed right away (code 0x${(code >>> 0).toString(16)})`); });
      child.unref();
      for (let i = 0; i < 100; i++) {
        if (failed) throw new Error(`The audio player could not start: ${failed.message}`);
        try { return await this.connect(); } catch { await new Promise((r) => setTimeout(r, 100)); }
      }
      throw new Error("The audio player did not start.");
    })().finally(() => { this.starting = null; }));
  }

  /** Let go of the player without stopping the music. */
  release() {
    const s = this.socket;
    if (!s) return;
    this.socket = null; clearInterval(this.beat);
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.no(new Error("the audio player was handed over")); }
    this.pending.clear();
    s.destroy();
  }

  async quit() {
    if (!this.socket) return;
    const closed = new Promise((r) => this.once("gone", r));
    this.send(["quit"]).catch(() => {});
    await Promise.race([closed, new Promise((r) => setTimeout(r, 2000))]);
  }
}
