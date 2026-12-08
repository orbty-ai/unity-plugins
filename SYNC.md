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
# Validation only (default); may run on a review branch
gh workflow run sync.yml -R orbty-ai/unity-plugins -f dry_run=true
# Publish, only from main
gh workflow run sync.yml -R orbty-ai/unity-plugins --ref main -f dry_run=false
```

Conversion runs in a read-only-permission job with checkout credentials disabled. Upstream build commands run inside disposable, digest-pinned Node containers: only the staging tree is mounted, no runner environment/home/socket is passed, the root filesystem is read-only and capabilities are dropped. A separate runner receives the validated Git bundle and a write token; it fetches/pushes Git objects without checking out or executing artifact code. All actions are pinned by SHA. No private-repository token or paid runner is needed.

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

The shared vocabulary records PNG `orCA → unTY`, pending PNG `orCp → unTp`, and fixed-width JPEG signatures `ORCA-MARKUP\0 → UNTY-MARKUP\0` and `ORCA-PENDING\0 → UNTY-PENDING\0`. Each such entry declares `fixedWidth: true`; the vocabulary refuses to load one that changes the byte width, a letter's case (PNG property bits) or any other byte. Legacy file compatibility is intentionally not provided.

The rule is general: while converting, every string literal that looks like a fixed-width identifier (it holds a NUL byte, or is four ASCII letters in a case no word uses, like `orCA`) and that the mapping would reshape fails that release (`Fixed-width identifier changes shape`), so a new upstream signature cannot be widened silently; it needs a reviewed `fixedWidth` entry in the product's `generic-rename.json`, then a vendor refresh.

A vocabulary change that alters bytes of an already-listed release produces a `next-patch-unity` mirror revision (old pins stay). `rename-revisions.json` lists each reviewed change (exact byte substitution, backing vocabulary entry, issue, reason); the review gate accepts a revision file outside version and notice files only when it equals its base with those substitutions applied. A revision is backed either by a fixed-width adaptation (`adaptation`, which must map to exactly `after`) or by a token exception (`tokenException`: the vocabulary keeps `after` byte for byte, and the same vocabulary without that exception maps `after` to exactly `before`, the bytes published earlier). The second kind restores a third-party name the rename should never have touched, such as the build-tools repository the Catppuccin and Material Icons READMEs cite. Review dry runs also copy `scripts/image-markup-fixed-width.test.mjs` into the Image Markup release Unity installs and run it with the plugin's own container tests in the build sandbox: names at their original widths, save/reopen/stand-in note/clear round trips byte for byte.

`UNITY-PENDING → UNTY-PENDING` (issue orbty-ai/unity#65) changes Image Markup 2.0.0 and 2.0.1. Effect on existing files: PNG files and JPEG markup segments are unchanged. Only a JPEG saved while it still carried an unsaved stand-in's note, written by an earlier mirror release (the note-only stand-in is used when the image with its markup exceeds the editor's document cap, about 64 MiB), keeps an APP9 segment the new release does not recognise: it opens as a plain image (the flattened picture with markup burned in; no pixels lost), its markup is no longer editable, and the note segment stays in the file. No other saved form changes.


The v1 index uses immutable root-export commits (its schema forbids monorepo paths). Publication includes those commits as parents so all pins remain reachable. V2 uses normal mirror commits with source paths.

## New upstream releases

A release that is new upstream (its version is not listed yet; not a mirror revision of a listed version) is never published by a run. It enters only through its own pull request, reviewed and merged by a person.

1. The sync converts and checks it like any release but does not list it: `sync-report.json` shows it as `PENDING_REVIEW`, and the run records its upstream catalog entry (path, version, commit, content hash, upstream head) in the `pending-records` artifact. Every other release is published as usual. A release that fails conversion stays `SKIPPED`.
2. The read-only `pending` job converts each pending release alone on top of the run's validated catalog (`<DESTINATION>_SYNC_ADMIT=<mirror id>@<version>`), runs the real installer and the review gate for exactly that release (`REVIEW_ADMIT`: it must match the upstream catalog entry and must not be a revision), and uploads one folder per release in the `pending-releases` artifact: `record.json`, `release.bundle` (the validated catalog plus only that release) and `evidence.json`. The job then fails with `NEW_UPSTREAM_RELEASES_PENDING_REVIEW` so the run shows that releases wait.
3. A person's session (gh signed in), never Actions, opens or updates one pull request per release from a clean clone:

   ```sh
   node scripts/pending-release-pr.mjs --run <run id>            # push upstream-release/<id>-<version>, open or update its PR
   node scripts/pending-release-pr.mjs --run <run id> --dry-run  # write the PR bodies only
   ```

   It consumes Git objects only, refuses a result that is not built on the current main (`STALE`: the next run rebuilds it) or that changes anything besides that release's plugin tree, catalog assets and generated catalog files, checks provenance against the record, and fills `.github/upstream-release-pr.md`.
4. The reviewer reads the upstream change and the converted result, then **merges with a merge commit** (never squash or rebase: the catalog pins commits inside the branch). From then on the release is listed on main and later runs keep its pin like any listed release.

Admission is only ever by exact key; no pattern or wildcard admits a release. The review gate itself is unchanged for every other run: scheduled and dry runs never set `REVIEW_ADMIT`.

## Mirror patches

A few plugins carry reviewed source patches applied after the rename and before the rebuild (`plugin-patches.json`). A patch that no longer fits a new upstream release skips that release with a reported reason; it never guesses and never publishes half-patched. See PATCHES.md for the rules, the current patches and how to retire one.

## Review probes and limits

Dry runs additionally exercise local upstream fixtures (new plugin/release, corrupt hash, revocation, unchanged rerun and rewritten history), compare every license/notice file and license value with upstream, run Image Markup container tests in isolation, and require release content hashes to match current main. For an intentional new release, review the reported differences before changing that equality gate. These upstream-dependent review probes do not gate scheduled ingestion: cached, verified mirror releases remain available after upstream loses historical objects. New uncached unavailable pins are skipped and reported.

The service harness verifies discovery, approval and content registration. For sandboxed UI plugins, approval does not execute their editor frame; it is not an end-to-end UI activation certificate.

The service harness now checks every catalog plugin concurrently. An optional third argument selects an existing dependency/toolchain checkout read-only when the independent product checkout has no dependencies installed; all profiles and generated bundles remain disposable. The recorded SERVICE_APPROVED result is not a claim that editor frames were opened.

## Identities (agnostic scripts)

No script names a product. `mirror-identity.json` holds the identities in the rename core's inputs contract (`schemaVersion` 3, `executionMode` `SYNC`; origin = the upstream identity converted from, destination = this product) plus `bindings` (owner, repositories, revocation URL, artwork attribution, local heavy slot). `scripts/identity.mjs` derives every file name, label, version policy, tree-format tag, state directory, notice name and message from it.

- With the current identities the derived names equal the earlier literals (`scripts/identity.test.mjs`, PRESET), the vendor output is byte-identical, and a dry run reproduces main's catalog, trees and assets.
- With the rename core's fictitious sets (`scripts/identity-fixtures/set-a.json`, `set-b.json`) every derived name comes from that set and none from the current product (FICTITIOUS).
- The upstream verifier adapter refuses an app hash source that does not carry the destination's tree-format tag and state directory, instead of hashing like the destination.
- A rename of the product changes `mirror-identity.json` (and the vendored contracts through the vendor queue), not the scripts. Changing either changes the conversion revision, so every release is re-verified; unchanged bytes keep their pins.

Reviewed release integrity: the PR script fetches the official upstream catalog at the recorded head and refuses mismatches, unrelated metadata/assets and evidence for another bundle. It appends `reviewed-releases.json` with the exact source, release metadata (including content hash and commit) and Git tree hash. The publish step runs `scripts/reviewed-releases.mjs` from its trusted checkout before pushing: locks and locked releases must match, and new upstream versions absent from the base cannot publish. Existing mirror revisions and the configured derived release retain their existing gate. Regenerate artifacts from the current branch after updating this mechanism; older artifacts have no bound evidence.
