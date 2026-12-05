# Unity Run artwork

Version 1.2.4 derives from the exact upstream 1.2.3 pin in `derived-runner-release.json`. Existing listed versions remain immutable. The latest game replaces its black-and-white whale identity with Unity's actual app icon, rather than inventing another mascot.

`unity-app-icon.png` is the largest (1024×1024) raster extracted from the app build's `resources/unity/icon.icns` at the recorded Unity commit. Both ICNS and extracted PNG digests are recorded. The sprite is a 23×23 RGBA LANCZOS sample of that exact artwork, preserving its square aspect ratio and compositing transparency onto the existing game buffer. Only the drawing function and sprite data change; physics, controls and collision geometry are unchanged. This small raster follows the game's existing three-unit pixel grid.

`plugin-asset-replacements.json` binds both the original upstream `src/game.js` and committed `panel/index.html` SHA-256 to the reviewed replacement bytes. The sync rebuilds the self-contained panel twice and checks reproducibility. A changed or missing source hash fails closed; newer unreviewed Runner releases are held for review. Legal files and attribution are preserved.

The two catalog images are real captures of the installed 1.2.4 plugin in isolated Unity. Catalog-only images and recapture overlays do not alter runtime trees or listed release pins. The gate validates every old release and permits only this explicit derived version, its manifest version/description and the two exact runtime payloads.
