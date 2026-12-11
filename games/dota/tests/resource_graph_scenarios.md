# Original resource dependency graph

Tests precede implementation. This step records dependencies and hero roots; it does not claim that runtime roster-scoped preparation is enabled.

- Extraction loses MDX texture/attachment references, changes their normalized original names, suppresses missing originals, duplicates edges, or traverses only the selected animation. Inspect every emitted original MDX and compare complete direct TEXS/ATCH references against the manifest graph.
- A model's original SND event has several source-declared files but only one is retained. Include all available variants from the real modelSounds and sounds tables, retaining native missing definitions separately in combat metadata.
- A hero scope omits an original projectile, transformation, summoned unit, buff, icon, portrait or explicit sound. Collect roots from its actual hero definition, all four ability definitions and reader resource declarations, then retain transitive model/sound dependencies independently.
- One hero root silently includes every hero via unrelated source metadata. Keep root traversal bounded to its own registered definitions and reader resources; compare independent hero roots and shared references without classifying the whole manifest as common by subtraction.
- Graph nodes, edges or hero roots are nondeterministic. Sort/deduplicate strings; run real extraction twice and compare full resource graph and unchanged source/asset identities.
- Missing model textures are silently treated as successfully loaded. Retain missing edges and an exact unavailable-dependency set; do not manufacture substitute textures.
- Packing strips the graph or aliases a generated scene/combat member to an unrelated model. Preserve the graph as manifest metadata; generated metadata members remain separate asset entries.

Save reproducible results under `.local/dota/validation/resource-graph/`. Actual bytes downloaded and roster readiness require a later browser acceptance before selective loading can be advertised.
