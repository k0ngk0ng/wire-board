# Registered roster natural matches

Run the existing archived-input match runner against an explicit batch of newly registered heroes. Configuration is test input only and never changes combat data, initial statistics, game clock, AI rules or victory conditions.

- Each requested hero must be registered in both rules and the complete combat data. Reject an empty list, duplicate heroes and a ten-seat team that omits a new hero before starting a match.
- Each new hero must complete its own ordinary solo game and a shared five versus five game. Natural building destruction must produce the winner; a frame-budget exit is a failure. Preserve picks, all encoded operations, checkpoints, source/data digests, peer checksums, terminal state and restart result.
- Keep at least 600 actual JSON-restored peer frames consistent, including ordinary actions from each seat. Every ordinary packet must remain at most twenty bytes. Replay the recorded binary input stream from a fresh match and compare the terminal checksum.
- Preserve the prior seven-hero default and its case name for existing receipts. Explicit batch arguments use a separate output directory inside `.local/dota/` so their results cannot replace old evidence.

The thirty-seven-hero batch selects `queenOfPain,sandKing,tidehunter,venomancer,silencer,earthshaker` and a ten-seat lineup containing all six. Its command and results live under `.local/dota/validation/roster-thirty-seven/full-matches/`.
