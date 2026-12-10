# Anti-Mage acceptance scenarios

The authenticated classic6.83d hero is Edem, key antiMage, slots A022/AEbl/A0KY/A2WE. Original weighted proper names retain six Magina entries and one BurNIng. Failure scenarios and executable tests precede implementation. Results and candidates stay under `.local/dota/validation/anti-mage/`; original WarcraftIII execution and native timing remain unobserved.

- Mana Break becomes modern Counterspell, loses original Afbk28/40/52/64 mana cap or0.6 physical damage per actual burned mana, burns unavailable mana, burns on a miss or hits friendly/structure/immune targets.
- Feedback uses current raw attack damage as mana damage, applies magic resistance instead of physical armor, changes attacker attribution, double-counts the primary hit or makes no-mana targets take bonus damage. Native orb priority, critical/lifesteal/illusion behavior and event grouping remain pending profiles.
- Blink becomes an invented fixed dash, changes60mana, cooldown12/9/7/5seconds, native range99999, max1000/1075/1150/1150 or minimum200, compares unquantized geometry or loses integer-boundary/pathing behavior.
- Native AEbl disjoint is applied to every spell, fails original dodgeable physical/AHtb missiles, forgets captured target generation or escapes replay/checkpoints. Scripted self-tracking projectiles and lightning retain their own source rules.
- U72's original h06K HeroDemonHunter shadow, Spell Throw animation, disabled pathing, Aeth/Aloc/A04R markers,5second RemoveUnit or original start/effect separation disappears.
- U62/U32 uses new Blink particles instead of the native model, loses initial hero alpha0/shadow175, shadow timeScale0.5,30ms timer,40evaluations, shadow step4, hero step11, white tint or explicit final ShowUnit(false). Native AEbl duration400ms versus effect/relocation and shadow coordinates remains pending.
- Spell Shield becomes active spell reflection, removes classic AIdd passive remaining damage0.74/.66/.58/.5 or replaces multiplicative standard hero/item magic resistance with additive percentages.
- G2O's equipment-triggered A0KY remove/add/rank restoration is lost or modern item stacking is silently assumed. Native same-code AIdd application order/strongest selection and fixed-point intermediate rounding remain explicit pending checks.
- Spell Shield changes physical/pure damage, regenerates mana, invents a shield model or ceases to apply after learning, gear changes or reconnect.
- Mana Void uses a moving projectile or delayed mana deficit instead of QN2's immediate SPELL_EFFECT captured `(0.35+0.25*rank)*(maxMana-mana)`.
- Mana Void changes mana125/200/275,70second cooldown, range600 or C51's actual525enumeration radius. No-mana primary targets become illegal or prevent the original ministun/effects.
- QN2's0.1*rank is used directly as stun time: DD1→DB1 maps all three values to A0X6 rank1, whose actual native duration is250ms. The target-owned e00E/A0X6 proxy and original friendly-target stun admission remain separate from the damage source.
- C51 is replaced by a generic organic/visible/nonimmune filter: the original script checks enemy, living, nonstructure, noA04R and nonancient except CI1's eight explicit types. Mechanical, hidden or invisible nearby units must retain their source admission; invulnerability and native magic immunity still govern actual damage.
- Mana Void uses P6I3 or pure damage instead of original P6I1 ATTACK_TYPE_NORMAL/DAMAGE_TYPE_FIRE, ignores target Spell Shield, loses caster attribution or wrongly requires nearby victims to have mana.
- NNI blocked primary targets consume no costs or still run QN2; immune primary targets incorrectly prevent nearby valid units being processed; full-mana/zero-mana-deficit damage is invented.
- Original BlinkCaster, DragonHawkMissile/SpiritOfVengeanceMissile chest effects, Enchantment ground effect, NightElfBuildingDeathSmall1 sound or native effect lifecycle is lost.
- Scepter support is invented although EF1 has no Edem branch; Counterspell replaces Spell Shield or a modern Mana Void cooldown rule is added.
- AI reads hidden targets, bypasses human Blink point casts or Mana Void admission/cost/range, or cannot use both active skills. Effects/alpha/generations/pending casts/resistance or RNG escape snapshots/checksums; visual queries mutate state.
- Source and headless simulation success are reported as original-machine timing, GPU/audio parity or all112heroes complete.
