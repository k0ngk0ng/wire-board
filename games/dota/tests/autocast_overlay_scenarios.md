# Original autocast frame and derived HUD stats

The native UI skin selects UI-ModalButtonOn.mdx. That model contains no geosets and has four PRE2 emitters, the original HeroLevel-Particle texture and a looping Stand interval of 833 through 2500. Rendering only a canvas rectangle, replacing the model with a texture, setting a dataset or reporting an allocation does not establish visible animation.

- The HUD consumes scene.selection.commandButtonAutocast and already prepared original MDX and recursive dependencies. Missing configured resources fail instead of downloading after readiness or drawing a substitute.
- NativeModels and the existing original emitter interpreter must render the actual model and its animation. Enabled commands need both a real GPU paint and nonzero visible alpha pixels; animation samples must produce changing pixels. Disabled or hidden commands leave no residual painted pixels.
- The transparent overlay follows original command button bounds and never handles pointer events. It does not shift the original grid, replace icons or introduce another input surface.
- Desktop right-click and touch long press toggle once through the existing twelve-byte operations. Short click remains manual. Holding a command during a HUD rebuild preserves the gesture and the native frame instance; removing the command cancels the hold and removes the frame.
- Desktop, phone landscape and 320-pixel portrait resize update overlay bounds and retain visible native pixels without overflow or stale frames. Closing and reopening the learn menu, availability changes, blur and hidden-page behavior retain the existing input contract.
- HUD signature includes actual derived stats and native ability levels. An original Drow Ranger fixture must update displayed agility when Marksmanship is disabled at 425 and restored at 426, while learned skills, level, points and inventory remain unchanged. Repeated 424/425/426 transitions and checkpoint replay must not leave stale values.
- Inspect exposes model, enabled state, actual painted state, visible pixels, pixel digest, native sequence/time, emitter inventory and command bounds. Screenshots and alpha-only native frame images distinguish the generic autocast fixture from actual Drow behavior; neither claims native Warcraft runtime parity.

Reproduce with `python3 -B games/dota/tests/autocast_overlay_browser.py`. Results belong under `.local/dota/validation/autocast/overlay/`. Original resource extraction remains root-owned.
