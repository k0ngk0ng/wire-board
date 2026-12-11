# Earthshaker acceptance scenarios

Classic English6.83d `Otch`, Raigor Stonehoof, uses button order `A0SK/A0DL/A0DJ/A0DH`. Raw heroAbilList order differs. This failure inventory and tests precede implementation. All source/cache/candidate/results stay under `.local/dota/validation/earthshaker/`. Missing shared dynamic destructible support must remain a real blocker; no painted-wall substitute or modern Dota2 skill replaces original behavior.

## Original source and integration

- Map/JASS digest, original hero/table/func/strings, strength stats, command order, original models/BLP/SND, original tavern or point-value8 registration changes silently.
- WF1's registration order XC1→XD1→XE1→XF1→XG1 is ignored. Echo/Fissure effects must precede Aftershock native dispatch, otherwise killed reflector counts change.
- Source native omitted fields, AOws/AEfk event clocks, raw-unit classification or enumeration order is declared observed from tooltips/headless tests.
- Gameplay state, shared BLI value, attack-watchers, temporary obstacles, proxy timed life, random draws or flights escape checkpoints. Actor, team and original proxy owner are conflated.
- Ordinary operations exceed20B, or a partial candidate/mainasset write bypasses root registration.

## Fissure

- Native point-target A0SK becomes an arbitrary unit spell, or an empty legal point cast is rejected.
- EP3 creates anything other than24 synchronous B000 segments at60-unit steps, preserving PTI/PUI's playable-rect±50 clamping, source random facing and variation draws.
- C51's union of250-radius circles is replaced by repeated damage per segment or a smooth capsule. Cover first/backmost -190, last/frontmost1690 and perpendicular250 exact/adjacent fixed256 points; center gaps matter.
- A04R, structures, dead, friendly or disallowed ancients enter the union; fog/air/mechanical/ward are silently confused with native thunderbolt's separate organic admission.
- Damage differs from125/175/225/275, or A0SJ's zero-art native bolt stuns differ from1/1.25/1.5/1.75 seconds. Its proxy belongs to the victim's owner and appears at the victim, independently of main-caster fire damage.
- B000 is read only from scene.doodadTypes although it exists in war3map.w3b overrides. It inherits YTpb and the fixed BarrensFissure0 model, uses original2x2Default rows10/10, HP9999 and occH0. Render scale0.5 does not shrink pathing.
- The line only draws rocks, ground movement crosses it, overlapping lines incorrectly clear one another, a dying static tree rebuild removes a wall, flying movement is blocked, or original8-second RemoveDestructable fails to restore underlying navigation.
- A generic modern crack image replaces original BarrensFissure0/VolcanoDeath, or OA1/O81 removal is changed into KillDestructable and fake death art.

## Enchant Totem

- Native Aroa base-damage percentages100/200/300/400 become flat damage, include flat item bonuses in their base, or expire before/after14seconds.
- Original Broa SpiritLinkTarget is lost from weapon attachment, or ordinary attack release recomputes a later rank.
- FI3's ATTACKED observer removes Broa on windup/cancel/miss instead of watching the actual attacked unit for1.5seconds. Any settled damage from the original attacker, including spell/valid-zero damage, removes Broa; other-source/proxy damage does not.
- The watcher is discarded immediately on the first damage although F03 remains until its timer, or the global Broa observer incorrectly requires the attacker to be Earthshaker.
- Purge/buff removal/death leaves percent damage or an attachment alive. Recasting incorrectly stacks the same native buff.
- XF1's exact I00K Double Damage pickup/B01P removal/zero-timer AIrr reapplication is guessed from modern stacking. Its missing common pickup/native-powerup contract remains explicit until wired and accepted.

## Aftershock

- It triggers from items/unrelated spell IDs, requires first-learn registration, or applies before Echo's reflector capture and Fissure damage.
- ET3's real e00E/A0DI AOws is replaced by generic physical damage. Native ranks50/75/100/125,300radius and0.6/0.9/1.2/1.5second BPSE must remain separate from active damage.
- Organic ground admission is lost, magic immunity/true invulnerability/ward/mechanical/air and alliance are merged, or damage is wrongly credited to the main hero as its original event source.
- Caster death during the accepted active callback silently cancels already admitted native passive dispatch.
- Source e00E AF2/AG2 hidden/unpathable/invulnerable20s entry and null-killer expiry is bypassed or misrepresented as an untracked permanent dummy.

## Echo Slam

- Source F53's600radius `575+25` reflector group is restricted to tooltip575, current sight, organic/ground or a modern hero priority. Reflected native A0DM victims still use their own575organic-ground filter.
- The outer A0DH/A1OB carrier's omitted DataA is asserted native zero damage rather than an explicit pending-default profile.
- The literal F63 conditions `[1,2,2]` are silently corrected to `[1,2,3]`: rank1 sets shared BLI160, rank2 sets210, the270 branch is unreachable, and rank3 retains the global prior value (initial0). Preserve cross-caster state and rank3-first/rank1→3/rank2→3 sequences.
- F33 does not issue one original A0DM fan before initial P6I1 damage for every captured reflector, including later-dead reflectors, or BJI's original per-player proxy ownership/scale0.25 is discarded.
- Native echo40/55/70 and550missile speed/575radius are replaced with modern900speed or undifferentiated instant total damage. Native timing/filtering remains a named simulation profile pending runtime.
- Effective A0DM ranks omit native AEfk DataB maximum total damage and DataC maximum target count. Their defaults must not be inferred from unused rank4's950damage cap; source DataD100 maximum speed adjustment is preserved without claiming its native scheduling. Original Efk1/Efk2/Efk3/Efk4 metadata remains inspectable alongside the unresolved simulation profile.
- Scepter A1OB fails to add one extra fan for every hero OR illusion in the captured group, including a hero killed by the first pass. It is not a second initial-damage pass. A1H0's18/23/33 half-burst proxy is created but not issued by this source; it must not invent a third burst.
- o00Z's underscore model is replaced by invented shock art; the source is model-free, flying600sight for500ms. Native original ShockwaveMissile supplies echo visuals and SND.

## Repeatability

- Source/hooks omit a rank, native filter, literal defect or source function digest. Actual match skips real pick/learn/point cast/costs/cooldowns/basic attack or root-owned obstacle routing.
- Restored wall overlap, Aftershock ordering, shared BLI, retained Broa watcher or traveling echo differs in state, stats or checksum.
- Visual queries mutate rules, AI uses hidden positions/HP or wrong actor, or static/headless validation becomes an original runtime/release claim.

Run source then hooks; after root registration only, build the complete candidate under this hero's validation and run its actual-match test. Shared dynamic-destructible and powerup dependencies must be explicitly reported.

## Pickup listener contract before implementation

- Original F13 accepts only captured raw itemI00K and raw unitOtch; it has no learned-rank, Broa, illusion or alive gate. Unrelated raw items/units preserve B01P and all Totem state.
- Accepted onItemPickup removes B01P synchronously, preserves Broa, and stores a checkpointed zero-timer job. No proxy exists until the next declared logical timer pass. Repeated accepted events create independent jobs rather than coalescing.
- FO3 uses the saved unit current coordinates/owner when the timer executes, creates a real source e00E, adds AIrr rank1 and records an immediate none-target roar request. The source global-entry lifecycle remains20seconds; no DDpercent or B01P reapplication is fabricated.
- A real encoded ordinary pickup through existing Match inventory settlement passes a frozen original itemId/dropId context to the consumer and is rejected by its source filter. This is ordinary notification proof only, not I00K catalog/PowerUp/auto-consumption/roar-stacking acceptance.
- Exact source metadata must expose event, original proxy/order and nativePowerupConsumptionVerified:false. Native PowerUp ordering and Aroa execution remain the separate powerup owner contract.

## Shared native Roar gate before migration

Original A0DL and AIrr refresh the same CBuffRoar instance and alias; they do not independently add Broa/B01P percent producers. Preserve source/native red checks before removing the old independent attackPercentBonuses path. Totem requires castNativeRoar and alias-aware removeNativeRoar; unavailable service rejects ordinary admission and direct callback execution cannot fabricate a buff/bonus. Native Roar duration starts at actual execution, refresh retains max remaining duration, and sourceAtUs is trace only. Weapon art follows actual Broa presence rather than a forced14secondprivate expiry. Source pickup removes only currentB01Palias; source damage watcher removes only currentBroaalias. The powerup owner supplies snapshot nativeRoarDamageBonus and shared cache/withdrawal semantics; no local live-percent fallback is permitted.
