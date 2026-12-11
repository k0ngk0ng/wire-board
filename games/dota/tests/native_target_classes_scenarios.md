# Native ward, organic and normalized magic scenarios

These scenarios precede shared target classification and normalized magic admission changes. Original UnitData/UnitBalance/UnitAbilities records stay separate from invented mechanical or immunity flags. Keep source, red and actual-match results under `.local/dota/validation/native-targets/`. The complete native ATTACK_TYPE/DAMAGE_TYPE matrix and native automatic target filters remain pending; `magic` here is the recreation's normalized spell damage profile.

- An original HP5/movement450/A04R+A058 Healing Ward becomes mechanical, gains ACmi or passes organic-only Voodoo/Frostbite/Finger/point-effect filtering simply because it lacks a mechanical flag.
- Unit-target spells ignore original native ward/organic flags, including an allied Phantom Strike or Dark Ritual; rejection spends mana, starts cooldown, changes the old order or creates a projectile. Unknown/absent metadata must not silently invent a complete native target filter.
- The shared organic classifier rejects ordinary air, ancient, illusion or immune organic units, permits an explicitly mechanical/ward unit, changes HP/team/type or mutates state during queries. Structures remain a separate target rule.
- Point-target original organic effects damage a ward while primary target admission is fixed. Actual Frost Nova/Crystal Nova style commands must retain normal creature damage and leave nonimmune ward HP intact.
- Correct ward classification prevents ordinary attacks or raw script damage altogether. Do not globally make wards immune to magic; a normalized direct damage call still follows the actual immunity state.
- A known native RKI4252value1, ACmi or explicit immunity flag admits normalized magic damage, ignores live state changes, or incorrectly blocks physical/pure damage. Value2 releases immunity. Do not claim this proves the full original damage matrix, universal damage, ethereal units or all scripted attack-type exceptions.
