# Mirror licences and immutable releases

Listed release bodies and pins are immutable. If conversion changes a listed
release, the engine retains that release and creates `X.Y.(Z+1)-unity.N` for
upstream `X.Y.Z`; N is the first unused positive integer for that plugin.
Provenance stores the original record and upstream pin. A repeated conversion
with the same notice set reuses its cached revision. The next upstream stable
`X.Y.(Z+1)` sorts above those mirror revisions.

The app's version comparator, updater and listing projection were read at
orbty-ai/unity commit 1a86efbabd722815389f727c72c9f7c5a6ae121f (origin/main).
The checked-in evidence is unmodified app source. Tests execute that comparator
and updater (installer and approval boundaries stubbed), plus the real vendored
manifest parser and release selector. The runner additionally installs every
actual release through Unity's real installer. No plugin prerelease range is
applied by the selector: its range check concerns the host's minimum version.

Already installed releases retain their bytes. The fixed release is a distinct
update, subject to Unity's configured auto/manual policy and access/repository
review rules. No forced reinstall or mutation of an existing version occurs.

All upstream LICENSE/NOTICE/COPYING/AUTHORS/COPYRIGHT files and manifest licence
fields remain unchanged. Added notices use exact root names recorded with
SHA-256 in provenance: THIRD_PARTY_NOTICES.txt only if upstream has no such file;
otherwise UNITY_ADDITIONAL_LICENSES.txt. Modification statements use
UNITY_MODIFICATIONS_NOTICE.txt. Grammar statements are also in the grammar JSON
comment. Unrecorded added notices and modified/dropped original notices fail.
The notice table and implementation are part of the cache revision; table file
hashes are checked even on cache hits. CI compares every pin to upstream,
including old cached and Runner pins, with the source directory mapping.

Bundle inventories record proven outer-build inputs separately from lockfile
candidates. Build instrumentation only exports the existing esbuild metafile;
the temporary instrumented build script is restored before publishing. Package
licence texts come from the installed locked package, never guessed SPDX text.
Nested prebundles, fonts and WASM without sufficient linking evidence remain
UNCLEAR, explicitly per component/candidate. licence-status.json includes legacy
pins that cannot be retroactively amended. These statuses are not legal approval.

Artwork is inventoried by content hash across all listed pins and catalog assets.
Only the Unity icon has the owner's explicit orbty-ai / ZENTEK authorship
confirmation dated 2026-12-05. Rendering/capture of third-party content does not
claim authorship of that content. Unknown artwork holders remain unknown.
