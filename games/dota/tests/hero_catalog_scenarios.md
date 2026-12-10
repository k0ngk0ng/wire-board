# Original hero source catalog

- Parse ZE1 DC0, DD0, DT0, DS0 and SYI/SNI declarations from the authenticated 6.83d script. Cover the 112 unique heroes and the 12 taverns actually present in the scene, with native purchase and research button positions.
- Read all race, item and common ability profiles. Attribute Bonus is identified by its actual identity; an Aamk native base does not make Drow's Marksmanship an attribute helper. Preserve four hero skills, their original raw order and research order.
- Preserve native fields and level-specific mana, cooldown, range, duration, target filters, order and behavior classification. Preserve fractional attribute gain in hundredths rather than reducing 2.65 to one decimal place.
- Index integer rawcodes, FourCC constants and constant aliases. Include direct calls, function callbacks and literal ExecuteFunc links in bounded per-skill graphs. Distinguish shared routers, native declarations, script carriers, truncated graphs and dynamic executions.
- Save source function bodies, normalized source ranges and SHA-256 evidence outside Git. Every graph node and owned segment must resolve to authenticated source evidence; static presence does not establish execution or implementation.
- Produce a source catalog, a small hero index, per-hero runtime metadata and resource roots. Keep the current combat data and preload resources byte-identical. Do not extract or preload all 112 hero models while producing source metadata.
- Only the existing Sven and Sniper runtime is marked implemented. Candidate rankings expose reusable native primitives and outstanding script mechanisms, and never mark an unimplemented hero selectable.

Failure cases: incomplete DC0, duplicate indexes or rawcodes, missing tavern membership, duplicated tavern membership, missing item-profile skill names, wrong attribute exclusion, layout collisions, missing original resource references, unsupported native codes, incomplete rawcode indexing, cyclic callbacks, graph limits, dynamic ExecuteFunc targets, missing function segments, stale combat metadata and nondeterministic repeated output.

Repeatable results are written to `.local/dota/validation/heroes/`.
