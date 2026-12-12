# Native volume group and pitch failures

Rules/audio.md and the platform GameAudioPort contract are read before implementation. The original NJ3 mutes UnitSounds, Combat, Spells and Music, then each independent rank-plus-two-second timer calls VolumeGroupReset. The original Venomancer Gale event declares pitchMilli1200. No static source extraction, mocked port call or silently skipped sound establishes native playback acceptance.

- The 12.121-second opening horn would be discarded by the five-second transient limit. Verify the prepared original WAV can start, advance beyond five seconds at the scripted volume, and stop on mute.
- Audio state exists only in the96-event presentation ring, so late join, reconnect, event cursor recovery or checkpoint restoration loses a currently muted group or incorrectly replays old sound.
- A later overlapping cast extends all resets or the earlier original reset is ignored. Same-frame operations lose deterministic order; a reset changes only four groups when the original resets every volume group.
- A client changes rule state while querying volume groups, or a visibility, actor, camera or faction filter suppresses the global operation.
- The game's original effect gate becomes a user mute switch, bypasses platform mute, creates a game AudioContext/player, or reloads a sound after its original prepared local body is already resident.
- A group mute only skips future calls or stops voices. Original zero volume must leave active native voices advancing at their current pitch and media position; resetting gain must not start a fresh playback or replay an expired voice.
- Unmuting the original group resurrects sounds stopped by platform mute, page hiding, leaving the game, failure or explicit stop. Recovering the page queues old one-shots or changes the epoch/event deduplication identity.
- Original sound group membership is guessed from filename or camera distance. Unit movement, interface, ambient and fire groups must remain independent of the four source-muted groups; unknown native channel mapping is recorded rather than fabricated.
- pitchMilli1200 is dropped by DotaSound, the DotA bridge or the platform transient/spatial consumer; the media keeps rate1, preserves pitch or restarts unnecessarily when a looping voice's volume or pitch changes.
- Invalid/fractional/unsafe pitch or volume-group values enter rule state or cross the bridge. Business values use integer basis points and milli pitch; native gain/rate conversion happens at the platform media boundary.
- A successful isolated port transcript is presented as actual original audio. Browser artifacts must expose real prepared-source reuse, native media/output progress, a nonzero sample before mute, silent gain with continued progress during mute, reset without a restart, and1200 milli pitch reaching the actual source node/media.

The proposed rule contract is a small checkpointed current-volume object and independent kit reset queues. Presentation reads that object without consuming or changing it. The platform needs owner-scoped group gain over live voices and original pitch support in transient/spatial options; exact public names and file ownership remain root-coordinated. The existing GameAudioPort.loop rate capability alone does not supply those missing short-voice controls.

Artifacts belong under `.local/dota/validation/silencer-audio/`. Browser and port evidence, current-rule replay evidence, native-source policy evidence and unresolved platform capabilities are reported separately.
