# Axe acceptance scenarios

The authenticated classic 6.83d hero is `Opgh`, with slots `A0I6/A0S1/A0C6/A0E2`. Source, isolated hooks and actual match artifacts stay under `.local/dota/validation/axe/`. These failure scenarios and executable tests precede the implementation. Native admission, aura timing, random distribution and dispatcher ordering remain explicit pending checks.

## Source and resources

- The map/JASS identity, hero slots, proper-name pool, tavern, original ability numbers, raw function bodies or resource hashes change unnoticed.
- NNI's `B0BI/BNss/B0EV` spell-block markers are confused with RKI's six magic-immunity abilities and key4252.
- The native `CommandAuraTarget.mdl ` trailing space is silently normalized and reported as runtime proven.
- Imported Axe Culling caster/buff models, Phoenix effect, FlareTarget2 sound or original short-effect sequences are omitted.

## Berserker's Call

- Tooltip300 replaces script325; newly arriving units are added after the initial enumeration, or an original excluded marker, structure, ancient or cyclone/shackle target is included.
- Magic immunity, invisibility, fog or mechanical classification is incorrectly used to exclude an otherwise eligible target.
- Taunt becomes stun, blocks ordinary movement/attacks, resets a repeated same-target windup, or restores an old order when it ends.
- Initial and 200ms reissues fail to wake sleepers, while immediate order interception ignores sleeping, B008 or native internal-order bypasses.
- The exact 2/2.4/2.8/3.2-second expiration, next-200ms caster-death cleanup or 40 armor is lost.
- An old overlapping Call timer fails to remove the shared armor ability independently of the newer taunt group.

## Battle Hunger

- Rank DPS differs from16/24/32/40, the timer differs from1second/10ticks, or the12% slow is missing.
- Target death, last hit or deny fails to end Hunger immediately; an unrelated death or a KillUnit with null killer incorrectly ends it.
- Dummy A04R kill attribution is not mapped to the owning main hero, while an ordinary pet kill is incorrectly mapped.
- A purge or newly gained magic immunity fails to clean up at the next timer; the unconditional final damage attempt after cleanup is omitted.
- Reapplication loses original eval-count guards, clears the shared buff during old-trigger destruction, or claims the creation-event dispatch order is native observed.
- The100ms movement-bonus scan is caster-centered, counts only this caster's Hunger, includes ineligible units or fails to cap six stacks at72%.

## Counter Helix

- Attack impact replaces the attacked/windup event; canceling an attack avoids a roll, or invalid attacker classifications consume random numbers.
- B03P is replaced by a raw skill-rank check; a removed aura marker or cooldown still permits a roll.
- Uniform20% replaces the original PRD coefficient5.570; equality passes the strict less-than check, failures are not retained, or a cooldown consumes random values.
- Rank damage100/135/170/205, physical flags,300radius or450/400/350/300ms cooldown differs.
- Mechanical attackers trigger it; eligible mechanical siege victims or the four A04R siege exceptions are excluded.
- Spin interrupts movement/casting/attacking, fails while stunned or extends past an older independent600ms stand-reset timer.

## Culling Blade

- Native damage is applied before the captured-HP threshold check; equality fails250/325/400 or Scepter300/425/550.
- Every native damage kill resets cooldown, a creep execute resets it, or a hero threshold branch waits for a normal death before resetting.
- Execute directly assigns HP zero, skips purge/Aetl removal, or bypasses Aegis/Skeleton King resurrection and normal death attribution.
- Magic immunity is conflated with the NNI guard; blocked casts do not consume the accepted spell's mana/cooldown.
- Threshold branches against creeps or resurrecting heroes omit the925radius live-friendly-hero40% movement/attack buff.
- Buff duration differs from6seconds/10seconds, death fails to remove it, independent old timers extend incorrectly, or ordinary native damage grants it.
- Scepter is guessed by name, changes shared rank data or loses the original6second upgraded cooldown.

## Integration

- Checkpoint replay changes PRD counters, pending timers, taunt groups, shared buffs, original effects or checksums.
- Persistent visual queries mutate simulation state or replace original art with new drawings.
- Human commands bypass taunt admission/costs/cooldowns; AI reads hidden enemy data or cannot issue legal source-derived skills.
- Passing simulated mechanics is presented as native-runtime/GPU acceptance or selectable readiness.
# Browser presentation failures

- Counter Helix selects Stand/Walk instead of the original Spin sequence, resets every render, cancels a real walk/attack order, outlives the script's 600 ms reset, or cannot resume from a checkpoint mid-spin.
- Culling Blade silently omits FC/FlareTarget2.wav, cannot decode its original body, plays it twice after a state recovery, or discards it behind a fixed 32-sound registry limit.
- The original A2KD overhead, B0FV speed target or Call/Hunger attachments are absent, use a replacement image, or do not produce visible GPU pixels.
- The original imported Culling target model has vertex-group indices 1/2 while the corresponding geosets each declare only one matrix group. Its malformed source must remain unchanged; rendering must keep all valid groups unchanged, bound invalid indices to a declared original group, retain the anomaly as an explicit unobserved native interpretation and never crash Three.js bounds calculation.
- Only the first original sound variant is prepared, later variants fetch during gameplay, or a presentation-only variant decision changes the deterministic rule state.
