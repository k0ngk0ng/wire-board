# Ursa Warrior acceptance scenarios

The authenticated classic6.83d hero is Huth, key ursa, command slots A03Y/A1P9/A2X2/A0LC. The original FurbolgTracker model and weighted Ulfsaar/Fuzzy Wuzzy names are preserved. Tests precede implementation. Results and candidates stay under `.local/dota/validation/ursa/`; native WarcraftIII execution, attack damage capture and timing remain unobserved.

- HeroAbilList order is used as command order instead of original Buttonpos, or absent war3map.w3u is silently treated as an observed override. Original custom SLK unit data and war3map.w3a coverage remain explicit.
- Earthshock changes native AHtc90/140/190/240 damage,385radius,75mana,6second cooldown, ground/organic admission or four-second movement slow25/35/45/55percent. Flying, allied, structural, mechanical or immune units are damaged; attack speed or stun is invented.
- WarStompCaster origin, B02G StasisTotemTarget overhead, Overpower's A1N6→A1N5 HeadhunterWEAPONSLeft overhead, Fury RoarTarget overhead or Enrage's dual-hand BloodlustTarget is lost.
- Overpower changes original AIas+400percent IAS, mana45/55/65/75, cooldown10seconds,15second timer or captured3/4/5/6attack limit.
- O24 counts successful hits instead of all owner ATTACKED starts, ignores buildings/allies/misses/canceled windups, or survives death/dispel/expiry. Native AS ceiling and exact last-attack interval remain pending.
- Recasting Overpower after strictly more than one second clears old abilities before a new application, or recasting at/below the exact one-second boundary incorrectly destroys the old watcher. Source E31's eight ability IDs must remain the actual dispel filter.
- Fury Swipes is implemented as modern extra spell damage or evasion rather than source OW4→OV4→OZ4→OH4/OG4 plus native CS AIat bit abilities.
- Fury learning registers illusions or repeats its real level-one watcher. Source4274global200ms guard, one-second same-source target damage watch, zero-damage event admission or watcher timeout disappears.
- OF4's first count forced to2, first post-damage G41(step), current-rank15/20/25/30step, cap500 or later target ATTACKED G41(step*count) is replaced by a generic stacks*damage hit callback. Native first-hit/current-hit damage capture remains pending.
- Old310ms OA4 reset timers are canceled by new temporary bonuses or target changes; independent timers must always clear the global CS group when due. Native attack release versus those resets remains an explicit simulation profile.
- Per-target824count/825expiry is merged across targets, purge clears the unbuffed wound, caster death clears still-living target wounds, or strict expiry `<elapsed` becomes inclusive. The one-second monitor can retain a15second wound until its next strictly-later poll.
- Fury victim death fails to destroy its overhead effect/count, or damage from another source/target qualifies for an owner watch. Physical/magic immune enemies retain the source attack admission.
- Enrage becomes modern reduction/status resistance, costs mana, changes15second duration/CD25 or captures cast-time health instead of current health.
- O54's250ms periodic update and any accepted SPELL_EFFECT refresh is replaced by every-frame or attack-start refresh; O94 has an empty if body and must remain without invented work.
- Enrage uses ideal5/6/7percent rounding instead of declared f32 `.04+.01*rank` then R2I profile, loses current-rank reads or silently changes the profile to native-observed arithmetic.
- G21 BS and G41 CS share one bonus or lose their nine distinct AIat bits. G21 retains only bits0..8; values511/512/513 must map511/0/1, while Fury source explicitly caps input at500.
- Enrage buff B02H death/expiry/E31 purge fails to clear BS, or clearing Enrage accidentally clears Fury's CS and temporary timers. Native Berserk instant-cast/order behavior remains pending.
- Native hidden abilities, original resources, timers, wounded targets, watches, raw/encoded damage, rank changes or effects escape checkpoints/checksums; presentation queries mutate simulation state.
- AI reads hidden targets, issues an active Fury order, bypasses human costs/targets or cannot use all three active spells.
- Source/headless success is reported as original-machine capture, native attack-speed/damage-stage calibration, GPU/audio parity or all112hero completion.
- Browser acceptance casts Earthshock on an actual enemy in the original map and checks original WarStompCaster/StasisTotemTarget rendered pixels. Overpower must show the original overhead weapons model; Enrage must attach BloodlustTarget to distinct left/right hand bones. An actual attack must create the original Fury RoarTarget effect and checkpoint restoration must retain all active native effects without renderer errors.
