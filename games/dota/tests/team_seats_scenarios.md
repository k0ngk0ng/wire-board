# Classic team/seat acceptance

Tests precede implementation. Platform seat IDs authorize input; two original factions own units, vision and victory. Preserve the existing one-versus-one and local solo behavior while adding up to five seats per faction.

- A platform actor3or9is treated as a third/ninth faction, cannot pick, spawns at an undefined fountain, sees the wrong fog, or sends a packet larger than20bytes. All ordinary real commands must retain the actor and use its assigned original faction.
- Invalid layouts have fewer than2or more than10seats, a missing faction, more than5in one faction, noninteger faction values or malformed arrays. Reject before mutating state. Support the two original integer faction IDs only.
- A hero is chosen twice, an unoccupied seat prevents the picking phase from ending, or a bot occupies a human seat. Require every configured seat's legal unique hero before waves start; preserve user/human selection and bot authority.
- Teammates control each other's hero/summons, enemy ownership is accepted, or one seat consumes another seat's operation sequence. Test own/ally/enemy summon admission with actors greater than1and independent serials.
- Teammate shared sight leaks enemies outside the faction's sight, allied spells are rejected, or enemy spells treat same-faction actor IDs as opponents. Test actual shared vision and ordinary support casts between different seats in one faction, plus enemy rejection.
- Computer retreat, lane, enemies or spell orders use seat IDs as faction indices. Run every configured actor through the ordinary computer interface, including absent visible enemies, friendly healing and fountain retreat.
- Checkpoints omit layout/actor identity, restore only units1and2, preserve a previous match layout, or checksums ignore team/seat changes. Verify10heroes and sequence arrays before/after replay and backward-compatible two-seat snapshots.
- Team victory is reported as one winning seat, restart loses the layout, or normal two-seat/solo starts change. Verify both factions map to the correct winning seat set and a new round retains its participants.
- Client camera/selection follows the first ally instead of its own actor, team fog indexes out of range, allied text leaks or same-faction allies become controllable. Actual desktop and touch browser acceptance must follow engine proof before platform modes are enabled.
- Platform room creation, loading, bots/autoplay, reconnection, stream authority or scoring accepts only the prior two seats. Add real authenticated room tests and mixed human/computer full matches; never claim five-versus-five delivery from a headless engine test alone.

Artifacts belong to `.local/dota/validation/team-seats/`. Ordinary sync remains operation-only with20raw bytes maximum; layout is initial/recovery metadata, not repeated in operations.
