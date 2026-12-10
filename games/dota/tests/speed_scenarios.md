# Shared positive speed modifiers

Define failures before implementation: same native buff double-stacks; independent IAS is lost; positive MS bypasses the original cap; slows add to MS instead of combining after positive bonuses; Warcry stops affecting allied creeps; a removed/expired bonus survives restoration or is omitted from the checksum.

`speed_e2e.mjs` applies original-format effect records to real map heroes/creeps and verifies exact integer stat boundaries, strongest same-group handling, MS/IAS composition, expiration and replay. Positive group addition is the declared independent-rules profile; unsupported native stacking edge cases remain calibration work.
