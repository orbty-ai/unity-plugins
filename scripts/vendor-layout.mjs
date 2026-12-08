import fs from "node:fs";

// Where vendor.mjs put the app's sync engine and product identity inside vendor/. Read from the paths
// it recorded in vendor/sources.json (the app checkout's own layout, see app-layout.mjs), never from
// this mirror's identity root: after a rename the sync engine may keep its directory while the
// product identity moves. Each must be recorded exactly once.
function only(files, pattern, what) {
  const found = files.filter((f) => pattern.test(f)).sort();
  if (found.length !== 1)
    throw Error(`Vendor layout: ${what} needs exactly one recorded ${pattern}, found ${found.length}${found.length ? ": " + found.join(", ") : ""}`);
  return found[0];
}

export function vendorLayout(dir = new URL("../vendor/", import.meta.url)) {
  const files = Object.keys(JSON.parse(fs.readFileSync(new URL("sources.json", dir), "utf8")).files);
  const rename = only(files, /^scripts\/[^/]+\/upstream-sync\/port\/generic-rename\.mjs$/, "sync engine");
  const productIdentity = only(files, /^src\/shared\/[^/]+\/branding\/product-identity\.json$/, "product identity");
  const syncDirectory = rename.slice(0, -"port/generic-rename.mjs".length);
  return Object.freeze({
    syncDirectory,
    productIdentity,
    renameModule: new URL(rename, dir),
    renameVocabulary: new URL(syncDirectory + "port/generic-rename.json", dir),
    productIdentityFile: new URL(productIdentity, dir),
  });
}
