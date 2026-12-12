# Extended roster acceptance

Use the supplied English 6.83d archive when available. Verify its identity and its script against the recorded digest. An invalid supplied archive must fail explicitly. Keep the Chinese map separate and measure its terrain, movement, units and script independently. Never mix different versions of the rules.

The previous 39 command indexes must remain stable. All added kits must be in the extracted hero list and the runtime. Exercise two five-player teams with the newly registered heroes using binary pick, learn, move and stop orders. Check the original model, portrait, command positions, skill references, duplicate rejection, checkpoint and replay. Fail on unavailable registration, missing resources or out-of-order replay. Per-hero suites test skill behavior and deaths, including delayed damage, kill credit, respawn, phasing, movement after time suspension, native chain and attack modifiers.

Run `python3 -B games/dota/tests/provided_maps_e2e.py`, `python3 -B games/dota/build/extract.py` and `node games/dota/tests/extended_roster_e2e.mjs`. Locally supplied originals and validation outputs stay under `.local/dota/`.

Two builds using the same inputs with distinct Python hash seeds must emit byte-identical combat data and keep all in-game command and shop ordering. Source member traversal must not invalidate the rules handshake or trigger a redundant content-addressed upload.

Keep the first 51 indexes and test ten additional heroes together. Check the alternate model and portrait for H00Q and the passive B learning hotkey, with no B command on the active panel. Infest must keep the owner's Consume command accessible without granting control of allied heroes. An individual trap's T button must use the selected trap ID and its owner's seat, independently of the hero's nearest-trap command. Test ID zero, the maximum unsigned unit ID, underflow and overflow, incorrect ownership, invalid command slots, and a shifted command. Verify Go and browser bytes for the new order. Queued item use must respect silence of items at execution and expire exactly at the specified frame. Do not move another user's camera in response to Glimpse.
