# Original tower true-sight caster art

These renderer scenarios precede implementation. Root owns Adts data, range, target detection and resource extraction. Renderer consumes only each original blueprint's trueSightEffect model/attachment, independent from whether an invisible target exists.

- All source-enabled towers retain their original MagicSentryCaster model overhead while alive and visible. Both factions and ordinary camera views must work; no custom circle, label, replacement model or target-triggered toggle is permitted.
- Sentinel animated buildings use existing NativeInstance bones. Scourge batched buildings must reference their existing shared static pose skeleton, transform original attachment pivot through the placement matrix, and never allocate another tower skeleton merely to attach caster art.
- Parent scale/facing/animated bones and camera changes keep the marker at the original attachment. Shared geometry, original body/shadow rendering, static batching and picking remain intact.
- Current team visibility, offscreen culling, death, round reset, checkpoint rebuild and pool reuse remove/recreate exactly one marker per eligible tower. Fog must not reveal an enemy tower or persist a marker after death.
- Actual original MDX textures, sequences, UV/particle animation and shader pixels are required. A draw-call or model metadata alone cannot establish visible caster art. Retain same-frame GPU differences and PC/phone screenshots for both factions with no invisible targets present.
- Repeated sync/rebuild must not duplicate models or active emitter states. Renderer remains read-only with respect to match checksum, ordinary sight and true-sight detection ranges.

All scratch data and evidence belong to `.local/dota/validation/tower-true-sight/browser/`. Source/native observations are distinct from dedicated production-class browser evidence.
