# Unity official plugin mirror

This repository owns the conversion and publication pipeline. The upstream official catalog is read-only; community plugins are not published.

## Run

```sh
node scripts/sync.mjs
node scripts/validate.mjs
```

On the shared development Mac, use `node scripts/run-local.mjs scripts/sync.mjs` (and the same wrapper for validation or activation). It refuses a one-minute load of 20 or above and holds `/tmp/unity-heavy-slot` atomically for the process lifetime.

The public GitHub Actions workflow runs daily at 06:23 UTC and via **Actions → Mirror official plugins → Run workflow**, or:

```sh
gh workflow run sync.yml -R orbty-ai/unity-plugins
```

It uses a standard public Ubuntu runner and the repository's built-in token only for the final push. The conversion/build step has no GitHub token and checkout does not retain credentials. No private-repository token or paid runner is needed.

## Integrity and publication

Each upstream catalog release is fetched at its immutable commit, checked against its upstream content hash, converted with Unity's shared rename engine, and inspected and installed with Unity's real code into temporary directories. Builds are attempted with lockfiles, run twice to check reproducibility, and retain the committed bundle on failure; the report identifies that fallback. LICENSE/NOTICE files and JSON license values are preserved. Catalog image hashes survive only when bytes are identical. OCR and a reviewed image-hash inventory identify branded screenshots and remove their references. New catalog artwork without a reviewed hash is omitted pending owner review, without blocking the plugin. This prevents unknown graphical logos from being silently published.

Each successful tree receives a mirror commit and a new hash. The catalog points at those commits. Unsuccessful releases are excluded and reported in `sync-report.json` and the Actions summary. One release failing does not block the others. `provenance.json` records upstream and mirror identities, hashes, and build results. An unchanged input and conversion revision reuses its existing pin.

The upstream service's revocations are converted to `kill-list.json`; revoked plugins are also omitted from the listing. The Unity application must use this public safety-list URL to revoke already-installed plugins (see the companion application PR).

## Generated Unity contracts

`vendor/` contains generated contracts and a verbatim copy of the shared rename implementation, not an independently maintained vocabulary. Source hashes, product revision and host version live in `vendor/sources.json`.

From a checkout of the private application with its dependencies installed:

```sh
node scripts/vendor.mjs /path/to/unity
node scripts/vendor.mjs /path/to/unity --check
```

The check compares the generated bundles and every copied implementation file. This command is the source drift gate; public scheduled jobs cannot discover changes in a private repository without credentials. Refresh these generated files whenever the product contracts change. Do not hand-edit vendor files. The upstream hash adapter is generated from the same product hashing implementation with the original hash-domain prefix (the upstream algorithm was compared against the product).

Local activation checks additionally use the real application service:

```sh
node scripts/run-local.mjs scripts/activation-test.mjs /path/to/unity
```

They create disposable profiles and do not open the owner's Unity Dev. Service activation does not certify every desktop frame or interactive plugin operation.

## Community extension boundary

The intake currently accepts only the official repository. To add community intake later, configure a separate catalog and source-mirror allowlist, preserve community publisher identity, and apply the same pinned-tree conversion/validation/publication stages. Do not infer community authorship from mirror ownership. The current community inventory is documented in the delivery report; no community source or entry is published here.

## Fixed-width formats

The shared vocabulary records PNG `orCA → unTY`, pending PNG `orCp → unTp`, and fixed-width JPEG `ORCA-MARKUP → UNTY-MARKUP`. These preserve byte counts and PNG property bits. Legacy file compatibility is intentionally not provided. Image Markup's converted container tests verify write/read round trips.


The v1 index uses immutable root-export commits (its schema forbids monorepo paths). Publication includes those commits as parents so all pins remain reachable. V2 uses normal mirror commits with source paths.
