# Mirror patches

A few mirrored plugins carry small, reviewed source patches on top of the generic rename. Each is a fork of upstream behaviour: the daily sync re-applies it to every new upstream release, and stops rather than guesses when it no longer fits. The definitions live in `plugin-patches.json`; the engine is `scripts/plugin-patches.mjs`.

## How a patch is applied

1. After the generic conversion and before the rebuild, every patch whose `plugin` matches and whose `fromVersion` is at or below the upstream release's version is applied. Each `edits` entry replaces text that must occur **exactly once** in the converted file. All edits of a release are applied together, or none.
2. The plugin is rebuilt from the patched source. Every `outputs` entry must then show the patched form exactly once and no longer the original form. A build that fell back to the committed bundle cannot pass this check.
3. `UNITY_MODIFICATIONS_NOTICE.txt` in the plugin, a mirror-owned notice file from the existing allowlist (`scripts/legal-integrity.mjs`), states that the release differs from upstream beyond the rename and lists each patch's `notice`.
4. `provenance.json` records the patches by id and definition hash for the release, plus the before and after hash of each edited file and the hash of each output. The release's `sync-report.json` entry lists the patch ids.
5. A listed release is never mutated. Patched bytes of an already-listed upstream version are published as a mirror revision (`next-patch-unity`, for example 2.0.1 → 2.0.2-unity.N), and the old pins stay. The review gate accepts a revision file outside the version and notice files only when it equals its base with the recorded vocabulary revisions (`rename-revisions.json`) and these exact patch replacements applied.

When a patch does not fit, that plugin's release is **SKIPPED** and reported in `sync-report.json` and in the job summary. Other plugins and already listed releases are unaffected, and nothing is ever published half-patched.

| Reason | Meaning | What to do |
|---|---|---|
| `PATCH_DRIFTED <id>` | The anchor is missing, appears more than once, or the file is gone. | Re-derive the patch against the new upstream source, re-verify it in the UI, and update `edits` and `outputs`. |
| `PATCH_UPSTREAM_FIXED <id>` | The file already contains the patched form, or one of the patch's `fixedWhen` markers. | Check upstream's fix, then retire the patch (below). |
| `PATCH_NOT_REBUILT <id>` | A rebuilt output does not show the patched form. | Usually a failed rebuild that fell back to the committed bundle: fix the build, or re-derive `outputs`. |

## Retiring a patch

Never delete an entry while a listed release depends on it, because its revision must stay reproducible. Instead add:

```json
"retired": { "fromVersion": "<first upstream version that no longer needs it>", "reason": "<why: fixed upstream in X / no longer wanted>" }
```

Releases from that version on are mirrored exactly as upstream ships them. The release report lists the patch under `retiredPatches`. Earlier releases keep their patch. Delete an entry only once no listed release older than `fromVersion` remains.

## Current patches

| ID | Plugin | From | Why | Upstream |
|---|---|---|---|---|
| `sqlite-browser-narrow-layout` | SQLite Browser | 2.0.0 | In an editor narrower than about 520 px the sidebar stayed at 220 px, the grid fell to about 50 px and the toolbar (search, Export CSV) was clipped. A `max-width: 520px` rule in `build/src/page.css` narrows the sidebar to `minmax(88px, 34%)`, lets search shrink and hides the row count. Its selectors are scoped to `#app` so they win over the later rules. | Not reported upstream: stablyai/orca-plugins is read-only for this project. Tracked in [orbty-ai/unity#64](https://github.com/orbty-ai/unity/issues/64). |
| `image-markup-toolbar-no-reflow` | Image Markup | 2.0.0 | On the first stroke the "⌘S saves into image" hint appeared, wrapped the toolbar to a second row and moved the canvas by about 30 px mid-stroke. `build/src/editor.css` keeps the hidden hint's place (`visibility: hidden` instead of `display: none`), so the toolbar never reflows. The cost: below about 1,057 px the second toolbar row is there from the start. | Same as above. |

Image Markup 1.x has the same CSS but is left unpatched (byte-identical to the current mirror); the patches target the releases where the defects were reported and verified.
