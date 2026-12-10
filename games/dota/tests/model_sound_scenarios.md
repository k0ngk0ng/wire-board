# Original model sound events

Before implementation, isolate these failure scenarios:

- A sound filename is guessed from a model name instead of following the original MDX `SND*` event through `AnimLookups` and `AnimSounds`.
- A sound referenced by the selected kits is omitted from the resident resource manifest or its original WAV body is corrupt.
- A track from another sequence plays, an event at the first frame is lost, or the exact event boundary plays twice.
- Duplicate original event objects with the same sound/time produce duplicate playback.
- A non-looping animation repeats a sound, or a looping/global sequence misses its next cycle.
- Restoring an attachment plays all historical sounds, or a pooled model inherits the prior instance's cursor.
- Renderer sampling changes authoritative skill state or creates additional gameplay/network operations.
- The actual browser plays a replacement clip, fetches a missing sound during play, or never submits the selected original clips after a real user gesture.

The source E2E verifies exact original event lookup, resource bodies and PCM metadata. `model_sound_e2e.mjs` samples real extracted MDX sequences with boundary and recovery scenarios. `hero_effects_browser.py` checks the real cast, impact and resurrection paths in Three.js, saves original-model sound identities and records actual browser playback submissions; this does not establish native attenuation/pitch parity.
