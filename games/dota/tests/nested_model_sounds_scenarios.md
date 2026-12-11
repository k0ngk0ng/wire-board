# Nested original model sound failures

- An original model is resident through a real ATCH dependency but its SND events are omitted because it was not an initial combat resource.
- Uppercase MDL attachment paths, repeated references or deeper model dependencies terminate traversal or produce duplicate bindings.
- A real nested model or its required textures are absent from `CombatData.resources`, so the resource graph cannot retain its model-to-sound edges.
- ASWE in NEBirth, AUB1 through AUB4 in UBirth, or MANG/MANL in BlueMissile are bound only to unrelated direct models.
- Only one original FileNames variant is retained, or a missing original file is replaced with a guessed clip.
- An original dangling SoundLabel crashes traversal or is fabricated as an available sound instead of retaining the current explicit unavailable binding.
- Traversal adds an unreferenced hero/model or scans the whole archive instead of following dependencies of the actual initial resources.
- Repeating extraction changes resource order, sound variants, model references or availability.
- The sound graph loses a child-model edge even though all required original bytes are available.

Run `python3 -B games/dota/tests/nested_model_sounds_source_e2e.py`. It reads the authenticated classic archives with a private workspace and writes only `.local/dota/validation/combat-framework/nested-model-sounds/`. It uses the actual extract.model_dependencies parser and original SoundInfo tables; it does not change playback limits, fabricate absent files or claim original runtime/audio observation.
