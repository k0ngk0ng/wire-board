# Native disarm and silence admission failures

Source and failure inventory precede implementation. The original A2NW is ANdh with Nsi1/DataA silenceFlags3, original B0GD, organic friend targets, reqLevel1 and durations3/4/5/6 seconds. Native field extraction and Game.dll static evidence are retained in `.local/dota/validation/silencer-control/`. Static data and assembly do not establish native runtime event ordering.

- Physical prevention is implemented as root, stun, pause, forced miss, zero damage, or a global skill/item lock.
- Melee and ranged prevention bits are swapped, combined regardless of mask, or inferred from missile speed such that instant ranged weapons fail. Current weapon/form changes must change the matching type without rewriting the stored mask.
- A matching attack starts or releases while the native buff is active; ordinary orders are discarded rather than retained for expiry; a blocked manual physical ability charges mana or cooldown before release.
- A matching accepted physical windup survives application; an unrelated hero cast, hero channel, item windup, item channel, movement order, teleport or inventory use is cancelled by physical disarm.
- Existing root/hex/pause attack prevention stops working when the new independent predicate is added.
- Exact expiry remains blocked or an adjacent previous frame unblocks early. Positive integer milliseconds round up to50ms. Fractional, nonpositive, unsafe, invalid-source or unsupported flag input mutates state.
- Source/ability refresh duplicates records, an older expiry removes another active source's shared buff, or buff removal leaves effective disarm. Native purge and death must clear the corresponding records and raw marker without removing a different active status.
- Querying active controls changes checkpoints; restore loses source, ability, raw buff, mask, deadline or independence from movement and spells.
- Invulnerability is silently treated as magic immunity, or allowing one admits the other. Ordinary silence still rejects invulnerable units by default; old callers retain their current magic-immunity policy. Source-backed calls explicitly declare `allowMagicImmune`; the original reqLevel>1 exception and `MagicImmunesResistUltimates=0` are distinct from target flags containing invulnerable.
- No-false-global-claim: an isolated hook success or source extraction is presented as real Match consumer acceptance. The Match owner alone adds the required update hook after the missing-module red result has been recorded.

Run `node games/dota/tests/disarm_e2e.mjs [combat.json]`. It uses registered existing heroes, real compact commands, original item use, actual physical/spell execution, death/purge and checkpoint replay. Verifiable output is `.local/dota/validation/silencer-control/match.json`. The Silencer-specific actual-match test remains a separate root-registration gate.
