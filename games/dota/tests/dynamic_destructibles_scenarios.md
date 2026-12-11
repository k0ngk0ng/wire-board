# Original temporary destructible failure matrix

This inventory precedes implementation. Source6.83d Earthshaker EP3 creates24 synchronous B000/YTpb destructibles at60-unit steps; OA1/O81 removes them after8seconds. B000 uses original2x2Default.tga,32world units per pixel,flags10(ground2/build8,excludingfly4),occH0. Visual scale0.5 does not change the footprint.

| Boundary | Failure to reject or preserve |
| --- | --- |
| Authenticated source | A painted rock, unit collision circle, guessed64-unit radius, scene-only lookup, or modern spell substitutes for original W3B/TGA rows; original source digest or RemoveDestructable becomes KillDestructable. |
| TGA placement | Fixed256 is treated as world units; rows, colors, orientation, pixel centers,16-world half offsets, inclusive/exclusive map edges, or adjacent fixed integers are wrong. Quarter-turn placement and half-up ties are an explicit simulation profile, not native observation. |
| Validation | Fractional/unsafe coordinates, nonpositive/fractional durations, malformed masks, widths/heights, unsupported cell size, negative variation or invalid identities mutate state/nextId/cache before rejection. |
| Identity/overlap | Two synchronous walls share an identity; removing one clears another, deletes static ground/build/fly bits, reuses an identity, or removes unrelated pathing. |
| Lifetime | The caster dying/removal, unit damage, a tree-destruction square or tree-regrowth timer kills/removes Fissure; expiry happens before or after the exact160-frame endpoint; removal emits death/bounty or registers the rock as a regrowing tree. |
| Isolation | The shared navigationFor(grid), source WPM, catalog, baseline vision, another room, restored peer or earlier checkpoint changes when one Match creates/removes/restores a temporary obstacle. |
| Cache | A warmed direct/A* route or clearance survives a topology epoch; static tree recomposition or the final regrowing tree discards active temporary masks; in-flight routes cross a newly created wall. |
| Movement | Actual ordinary move operations cross an active wall or cannot cross after removal; Fissure flags10 block source flying units. Complete native flying detours/static-air routing remain outside this change. |
| Transport | Ground transport lands inside the active bitmap; pathing:false or native pathingDisabled is incorrectly constrained; flying transport is displaced by ground2 despite nofly4 being absent. |
| Checkpoint/transport | State omits identities, original cell flags, source, facing, visual scale, variation, exact deadlines or topology epoch; restore aliases live state, loses pending removals, or ignores topology in the checksum. Malformed or duplicate records partly apply. |
| Replay/reset | Input-only peers, resumed checksums, epoch-triggered routes or exact removal frames diverge; reset keeps obstacles or alters another live room. |

Source and actual-Match tests must first fail on missing shared support. Tests use authenticated original map/resources and real DotaMatch instances; explicit fixture clock jumps only exercise the original300-second regrowth boundary. No kit is registered or candidate/main asset built by these tests. All outputs stay in `.local/dota/validation/dynamic-destructibles/`. Native placement/displacement, arbitrary-facing pathing and timer micro-order remain pending.
