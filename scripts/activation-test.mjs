import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import c from "../vendor/contracts.cjs";
import { names as naming } from "./identity.mjs";
import { vendorLayout } from "./vendor-layout.mjs";
// The PNG private chunk name the shared vocabulary adapts (fixed width, four letters).
const chunk = JSON.parse(await fs.readFile(vendorLayout().renameVocabulary, "utf8")).formatAdaptations.find((a) => a.fixedWidth && a.from.length === 4);
const exec = promisify(execFile);
const product = path.resolve(process.argv[2] ?? naming.appCheckoutDefault);
const toolchain = path.resolve(process.argv[3] ?? product);
const require = createRequire(path.join(toolchain, "package.json"));
const temp = await fs.mkdtemp(path.join(os.tmpdir(), naming.temp("plugin-activation")));
const catalog = JSON.parse(await fs.readFile(naming.catalog, "utf8"));
const results = [];
try {
  require("esbuild").buildSync({
    entryPoints: [path.join(product, "src/main/plugins/plugin-service.ts")],
    bundle: true,
    nodePaths: [path.join(toolchain, "node_modules")],
    platform: "node",
    format: "cjs",
    outfile: path.join(temp, "service.cjs"),
    external: ["electron", "@parcel/watcher"],
    logLevel: "error",
  });
  const { PluginService } = require(path.join(temp, "service.cjs"));
  await Promise.all(
    catalog.plugins.map(async (entry) => {
      const suffix = entry.id.replace(naming.pluginIdPrefix, "");
      assert.ok(entry, "Missing required sample " + suffix);
      const release = entry.releases[0],
        base = path.join(temp, suffix);
      await fs.mkdir(base);
      const archive = execFileSync("git", ["archive", release.commit, entry.source.path], {
        maxBuffer: 100 * 1024 * 1024,
      });
      execFileSync("tar", ["-x", "-C", base], { input: archive });
      const staged = path.join(base, entry.source.path),
        userDataPath = path.join(base, "profile");
      const installed = await c.installer.installStagedPluginTree({
        pluginsDir: path.join(userDataPath, "plugins"),
        stagingDir: staged,
        hostVersion: "1.5.2",
        identity: { pluginKey: entry.id },
        resolvedCommit: release.commit,
        release,
        source: {
          kind: "marketplace",
          marketplace: {
            url: `https://github.com/${naming.repository}.git`,
            ref: "main",
            resolvedCommit: release.commit,
          },
          plugin: entry.source,
        },
      });
      assert.ok(installed.ok, installed.error);
      const service = new PluginService({
        userDataPath,
        hostVersion: "1.5.2",
        isPluginSystemEnabled: () => true,
        getDisabledPlugins: () => [],
        getPluginConsents: () => ({ [entry.id]: installed.consentFingerprint }),
        getDevPluginPaths: () => [],
      });
      try {
        await service.initialize();
        const plugin = service.findApprovedPlugin(entry.id);
        assert.ok(plugin, entry.id + ": " + service.activationError(entry.id));
        assert.equal(service.activationState(plugin), "approved");
        assert.equal(service.activationError(entry.id), null);
        if (suffix === "jsp") assert.ok(service.contentPacks.syntaxes.list().length > 0);
        if (suffix === "midnight-theme") assert.ok(service.contentPacks.themes.list().length > 0);
        if (suffix === "sqlite-browser")
          assert.equal(plugin.manifest.contributes.customEditors[0].id, "sqlite");
        if (suffix === "image-markup") {
          const file = path.join(staged, "build/test/container.test.mjs");
          const test = await fs.readFile(file, "utf8");
          assert.ok(test.includes(chunk.to));
          assert.ok(!test.includes(chunk.from));
          await exec(process.execPath, ["--test", file], { maxBuffer: 4 * 1024 * 1024 });
        }
        results.push({
          id: entry.id,
          version: release.version,
          commit: release.commit,
          status: "SERVICE_APPROVED",
          evidence:
            "real installer, immutable hash, PluginService discovery/consent/contribution registration" +
            (suffix === "image-markup" ? ", PNG/JPEG container round-trip tests" : ""),
        });
      } finally {
        await service.dispose();
      }
    }),
  );
  results.sort((a, b) => a.id.localeCompare(b.id));
  await fs.writeFile(
    "runtime-validation.json",
    JSON.stringify(
      {
        productCommit: execFileSync("git", ["-C", product, "rev-parse", "HEAD"], {
          encoding: "utf8",
        }).trim(),
        results,
        limits:
          "No owner profile or Electron app launched. Service discovery, consent and contribution registration tested; desktop frame rendering and user interactions are not covered.",
      },
      null,
      2,
    ) + "\n",
  );
  console.log("Real installation and service approval passed: " + results.length);
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}
