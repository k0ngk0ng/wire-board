# DotA waiting-room options

Use the registered game module, real Goja rules, HTTP room lifecycle and platform UI. Keep the platform's one-click creation flow. All test output and temporary data belong under `.local/dota/validation/platform-options/`.

- Creating a room without settings or with legacy `{}` enables AP, leaves EM off and selects one minute. The default object stays `{selection:"ap",easy:false}`. Omitted and explicit `preparationSeconds:60` must display the same option. Each edit omits the field for one minute and sends a number for the other choices. Check the six values in order, including the meaningful zero for original map timing. Reject unsupported values, non-integers and explicit nulls at the rules boundary.
- Do not materialize the capacity-sized default team list during configuration. A ten-seat room must be able to start with two or three occupied seats and retain selection, EM and preparation time. Keep valid explicit custom teams unchanged. Reject invalid counts, incomplete and overfull teams, unsupported modes and wrong option types.
- Verify AP, AR, normal and SD with EM separately on and off. Start must deliver the flat settings to the engine and the resulting checkpoint must retain `options` alongside `playerTeams`. AP must preserve manual pick. Changing only the team list or one option must not reset the other settings. Reclaim, timer, reconnect and restore retain the same options. A legacy checkpoint without mode data restores as AP without EM. A malformed options object must not switch modes.
- Use two authenticated users. The host may adjust options in the waiting room while another seat is ready. A guest cannot change them. The host cannot change mode through either settings endpoint while loading, picking or playing. A forged in-game option command cannot change the match and a fresh sync returns the original options. Neither a normal stream update nor a compact operation should duplicate the options.
- Verify the registered component has two native selects labeled 选人模式 and 准备时间, plus the existing 简单模式 (EM) checkbox. Test disabled and busy views, legacy settings, repeated edits and the quick rules. Changing the duration preserves the selection, EM, playerTeams and factions. Changing the mode, EM or either party's faction preserves the duration. Switching back from 原版 to 1 分钟 clears the serialized key.
- In a real platform browser, inspect all six choices, waiting-room reload, styles at narrow phone and tablet widths in both orientations, touch input, ready-state faction changes, start-time locking and the absence of these controls in gameplay. Check the public client `waveAt` against the authoritative opening checkpoint and the visible countdown. Fixed durations start at map entry, including normal mode. For 原版 use the map's per-mode timer with the separate pre-mode interval in normal mode. A reconnect must retain the epoch, the first-wave frame and the settings. Save screenshot hashes, sanitized verification data and repeatable instructions. Browser runs remain separate from headless component and Go results.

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
