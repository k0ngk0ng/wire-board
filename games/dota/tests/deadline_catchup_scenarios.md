# Bounded deadline catch-up

These scenarios precede the timer change. Only the DotA Go module timer and its new public-module E2E are in scope. Match rules, Started anchoring, generated rules, HTTP timeouts and UI remain unchanged.

- A late callback owes119/120/121/239/240/241frames. Each OnTimer call must advance every intervening rule frame, at most120frames, without changing the original Started anchor, epoch, accepted operation sequence or rules. A nonzero returned SystemDeadline must be strictly later than ctx.Now; equality at121frames is a failure just like an already-past deadline.
- A capped batch still owing frames must remain committable by the real platform deadline contract. Requeue scheduling at ctx.Now+50ms must retain the debt in the unchanged Started/frame relation. Following callbacks must finish the debt without skipping simulation or repeatedly returning an overdue envelope.
- Apply after a catch-up batch must preserve its future rescheduled deadline. Recomputing or inheriting an older overdue deadline must not make accepted learn/move input invisible forever. Verify real hero skill and movement effects through public Apply, OnTimer and SyncSnapshot.
- Persisted Match JSON must retain Started, frame, sequence, pending input, checksum and deadline. Replayed callbacks and accepted operations must agree with a public-module reference that advances one rule frame at a time. Retain the per-frame checksum trace and reproducible checkpoint envelopes.
- With no debt, callbacks before/equal current logical time must not invent frames, mutate the envelope or create a timer from a zero deadline. A repeated callback after catching up must remain inert until the next rule frame.
- Public Restore keeps its existing explicit offline rebase behavior. The timer fix must not perform that rebase implicitly; a JSON-restored checkpoint must still deliver pending input once and match a separately restored peer.
- An explicitly ended checkpoint is a separate phase fixture. Its timer result must retain a zero deadline, platform result and original winning seats even after a capped late callback; the nonzero scheduling guard must never rearm it.

Run the new Go public-module test before and after the fix, then the unchanged authenticated platform lifecycle test. Explicitly create all Go cache/temp/output directories under `.local/dota/`. Preserve red/green logs, named case receipts, JSON checkpoints, source/generated-data hashes and one-frame reference checksums under `.local/dota/validation/deadline-catchup/`.
