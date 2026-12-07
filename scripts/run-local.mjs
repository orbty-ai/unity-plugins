import os from "node:os";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { names as naming } from "./identity.mjs";
const slot = naming.bindings.heavySlot;
if (os.loadavg()[0] >= 20) throw Error("Host load >=20; heavy run not started");
fs.mkdirSync(slot);
try {
  fs.writeFileSync(
    slot + "/owner",
    JSON.stringify({
      worktree: process.cwd(),
      pid: process.pid,
      start: new Date().toISOString(),
      run: process.argv.slice(2),
    }),
  );
  const result = spawnSync(process.execPath, process.argv.slice(2), { stdio: "inherit" });
  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(slot, { recursive: true });
}
