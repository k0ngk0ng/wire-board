# 经典界面和宽屏延展验收

原始参考框为 1600×1200。普通窗口和宽高比不超过 4:3 的全屏视区保持原样，较宽全屏保留 1200 逻辑高度，按实际比例向两侧等量扩展，逻辑宽度取能覆盖视口的最小偶数。每边裁切不超过一个逻辑像素。原机 1.26 在宽屏下独立缩放横纵坐标，平台按用户要求同时保证铺满和等比。GPU 每帧预算为 1920000 像素。

从仓库根运行 `node games/dota/tests/layout_hooks.mjs`、`python3 -B games/dota/tests/layout_browser.py` 和 `python3 -B games/dota/tests/widescreen_browser.py`。前两者保存到 `.local/dota/validation/layout/`，最后一个入口保存到 `.local/dota/validation/widescreen/browser/`。

## Failure scenarios before implementation

- 全屏的 4:3、16:10、16:9、21:9、32:9 及竖屏与返回普通窗口。中心保持不变，新增两侧均有可命中的地图，不能放大原画面裁掉上下区域。固定相机中心与距离对照中央物体的投影距离和小地图边框跨度。截图中无黑柱、接缝、过界空洞和长方形技能图标。底部树叶上方的透明像素不能被面板黑底覆盖。窗口不改变尺寸时进出全屏仍须更新。
- 初始镜头位于地图西北角。先在 16:9、21:9 和 32:9 全屏访问十二座酒馆，进入地图就应能点选所有英雄。检查角落没有地图外黑洞，退出后能够回到普通的边界。
- 确认原贴图左中右锚点，右侧背包、命令栏与背景格位一致。原模型头像与裁剪窗、血条、经验、标题、时钟、资源和技能点保持对位。头像和骨骼不重建。宽屏两翼的鼠标与触屏可下令，移屏、框选和指向不能沿用旧边缘。
- A full-screen user-agent rule removes a transform from the logical game frame. Full screen must target the outer game viewport, with the original frame uniformly fitted inside it.
- Browser/client pixels are confused with logical1600×1200 coordinates or GPU backing pixels. Cover nonzero frame offsets, exact edges and adjacent fixed subpixels, `World.project`, ray picking, ground commands, command buttons, minimap commands and `OriginalTargeting`.
- Clicking/tapping/wheeling a black margin selects, sends an operation, clears targeting, pans or zooms. Captured gestures released outside the frame must not turn into a click or leave fingers/keys active.
- Edge scrolling uses a stale pointer after a resize or iframe/full-screen change, continues in the black margin, or scrolls toward the wrong logical edge. Arrow panning must retain its original meaning.
- Pointer lock adds physical deltas directly to logical coordinates, places its virtual cursor in a margin, loses the original hotspot, or locates HUD buttons with unscaled coordinates.
- A one-finger drag becomes a tap command, a two-finger gesture has inconsistent pan/zoom, a touch cancellation leaks input, or trusted taps select the wrong original model/button after scaling and translation.
- Resizing reinitializes the game, loses learned skills, creates another body/portrait instance or skeleton, resets portrait animation, changes the camera target/zoom or restarts original overlay instances.
- A touch or pen press retains its native autocast hold timer across a browser viewport or embedding-container resize. The same trusted input stream must span the layout transition; resizing must release both battlefield captures and HUD holds before the500ms hold threshold, without a later manual cast, autocast toggle or map order.
- A phone continues drawing1600×1200 GPU pixels despite displaying a small frame. Verify backing resolution is bounded at the actual camera aspect; compare actual frame intervals/CPU records without claiming a full performance release.
- `World.project` changes its center-relative pixel offsets for the same world/camera when only the outer viewport changes, a minimap/world grid acquires a CSS aspect stretch, or native square command/item images become rectangles. Inventory slot placement must use authenticated original UI evidence supplied by root/native research.
- Only an isolated visual fixture passes. The browser test must load the production `web/client.mjs`, select a real original hero, learn/cast through real commands, run ordinary network operations and also exercise an offset iframe and native full-screen target.
- New cooldown/autocast overlays use physical DOM rectangles as logical child positions and are scaled twice. Preserve their original model animation and attach render/inspect/destroy through the HUD contract.
- Restoring native HUD tiles at1:1 exposes a legacy compressed portrait viewport or health/mana text anchor. Derive the portrait and resource-bar frames from original native/FDF evidence, distinguish transparent tile openings from actual native frame geometry, and verify the rendered viewport, projection aspect and CSS text rectangles against that geometry at desktop, phone and Pad sizes.

## Repeatable artifacts

Run `python3 -B games/dota/tests/layout_browser.py`, `python3 -B games/dota/tests/layout_hold_browser.py` and `node games/dota/tests/layout_hooks.mjs` from repository root. Outputs belong to `.local/dota/validation/layout/`, including the original pre-implementation red result, production browser screenshots, fixed-unit input/projection checks and scoped lint output. Source resources and independent browser results do not establish native Warcraft runtime or complete game release readiness.

The native portrait frame is180×171.2 at original top-left(415,967.55), equivalent to WebGL bottom-left(415,61.25), with original camera aspect225/214. The original text frames are health(428.75,1143.4,156.25,23.75) and mana(428.75,1172.5,156.25,23.75). Browser CSS frame checks use logical1/64px units, including CSS layout quantization of the health top coordinate; rendered portrait checks use exact rounded integer GPU viewports at all7 backing sizes. The portrait frame and resource text frames are separate from the texture alpha apertures.
