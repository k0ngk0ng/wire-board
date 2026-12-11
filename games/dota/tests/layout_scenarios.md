# Original 4:3 frame validation

The original logical frame is1600×1200. Every visible layer uses one uniform scale and one centered translation. The fit frame may leave black margins; a margin is outside the game. Logical pointer/projection coordinates stay in the original frame while the GPU backing follows the actual fit display in4n×3n pixels, bounded by the original1600×1200 pixel budget.

## Failure scenarios before implementation

- A viewport independently changes X/Y scale of the map, HUD, original icon canvases, minimap, portrait or native overlay. Portrait/landscape, wide screens, windows, full screen and iframe content boxes must share the original4:3 ratio.
- A full-screen user-agent rule removes a transform from the logical game frame. Full screen must target the outer game viewport, with the original frame uniformly fitted inside it.
- Browser/client pixels are confused with logical1600×1200 coordinates or GPU backing pixels. Cover nonzero frame offsets, exact edges and adjacent fixed subpixels, `World.project`, ray picking, ground commands, command buttons, minimap commands and `OriginalTargeting`.
- Clicking/tapping/wheeling a black margin selects, sends an operation, clears targeting, pans or zooms. Captured gestures released outside the frame must not turn into a click or leave fingers/keys active.
- Edge scrolling uses a stale pointer after a resize or iframe/full-screen change, continues in the black margin, or scrolls toward the wrong logical edge. Arrow panning must retain its original meaning.
- Pointer lock adds physical deltas directly to logical coordinates, places its virtual cursor in a margin, loses the original hotspot, or locates HUD buttons with unscaled coordinates.
- A one-finger drag becomes a tap command, a two-finger gesture has inconsistent pan/zoom, a touch cancellation leaks input, or trusted taps select the wrong original model/button after scaling and translation.
- Resizing reinitializes the game, loses learned skills, creates another body/portrait instance or skeleton, resets portrait animation, changes the camera target/zoom or restarts original overlay instances.
- A touch or pen press retains its native autocast hold timer across a browser viewport or embedding-container resize. The same trusted input stream must span the layout transition; resizing must release both battlefield captures and HUD holds before the500ms hold threshold, without a later manual cast, autocast toggle or map order.
- A phone continues drawing1600×1200 GPU pixels despite displaying a small frame. Verify backing resolution is bounded and always4n×3n; compare actual frame intervals/CPU records without claiming a full performance release.
- `World.project` changes its normalized projection for the same world/camera when only the outer viewport changes, a minimap/world grid acquires a CSS aspect stretch, or native square command/item images become rectangles. Inventory slot placement must use authenticated original UI evidence supplied by root/native research.
- Only an isolated visual fixture passes. The browser test must load the production `web/client.mjs`, select a real original hero, learn/cast through real commands, run ordinary network operations and also exercise an offset iframe and native full-screen target.
- New cooldown/autocast overlays use physical DOM rectangles as logical child positions and are scaled twice. Preserve their original model animation and attach render/inspect/destroy through the HUD contract.
- Restoring native HUD tiles at1:1 exposes a legacy compressed portrait viewport or health/mana text anchor. Derive the portrait and resource-bar frames from original native/FDF evidence, distinguish transparent tile openings from actual native frame geometry, and verify the rendered viewport, projection aspect and CSS text rectangles against that geometry at desktop, phone and Pad sizes.

## Repeatable artifacts

Run `python3 -B games/dota/tests/layout_browser.py`, `python3 -B games/dota/tests/layout_hold_browser.py` and `node games/dota/tests/layout_hooks.mjs` from repository root. Outputs belong to `.local/dota/validation/layout/`, including the original pre-implementation red result, production browser screenshots, fixed-unit input/projection checks and scoped lint output. Source resources and independent browser results do not establish native Warcraft runtime or complete game release readiness.

The native portrait frame is180×171.2 at original top-left(415,967.55), equivalent to WebGL bottom-left(415,61.25), with original camera aspect225/214. The original text frames are health(428.75,1143.4,156.25,23.75) and mana(428.75,1172.5,156.25,23.75). Browser CSS frame checks use logical1/64px units, including CSS layout quantization of the health top coordinate; rendered portrait checks use exact rounded integer GPU viewports at all7 backing sizes. The portrait frame and resource text frames are separate from the texture alpha apertures.
