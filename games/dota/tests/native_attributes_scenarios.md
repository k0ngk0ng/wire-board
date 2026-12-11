# Permanent native hero attribute failures

Original Silencer N73 subtracts two from `GetHeroInt(victim,false)` immediately, with `SetHeroInt(...,true)`; N63 adds two to the living recipient when IJ1/ID1 finishes its original flight. N73 contains no learned-skill check or minimum-INT branch. Source filters, range, killer ownership, victim exclusions and arrival/death decisions belong to the hero kit.

- A permanent change is stored in Silencer's own kit instead of the affected hero, or disappears on death, resurrection, checkpoint or replay.
- Source item, attribute-point or level gains are overwritten, counted twice or changed by querying the stored adjustment.
- Arbitrary other heroes receive stale INT, mana capacity or primary-attribute damage because the common derivation ignores the permanent adjustment.
- Changing multiple attributes partially mutates state when one value or key is invalid; integer addition overflows; signed changes are silently clamped to an invented minimum of one.
- Applying a loss to the already-dead victim is rejected, or loss and later recipient gain are incorrectly combined into one atomic action.
- Renderer, stats or blueprint queries mutate the stored offsets.

The storage helper accepts signed integer deltas in `unit.skillState.nativeAttributes`, independent of the unit's own kit. It does not apply a guessed native SetHeroInt floor, recalculate current mana or perform source filters. Native setter low boundaries and current-vital adjustment remain explicit pending evidence.

Run `node games/dota/tests/native_attributes_e2e.mjs --storage-only` for the independently authorized checkpointed storage contract. The default command also exercises actual common heroStats integration and is expected to remain red until root releases `combat-rules.mjs` after the current batch. Reports are separate under `.local/dota/validation/combat-framework/native-attributes/`.
