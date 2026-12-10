# Original proper-name pool

Before implementation, cover a fixed first-name fallback, lost duplicate entries/weights, client/server disagreement after selection, missing checkpoint/checksum identity, or a restore that rerolls the name. The original Hmbr pool contains one Merlini and seven Zeus entries; the runtime must preserve that pool rather than display Merlini in every match.

`hero_names_e2e.mjs` selects the real source-built hero over fixed match seeds and validates the source pool, deterministic weighting, checkpoint and identity checksum. Native Warcraft's random-stream selection has not been observed; the independent rules use their declared deterministic match RNG.
