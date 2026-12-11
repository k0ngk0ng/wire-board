# Native ability toggle presentation

Tests precede implementation. Use a pure optional hero-kit abilityPresentation query for original icon/name/description/active state, retaining the original button coordinates, hotkey, research icon and ordinary cast operation.

- Toggling changes only skillState and the HUD signature stays unchanged, leaving the old icon or title. Verify inactive→active→inactive without changing mana, level, points, cooldown or selection.
- A callback replaces native grid/hotkey/research or causes state mutation. Apply only the allowed presentation fields and compare real match checksums before/after HUD updates.
- The cancel/off icon is a fabricated drawing or unavailable path silently falls back to text. Compare actual command canvas pixels with the decoded original BLP and retain screenshots.
- Active/off buttons dispatch a different slot, duplicate handlers, display invented rank numbers or lose keyboard/accessibility labels. Preserve cast-slot binding, grid, native hotkey and aria-pressed state.
- A missing callback changes existing hero buttons, or research displays a deactivate icon. Verify existing defaults and keep research rendering independent.

The generic browser fixture explicitly supplies a synthetic presentation query on a real Sven HUD to verify the reusable UI contract. It does not claim that Witch Doctor's real toggle mechanics or original native timing are accepted; those require their own casts/browser records.
