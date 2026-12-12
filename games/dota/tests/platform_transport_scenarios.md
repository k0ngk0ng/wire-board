# Platform operation transport

Exercise the platform adapter in both directions. An encoder-only check misses fields discarded between the browser and the authenticated room.

- Send a normal move and a Shift move from the browser adapter to the Go module. Verify ordering in the authoritative snapshot and the browser that consumes the streamed delta. The wire must keep the same binary sizes and omit unused fields from the JSON action.
- Send an immediate stop after a queued command. Check that a missing queue flag clears the queued actions and that the client never supplies the authoritative frame or actor.
- Compare authority and replay checksums while the order is still queued. The compact format carries a unit ID only for owned-unit operations. An injected default `unit: 0` in the server's saved order would diverge from the decoded browser queue.
- Resume from a cursor on the oldest retained boundary, a current cursor, an expired cursor, an invalid cursor, another match, and a future revision. Check that an unreplayable cursor requests recovery without a partial history. A new connection receives metadata and uses the authenticated checkpoint. Measure both the JSON projection and the binary body.
- Hold the initial checkpoint and a recovery checkpoint while newer operation batches arrive. Ignore duplicate batches, reject missing revisions, and never let an obsolete recovery indication loop after a new checkpoint covers it. Confirm that a post-checkpoint action is applied once, in server order. A buffer overflow must recover instead of silently discarding new actions.
- Reject malformed or truncated batches before applying a prefix. Preserve the most recent seat control settings when the operation revision repeats. A rejected input must not leave the session using a stale client sequence.
- A failed recovery request must let a later server update retry synchronization. No input is accepted until successful restoration. Unknown epochs and stale checksums must not overwrite a newer snapshot.

Run `DOTA_PLATFORM_TRANSPORT=1 go test ./games/dota/server -run '^TestPlatformOperation(Projection|RoundTrip)$' -count=1` with Node and the project's web dependencies available. Test reports belong in `.local/dota/validation/platform-transport/`. These tests measure the room data and action JSON, excluding HTTP and WebSocket framing.
