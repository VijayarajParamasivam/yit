// What the AI app starts: a newer Yit that updated itself, or the one that was installed.
import { launch } from "./update.js";
if (!await launch()) await import("./server.js");
