# Zeus acceptance scenarios

The source is classic 6.83d `Hmbr`, Lord of Olympus. Slots are `A020/A2WQ/A0N5/A29G`. All artifacts stay under `.local/dota/validation/zeus/`. Failure cases and source/hooks/match tests precede implementation. Original AOcl carriers, JASS logic, damage flags, visibility, true sight and explicit simulation profiles remain distinct; incomplete native behavior never becomes ready merely because four callbacks exist.

## Original data and appearance

- Map/JASS identity, slots, native numbers, target modes, original models/textures/sounds or raw function bodies change unnoticed.
- The five constant `StaticField_*Code` helpers bypass `combat.function`.
- Hmbr's original `animProps=alternate` is lost or its eight-entry proper-name pool is replaced with a single fixed name.
- Unselected hero/dummy art is loaded unnecessarily, or native lightning is replaced with an untextured custom line.

## Arc Lightning

- The outer zero-damage, single-target A020 carrier is substituted for actual A1FM damage and target counts: 85/100/115/145 and 5/7/9/15.
- The real native AOcl 500 bounce radius, no damage loss, 1500 visual speed or CLPB/CLSB distinction is lost.
- A script Bolt delay is reused as an asserted native AOcl interval; source declares no JASS bounce timer.
- The e02C caster proxy's 50 ms following, eval-count greater-than-80 stop or 10 second lifetime is forgotten.
- Targets are all damaged at once, independent arcs share state, a hop repeats illegally under the declared simulation profile, or a checkpoint loses pending lightning.
- Native AOcl first-hit/hop scheduling, retargeting, immunity, source attribution or visibility is claimed observed from object tables alone.

## Lightning Bolt

- The original unit-or-point spell is restricted to one target mode, or common validation permits an empty unit cast.
- Ground selection uses tooltip 250 instead of the source 325+25 radius, targets a nonhero or includes a source-disallowed RKI/ancient/marker/dead/friendly unit.
- An invisible hero that passes CJ4 is excluded merely because it is invisible or outside current vision.
- Direct unit targeting ignores its native organic, visible enemy restrictions.
- Damage differs from 100/175/275/350, is immediate instead of PDI's 250 ms delay, or is recomputed after learning another rank during the delay.
- UUI's A0R9 10 ms stun/BSTN is replaced with the hero-level tooltip's unspecified duration, applied at delayed damage time or allowed to leave interrupted orders active.
- An empty ground cast fails to draw original lightning, consumes no mana/cooldown or creates an invented damage victim.
- Fixed reveal center differs from the selected hero/current point; e000's flying sight750/true-sight750 and 4.5 second lifetime depend on caster survival.

## Static Field

- Current HP is replaced by maximum HP, rank fractions differ from 5/7/9/11%, or a nonlethal floor is invented.
- The exact source 1225 boundary is replaced with tooltip1200.
- CX4's enumeration is silently changed: enemy alive nonstructures without A04R are included even in fog/invisibility or with ancient/mechanical classifications.
- Items/other spells trigger the field despite CH4's four allowed ability IDs, or a ground Bolt with no main victim fails to trigger the field around Zeus.
- Damage/VFX uses the active spell's native profile rather than explicit ATTACK_TYPE_NORMAL/DAMAGE_TYPE_MAGIC and overhead ForkedLightningTarget.
- Trigger registration JT1→JR1→JP1→JQ1, actions versus conditions or native zero-cast-point dummy scheduling is falsely declared runtime calibrated.

## Thundergod's Wrath

- The field is treated as a local area attack or limited to current terrain vision. Ordinary non-invisible enemy heroes in fog must not be removed from the global candidate set.
- The source CD4 enumeration loses the explicit H00J/N0MM exclusions, hero type or enemy-owner relation; dead/immune/invisible enumeration is conflated with actual native target admission.
- Damage differs from A05S levels5/6/7 =225/350/475 or Scepter levels8/9/10 =440/540/640.
- A new reveal silently retroactively changes the same cast's invisible-victim decision under the declared pending profile.
- e039's flying sight1000/true-sight900/3-second lifetime is omitted, follows a moving hero or ends when Zeus dies.
- Unseen, invisible and undetected are treated as one boolean. New-dummy visibility/detection timing is claimed observed because Aloc was mistaken for Atru.
- Scepter is guessed from text, changes shared rank data or changes a spell already scheduled.

## Native lightning and integration

- The actual Lightning.blp, segment100, width50/30, noise0.05, UV0.5, RGBA255 or two-second data duration is discarded.
- Sky strikes use a hand-painted image or an incorrect source height instead of the original flying dummy height1000 and target endpoint.
- Counter/reveal/delayed-damage/chain/FX state escapes skillState or declared checkpoint collections, or changes after restoration.
- Current simulation cast-point plus Cast-field addition is presented as natively verified timing.
- AI uses hidden enemy positions/HP for ordinary unit casts, bypasses human costs/cooldowns or is unable to use legal point/global orders.
- Manual tests green are reported as complete native or original GPU acceptance.
