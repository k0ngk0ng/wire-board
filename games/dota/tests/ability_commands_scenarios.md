# Original auxiliary ability commands

Tests precede implementation. Keep four learned hero skills and attribute command4. Auxiliary original casts use independent command IDs, ability IDs, learned-rank slots and cooldown slots; Shadow Fiend adds X/C commands5/6 for A0FH/A0F0, both sharing learnedslot0.

- Only the first four casts are admitted, a cast to attributes4 is accepted, or an unknown command mutates its seat sequence. Accept only declared commands and preserve ordinary packet formats at most20bytes.
- Extra casts read hero.skills5/6 instead of shared learnedslot0, use a canonical ability's cost/animation/target mode, or share/reset the wrong cooldown. Test real original75mana/10second X/C definitions, swapped cooldown slots in an explicit generic fixture, ordinary learning and rank changes without cooldown reset.
- Primary command0 is cooled down and blocks auxiliary5/6; one auxiliary blocks the other; refresh or checkpoint truncates cooldowns to four. Allocate the required bounded cooldown slots and restore all independently.
- Malformed mappings duplicate a command, overwrite attributes4, reference an unknown ability, use fractional/negative/out-of-range ranks or cooldowns, or mutate a descriptor returned by a pure query. Reject before creating a hero; keep existing four-skill heroes unchanged.
- Cast-start/end/effect events, projectile rank capture, animation and renderer lookup use the command number as an index into the four learned IDs. Resolve the actual ability ID and learned-rank slot throughout the same normal cast pipeline, preserving kit command numbers.
- HUD gives X/C a new layout or a learning button, loses native hotkeys, shows a hidden negative Buttonpos, or assigns the wrong cooldown number to a button. Enumerate native cast commands, retain original grids/hotkeys, skip off-grid native buttons and keep research at four plus attributes.
- Desktop X/C and actual touch buttons send the wrong command or add a second operation protocol. Validate real browser input and peer replay; original icon pixels and cooldown states must be reproducible.

Generic framework fixtures may attach authenticated original Raze definitions to Sven solely to exercise mapping. Those fixtures do not accept Shadow Fiend's actual damage, souls, aura, Requiem, model or complete hero implementation. Full Shadow Fiend build/casts/browser acceptance remains separate.
