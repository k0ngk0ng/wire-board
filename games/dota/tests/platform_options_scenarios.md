# DotA waiting-room options

Use the registered game module, real Goja rules, HTTP room lifecycle and platform UI. Keep the platform's one-click creation flow. All test output and temporary data belong under `.local/dota/validation/platform-options/`.

- Creating a room without settings or with legacy `{}` enables AP and leaves EM off. Do not materialize the capacity-sized default team list during configuration. A ten-seat room must be able to start with two or three occupied seats and retain selection and EM. Keep valid explicit custom teams unchanged. Reject invalid counts, incomplete and overfull teams, unsupported modes, wrong option types and explicit nulls.
- Verify AP, AR, normal and SD with EM separately on and off. Start must deliver the flat settings to the engine and the resulting checkpoint must retain `options` alongside `playerTeams`. AP must preserve manual pick. Changing only the team list or one option must not reset the other settings. Reclaim, timer, reconnect and restore retain the same options. A legacy checkpoint without mode data restores as AP without EM. A malformed options object must not switch modes.
- Use two authenticated users. The host may adjust options in the waiting room while another seat is ready. A guest cannot change them. The host cannot change mode through either settings endpoint while loading, picking or playing. A forged in-game option command cannot change the match and a fresh sync returns the original options. Neither a normal stream update nor a compact operation should duplicate the options.
- Verify the game module registers one native select and an independent checkbox with visible Chinese names. Test disabled and busy views, legacy settings, non-default teams, repeated edits and the updated quick rules. No in-game switch or chat shortcut is added.
- In a real platform browser, inspect creation and waiting-room controls, native edits, disabled state, loading, AP or AR entry and the absence of in-game controls. Check narrow screen layout, pointer input, operation rejection and post-reload startup options. Save screenshot hashes, sanitized verification data and repeatable instructions. Browser runs remain separate from headless component and Go results.

## Reproduction

Use the current client and embedded rules generated from the same asset manifest. Run from the repository root. The browser check takes the loopback URL of a fresh authenticated DotA platform fixture. It accepts the standard fixture account or credentials in `DOTA_TEST_ADMIN` and `DOTA_TEST_PASSWORD`.

```sh
out="$PWD/.local/dota/validation/platform-options"
mkdir -p "$out"/{go-build,go-mod,go-path,go-tmp,home,config,tmp,cache}
export GOCACHE="$out/go-build" GOMODCACHE="$out/go-mod" GOPATH="$out/go-path" GOTMPDIR="$out/go-tmp"
export GOTOOLCHAIN=local GOTELEMETRY=off TMPDIR="$out/tmp" XDG_CACHE_HOME="$out/cache" XDG_CONFIG_HOME="$out/config"
node games/dota/tests/platform_options_component_e2e.mjs
go test -mod=readonly -count=1 -run '^TestRoomOptions' ./games/dota/server
go test -mod=readonly -count=1 -run '^TestPlatformOptionsCreationAndLock$' ./games/dota/tests
python3 -B games/dota/tests/platform_options_browser.py --url "$DOTA_OPTIONS_PLATFORM_URL"
```

`engine.json` records all eight mode combinations, occupied seats, compact picking bytes and frame checksums. `platform.json` records the authenticated state transitions. `component.json` covers registration, editable and disabled controls plus the rules. `browser/results.json` keeps each screenshot digest, viewport checks, active heroes and reconnected options.
