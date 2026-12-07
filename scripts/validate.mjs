import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import c from "../vendor/contracts.cjs";
import { names as naming } from "./identity.mjs";
const destination = `https://github.com/${naming.repository}.git`;
const raw = JSON.parse(await fs.readFile(naming.catalog, "utf8"));
const catalog = c.catalog.pluginCatalogSchema.parse(raw);
assert.equal(catalog.plugins.length, raw.plugins.length);
c.provenance.validateMarketplaceProvenance(
  { source: { url: destination } },
  { marketplace: catalog },
);
const legacy = c.marketplace.pluginMarketplaceSchema.parse(
  JSON.parse(await fs.readFile(naming.marketplace, "utf8")),
);
assert.equal(legacy.plugins.length, catalog.plugins.length);
const base = await fs.mkdtemp(path.join(os.tmpdir(), naming.temp("plugin-install-test")));
try {
  await Promise.all(
    catalog.plugins.map(async (plugin) => {
      const old = legacy.plugins.find((p) => p.id === plugin.id);
      assert.ok(old);
      execFileSync("git", ["merge-base", "--is-ancestor", old.source.ref, "HEAD"]);
      const legacyDir = path.join(base, plugin.id, "legacy");
      await fs.mkdir(legacyDir, { recursive: true });
      execFileSync("tar", ["-x", "-C", legacyDir], {
        input: execFileSync("git", ["archive", old.source.ref], { maxBuffer: 100 * 1024 * 1024 }),
      });
      const legacyHash = await c.hash.hashPluginTree(legacyDir);
      assert.ok(legacyHash.ok);
      assert.equal(legacyHash.hash, plugin.releases[0].contentHash);
      await Promise.all(
        plugin.releases.map(async (release) => {
          const dir = path.join(base, plugin.id, release.version),
            stage = path.join(dir, "stage");
          await fs.mkdir(stage, { recursive: true });
          const archive = execFileSync("git", ["archive", release.commit, plugin.source.path], {
            maxBuffer: 100 * 1024 * 1024,
          });
          execFileSync("tar", ["-x", "-C", stage], { input: archive });
          const result = await c.installer.installStagedPluginTree({
            pluginsDir: path.join(dir, "profile", "plugins"),
            stagingDir: path.join(stage, plugin.source.path),
            hostVersion: "1.5.2",
            identity: { pluginKey: plugin.id },
            resolvedCommit: release.commit,
            release,
            source: {
              kind: "marketplace",
              marketplace: {
                url: destination,
                ref: "main",
                resolvedCommit: execFileSync("git", ["rev-parse", "HEAD"], {
                  encoding: "utf8",
                }).trim(),
              },
              plugin: plugin.source,
            },
          });
          assert.ok(result.ok, plugin.id + ": " + result.error);
          assert.equal(result.contentHash, release.contentHash);
        }),
      );
    }),
  );
  console.log(
    "Real installer passed: " +
      catalog.plugins.length +
      " plugins; runtime activation not covered here",
  );
} finally {
  await fs.rm(base, { recursive: true, force: true });
}
