import fs from "node:fs";
import { execFileSync } from "node:child_process";
import c from "../vendor/contracts.cjs";
import { names as naming } from "./identity.mjs";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
export function legacyMarketplace(catalog) {
  const registryPath = "legacy-pins.json";
  const pins = fs.existsSync(registryPath) ? JSON.parse(fs.readFileSync(registryPath, "utf8")) : {};
  const parents = [];
  const document = {
    name: catalog.name,
    owner: catalog.owner,
    plugins: catalog.plugins.map((plugin) => {
      const release = plugin.releases[0],
        key = release.commit + ":" + plugin.source.path;
      if (!pins[key]) {
        const tree = git("rev-parse", key);
        pins[key] = git(
          "commit-tree",
          tree,
          "-p",
          release.commit,
          "-m",
          "Root export " + plugin.id + " " + release.version,
        );
        parents.push(pins[key]);
      }
      return {
        id: plugin.id,
        description: plugin.description,
        categories: plugin.categories,
        source: { kind: "git", url: plugin.source.url, ref: pins[key] },
      };
    }),
  };
  c.marketplace.pluginMarketplaceSchema.parse(document);
  fs.writeFileSync(registryPath, JSON.stringify(pins, null, 2) + "\n");
  fs.writeFileSync(naming.marketplace, JSON.stringify(document, null, 2) + "\n");
  return parents;
}
