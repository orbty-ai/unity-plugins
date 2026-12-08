## New upstream release: `{{KEY}}`

Opened by `scripts/pending-release-pr.mjs` from the per-release artifact of a mirror run. This release is **not listed** until this pull request is reviewed and merged (SYNC.md, "New upstream releases").

**Merge with a merge commit only.** Never squash or rebase: the catalog pins mirror commits inside this branch's history.

### Upstream catalog entry

| Field | Value |
|---|---|
| Upstream plugin | `{{UPSTREAM_ID}}` |
| Repository | {{UPSTREAM_REPOSITORY}} |
| Path | `{{UPSTREAM_PATH}}` |
| Version | `{{VERSION}}` |
| Commit | `{{UPSTREAM_COMMIT}}` |
| Content hash | `{{UPSTREAM_CONTENT_HASH}}` |
| Upstream head converted from | `{{UPSTREAM_HEAD}}` |

```json
{{CATALOG_ENTRY}}
```

### Mirror result

| Field | Value |
|---|---|
| Mirror plugin | `{{ID}}` at `{{MIRROR_PATH}}` |
| Mirror commit (catalog pin) | `{{MIRROR_COMMIT}}` |
| Mirror content hash | `{{MIRROR_CONTENT_HASH}}` |
| Branch head | `{{HEAD}}` |
| Base (`{{BASE_NAME}}`) | `{{BASE}}` |
| Run | {{RUN}} |

Checked before opening: the branch extends `{{BASE_NAME}}` exactly by this release (every listed release unchanged, no change outside its plugin tree, catalog assets and generated catalog files), and its provenance names the upstream commit and content hash above.

The accompanying `reviewed-releases.json` pins the source, release metadata and Git tree hash. Publishing verifies these against the trusted merged lock before pushing any downloaded bundle.

### Changed files

{{CHANGED_FILES}}

### Evidence from the run (review gate, this release only)

```json
{{EVIDENCE}}
```

### Reviewer checklist

- [ ] The upstream change is wanted (read the upstream diff at `{{UPSTREAM_COMMIT}}`).
- [ ] The README, manifest and visible names read correctly after the rename; third-party names and links are kept.
- [ ] Licence and notice files are unchanged from upstream; added notices are the mirror's own.
- [ ] Catalog images are reviewed or omitted; no unreviewed branded artwork.
- [ ] Merge with a merge commit.
