# Original looping sound acceptance

Write the real-browser acceptance before sound changes. Keep reports under `.local/dota/validation/sound-loop/`. The test uses an already extracted original WAV body and the real running browser audio clock; it does not claim native WarcraftIII audio parity.

- A native loop plays as one finite transient, repeated updates restart it or more than one voice is created for the same token.
- A stop event affects other tokens, cannot stop the active native voice or leaves a loop after mute/hidden-page cleanup.
- Recovered hero skillState cannot restore its desired loop without replaying old events. Pure audioLoops queries must not mutate simulation/checksum state or download resources.
- The original captured world position is replaced by the caster's later position, owner-only/visible-source admission is ignored or the platform loop bypasses registered/prepared local audio bodies.
- The platform bridge calls transient/spatial for a loop, uses an unbounded unvalidated token, fails to call the existing audio.stopLoop port or claims platform-native output from standalone audio testing.
