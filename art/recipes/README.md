# Unity plugin artwork — staged review
47 deterministic PNGs, reviewed original-hash map and generation recipes. No upstream images are stored here.
Publication requires explicit owner approval of the private gallery; seven CL_05 entries have no replacement.

## Reproduce
Recipes preserve the exact local source snapshots and tool dependencies used for this review.
Current pinned local environment: unity-plugin-sync-study node_modules (Playwright/Shiki), Python Pillow and tesseract.
Run the four source recipes from ~/orca/reports/unity-plugin-art/CL_01..CL_04/generate.mjs, then:
python3 -B ~/orca/reports/unity-plugin-art/check.py ~/orca/reports/unity-plugin-art/manifest.json
Portable setup is not bundled: install equivalent dependency versions and adjust the documented absolute roots in these versioned recipes before moving to another machine.
inventory.json includes the original image hash and dimensions; the local upstream clone supplies original images.
No UI captures or owner's profiles are used in these 47 renders.
