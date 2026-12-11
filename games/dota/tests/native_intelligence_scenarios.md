# Native SetHeroInt integration failures

The original N73/N63 use `SetHeroInt(...,true)`. Authenticated static chains show a signed base delta with no minimum-one or minimum-zero clamp in the integer write, map IntManaBonus 13, an integer-rounded contribution delta, and permanent-true mode 2 adding the same delta to current and maximum mana. Positive changes set the maximum first; negative changes set current first; normal current values remain inside the native ordered bounds. Main-attribute damage follows the INT difference. The original map regen contribution is 0.04 per INT, while its complete native consumer remains pending.

- Any hero other than Silencer fails to receive the permanent base change, or item/attribute-point bonuses are included in the false/base getter.
- The stored delta changes base tables, disappears on death/revival/restore, or is applied twice after level and inventory changes.
- Permanent-true mana preserves percentage or leaves current unchanged instead of adding the same 13-mana-per-point delta to current and maximum.
- Low or full mana is not capped at the real normal boundary; zero total INT is silently forced to one.
- A valid negative base INT with positive bonus INT is rejected or clamped even though its mana bounds remain normally ordered.
- The setter changes life fields without corresponding source evidence, or accepts invalid/unsafe values after partial mutation.
- Maximum mana changes are omitted from checksums, despite being retained in checkpoints.
- A percent-preserving permanent-false call is confused with the original permanent-true transfer.
- Extreme negative capacity is silently claimed to have native initialization evidence. This branch requires an explicit root-approved simulation profile.

Run `node games/dota/tests/native_intelligence_e2e.mjs`. Outputs stay in `.local/dota/validation/combat-framework/native-attributes/`. Static evidence and headless Match verification do not establish original runtime observation.
