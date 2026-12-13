# Original model sound events

Before implementation, isolate these failure scenarios:

- A sound filename is guessed from a model name instead of following the original MDX `SND*` event through `AnimLookups` and `AnimSounds`.
- A dangling original AnimLookups label crashes extraction or receives a guessed replacement; unavailable definitions must remain explicit unavailable bindings with the exact original label and model references.
- A sound referenced by the selected kits is omitted from the resident resource manifest or its original WAV body is corrupt.
- A track from another sequence plays, an event at the first frame is lost, or the exact event boundary plays twice.
- A 3D event is pinned to the model origin instead of its animated event bone. Check the level-up model at 32 and 33 ms under a translated, rotated and scaled transform. Moving the bone afterwards must not change the recorded coordinates. A model without a usable bone must keep its supplied world origin.
- Duplicate original event objects with the same sound/time produce duplicate playback.
- A non-looping animation repeats a sound, or a looping/global sequence misses its next cycle.
- Restoring an attachment plays all historical sounds, or a pooled model inherits the prior instance's cursor.
- Renderer sampling changes authoritative skill state or creates additional gameplay/network operations.
- The actual browser plays a replacement clip, fetches a missing sound during play, or never submits the selected original clips after a real user gesture.
- Original acknowledgement variants are discarded by extraction or preparation; the platform's first 32 registrations prevent later heroes or explicit scripted sounds from playing.
- A malformed registration, replacement or aggregate memory overflow corrupts the resident bank; a duplicate key consumes capacity twice.
- An explicit skill sound plays for an unseen local source, is lost after the accepted spell event, or replays when recovering the same checkpoint.
- An owner-only InterfaceError emitted at a legal spell start is heard by a different platform actor despite the original local-player audience.

The source E2E verifies exact original event lookup, resource bodies and PCM metadata. `model_sound_e2e.mjs` samples real extracted MDX sequences with boundary and recovery scenarios. `hero_effects_browser.py` checks the real cast, impact and resurrection paths in Three.js, saves original-model sound identities and records actual browser playback submissions; this does not establish native attenuation/pitch parity.
