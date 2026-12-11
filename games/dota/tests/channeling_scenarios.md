# Shared root and spell lifecycle acceptance

Scenarios and actual-match tests precede implementation. All results stay under `.local/dota/validation/channeling/`. The frame simulation profile is explicit: channel deadlines run before hero-kit ticks; ordinary nonchannel ENDCAST runs in the effect frame; native backswing, item instant-order exceptions and same-frame timer ordering remain unobserved.

- Root is implemented as stun, blocks legal spells/items or ends a channel. A root must prevent movement and attack starts, cancel only an existing attack windup, and stop after the exact expiry frame or actual native buff removal.
- A stopped rooted move cannot resume its remaining route on expiry, a rooted queued cast in range is blocked, or a root with `disableAttack:false` disables attacks anyway.
- Beginning a channel leaves movement, an attack target or an old windup active. Skills and timers must still tick while the caster channels.
- The accepted spell start/effect/end lifecycle fires ENDCAST twice, loses original ability/slot/target/item context or fails to report a cancelled windup. An illegal command/item, learning or buying an item must not interrupt the channel.
- A legal replacement order, stop, usable item, stun or death fails to interrupt exactly once. The effect frame must transfer its accepted cast to the channel rather than immediately complete it.
- A natural channel ends after its deadline rather than before that frame's kit tick; checkpoint restoration changes the deadline, repeats old ENDCAST or loses its checksum state.
- Global mana regeneration works only for a hero's own kit, mutates state when stats are queried, adds duplicate identical auras, regenerates dead units or fails for mana-bearing nonhero units.
- Actual native edry ranged creep mana0/manaN500 is discarded at birth. Creature/summon/neutral initialization must preserve original initial/max mana in hundredths, and original75hundredths/s regeneration must remain under added aura regeneration.
- Shared rule validation is represented as native WarcraftIII channel/EntanglingRoots event timing.
- Computer skill/fallback orders must not interrupt an ongoing channel. Legal noninterrupting learning and purchases can precede the channel guard; attack, movement and another skill must wait for actual completion or an explicit player interruption.
