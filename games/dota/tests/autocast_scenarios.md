# Autocast common command and input contract

The source case authenticates original A083 Bloodlust orders and On/Off BLPs. Match and browser cases explicitly attach A083 to Sven with a deterministic fixture strategy. They verify the common framework, not Ogre Magi behavior or native runtime parity.

- Two new operation names append opcodes twenty-three and twenty-four. Both carry the command in arg and use twelve bytes. Existing operation bytes retain their codes and lengths, and malformed or truncated messages fail.
- Missing query callbacks and unsupported commands return null. Queries return fresh boolean state without writing kit data. Missing callbacks, unknown or reserved commands, unlearned commands and hidden commands cannot accept toggles or consume sequences.
- Accepted on/off commands mutate only the kit's own state. They preserve movement, attacks, spell windup, channels, mana, cooldowns and spell-event counters, including repeated or paused/stunned toggles. Neither toggling direction dispatches spellStart, spellEffect, spellEndCast or Multicast.
- The ordinary manual command still uses native targeting, windup, mana, cooldown, spell start/effect/end and protection admission. Deterministic onTick automation must enter that same cast pipeline without adding network messages.
- Pending toggles, stored enabled state and automatic casts survive checkpoints and deterministic peer replay. Hiding or losing an ability does not delete its toggle state, cooldown or mapping.
- Desktop right-click toggles once. Ordinary click still prepares a manual targeted spell. Native context menus and repeat click after a long press must remain suppressed.
- Real touch short press is manual; a five-hundred-millisecond hold toggles once. Boundary cases include release before the threshold, movement, pointer cancel, two simultaneous contacts, independent releases, blur, page hide and a HUD rebuild while held. Rebuilds preserve the live gesture only while the same command remains usable, and removal or destruction releases its timer and references.
- Original On/Off icon presentation continues through abilityPresentation. No generated border or decorative replacement is introduced. Screenshots identify the generic original-map fixture explicitly.

Reproduce with `python3 -B games/dota/tests/autocast_source_e2e.py`, `node games/dota/tests/autocast_e2e.mjs` and `python3 -B games/dota/tests/autocast_browser.py`. Results belong under `.local/dota/validation/autocast/`.
