# Vengeful Spirit acceptance scenarios

The authenticated classic 6.83d hero is `Hvwd`, stable key `vengefulSpirit`, slots `A02A/A17O/ACac/A0IN`. Source, hooks and actual-match results stay under `.local/dota/validation/vengeful-spirit/`. Tests precede the implementation. Native object data, script supplements and unobserved simulation profiles remain distinct.

## Original data and appearance

- Hero identity, original slots, agility tavern/button, four-entry proper-name pool including `820`, original art or authenticated function bodies change unnoticed.
- All missiles, effects, buff art, original SPLK texture or local InterfaceError sound are replaced by invented graphics or sounds.
- NNI spell-block markers become magic-immunity admission checks; the Scepter replacement is inferred from item names.

## Magic Missile

- Native100/175/250/325damage,1.45/1.55/1.65/1.75second stun,110/120/130/140mana,13/12/11/10second cooldown or500range differs.
- The1250speed homing FrostBolt projectile is replaced by immediate damage; a captured rank changes in flight or the caster's death erases a launched projectile.
- The weapon-attached ManaFlare effect is delayed from SPELL_CAST to SPELL_EFFECT or appears only when the projectile hits.
- Native AHtb impact/disjoint/visibility/immunity and event timing are reported as runtime observed from object tables alone.

## Wave of Terror

- The spell is a single line hit or a uniform radius: source OK4 runs100ms ticks at ten centers0..1800, advancing200 each tick and stopping at counter>10.
- A unit takes scripted damage more than once per wave; units at325damage boundary or outside the independent300Howl armor boundary are confused.
- Damage differs from30/50/70/90; P6I7's normal universal branch becomes magical or physical, or Aetl/B01N fail to select the original magical branch.
- Native A0AP armor reduction3/4/5/6,15second duration, separate magic-immunity admission or repeated Howl refresh is lost.
- Original center clamping, native proxy movement/order failure, caster-death independence or effects at fixed world positions are omitted.
- Even ticks fail to KillUnit e02A, fire a non-null killer event, affect rewards, lose500flying death vision or claim FogFlashTime3seconds is measured native corpse timing.

## Command Aura and death aura

- Flat item/Luna damage is multiplied, primary attributes/base dice are excluded, or Sven's base damage multiplier combines incorrectly with12/20/28/36percent.
- The900radius native aura's source/recipient melee/ranged flags, illusion-bestow rule or signed BOac interaction is replaced by an unqualified generic aura.
- An illusion registers the original real-hero first-learn death trigger or incorrectly creates a death illusion.
- A real Venge death with a hero killer fails to add the corresponding negative aura container A2WV/A2WY/A2WW/A2WX to that killer.
- ZMO mapping differs: hero killers, including illusions, remain themselves; nonhero A04R killers map to their owning main hero, ordinary pets do not.
- Negative aura affects Venge's allies instead of the killer's allies, the killer's death fails to remove all four containers immediately, or Venge resurrection fails to remove them at the next1second poll.
- OU4 is falsely treated as destroying its trigger: its original timer persists and may remove later containers; equal BOac positive/negative stacking, native refresh/linger and full target admission remain pending.

## Nether Swap

- Normal hero-only700/950/1200range and45second cooldown or Scepter A1AW10second cooldown/creep targeting differs.
- A caster on native unwalkable terrain reaches effect/cost/cooldown instead of original SPELL_CAST stop/cancel and owner-only `Cannot use nether swap here`/InterfaceError.
- An ally's NNI marker blocks a friendly swap, or enemy spell block is confused with magic immunity.
- The zero-second scheduled swap becomes immediate, captures coordinates at timer time, loses pending state on reconnect or omits the target4407one-second marker.
- SetUnitPosition is replaced by an unrelated coordinate assignment policy; pathing correction/order interruption or MN's four target-region5second pathing bypass is claimed natively calibrated.
- Two endpoint square±300 tree removals become circular, clear the wrong destructable types or fail to update movement/vision/checkpoints.
- SPLK Spirit Link width45/noise0.04/UV0.5 and scripted purple RGBA0.5/0/1/1/0.3second lifetime are lost.

## Integration

- Wave hit sets, aura members/death monitors, pending swaps, projectile rank, effects or PRD-independent state escapes checkpoints/checksums.
- Persistent visual queries change gameplay state; short native effects are silently looped or death/release phases disappear when units are removed.
- AI reads hidden unit positions/HP, bypasses human costs/admission or cannot use legal missile/wave/swap orders.
- Passing source-derived tests is reported as native runtime/GPU acceptance or selectable readiness.
