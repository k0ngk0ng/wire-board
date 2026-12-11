# Queued compact operations

These scenarios precede implementation. The protocol carries an optional boolean `queue`; true occupies opcode bit 0x80, leaving the full argument and every existing payload size intact. An absent flag preserves the existing decoded shape. This transport contract does not establish native queue execution semantics.

- Mixed queued and immediate 12/16/20-byte operations retain actor, sequence, frame, full unsigned argument, unit IDs, target and signed coordinates through the real encoder and stream decoder. No extra network packet is introduced for local selection, groups or camera movement.
- Queuing accepts movement, attacks, stop, hold, patrol, attack move, pickup, casts, item use, owned unit orders and immediate ability orders. Hero selection, learning, purchase, sale, restart, clock and autocast configuration reject a true flag. Nonboolean flags reject before encoding or consuming a sequence.
- An empty stream remains empty. Unknown base opcodes, flagged forbidden types, incomplete headers, truncated payloads and incorrect lengths reject. Single-operation and mixed-stream decoding enforce the same rules.
- Every ordinary unflagged operation retains its prior wire representation and object shape. Explicit false is equivalent to an absent flag; true does not borrow bits from arg65535 or truncate a uint32 unit/target.
- Go JSON input, authority operation storage and Go stream packing preserve the flag. A malformed JSON flag fails parsing. Go output must match the exact compact wire consumed by the browser and prediction engine.

Reproduce with `node games/dota/tests/queued_operations_e2e.mjs` and the `TestQueuedOperation` cases in `go test ./games/dota/server -count=1`. Retained results belong under `.local/dota/validation/queued-operations/`. Real Match queue lifecycle, checkpoint, ownership, channel and gameplay acceptance are separate gates.
