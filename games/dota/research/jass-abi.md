# JASS compilation and execution ABI

The compiler consumes the authenticated 6.83d map script and its original Warcraft III 1.26 common and Blizzard declarations. It emits typed instructions, source locations and native requirements. Compilation does not mark the program, its native abilities or its physics implemented.

The source is a byte string. Only CRLF and CR line endings become LF. UTF-8 continuation bytes such as `0x85` remain part of their string literals. Source function segments retain their original byte identity after this line-ending normalization.

## Values

| JASS value | Canonical VM representation |
| --- | --- |
| integer | Signed 32-bit integer |
| real | Unsigned integer containing an IEEE-754 binary32 word |
| boolean | Integer 0 or 1 |
| string | Interned byte string; index 0 is null |
| handle and subtypes | Managed nonzero identity; 0 is null |
| code | Function identity; 0 is null |
| array | Typed sparse storage with indexes 0 through 8191 |

Integer addition, subtraction, negation and multiplication use 32-bit results. Integer division truncates toward zero. Division by zero fails with a source trace. The `INT_MIN / -1` overflow case must fail until original-runtime behavior has been established. Assignment or a real parameter promotes the result of an integer expression after that expression has been evaluated: `115 / 16` is 7; `I2R(115) / 16` is a real division.

Every real literal, arithmetic result and integer-to-real conversion is quantized to binary32. Comparisons use ordered integer representations of these words. Signed zeros compare equal. NaN equality is false, inequality is true and ordered comparisons are false. No float tolerance is introduced. Basic arithmetic may use host floating arithmetic before the explicit binary32 quantization; business comparisons operate on integer words.

Native arguments and return values carry their declared types. A real crossing the native ABI is explicitly wrapped as a binary32 word, so a plain integer cannot accidentally be treated as an encoded real. The world adapter explicitly converts between VM words and the match's position, health and clock units. Any precision lost at that boundary belongs in its coverage report and native replay tests. The VM does not silently reinterpret the source real domain as hundredths of health or milliseconds.

String operations preserve source bytes. UI adapters decode those bytes for display. Null remains distinct from an empty string. Enumerations preserve their subtype and integer value, and cannot collide with null handles or player slot 0.

## Execution

User function calls share a resumable thread. Locals, operand stacks, return addresses, code references and event context survive suspension and checkpoint restoration. Short-circuit boolean operators do not evaluate the skipped operand. Array bounds and type failures include the original source location.

Trigger conditions, actions and timer callbacks retain code identities rather than JavaScript closures. Trigger evaluation and action execution remain separate operations. Timer deadlines are integer microseconds; ordering at equal deadlines uses a stable sequence. Advancing a match frame processes intervening deadlines in order. The native timer adapter owns conversion of source seconds, minimum timer periods and pause behavior, and must validate that policy against the original runtime.

Checkpoints include the program digest, logical clock, thread frames, globals, arrays, handles and scheduled callbacks. Restoring a checkpoint from another program fails. Native world state remains part of the enclosing match checkpoint.

## Native coverage and bootstrap

The current source inventory records 4,676 map functions, including 80 constant functions, and 64,788 executable statements. Including library callbacks and global initialization requires 558 distinct native interfaces. The complete source-backed list is generated in `.local/dota/validation/jass/inventory.json`; a compiler success is not native coverage.

An unregistered native fails with its name, function and source location. It is never silently replaced with a no-op or a generic damage effect. Presentation adapters must emit an explicit operation with an owner and recipient, rather than changing canonical gameplay state according to `GetLocalPlayer`.

Full `main` cannot run alongside the existing independent wave and item schedulers. A bootstrap profile must assign each subsystem one owner. A source-owned profile disables the corresponding independent scheduler; a development profile may execute a reviewed hero initialization slice and publishes the omitted trigger list. Initialization reuses explicitly bound scene entities rather than creating duplicate buildings.

The first compiler proof covers original function execution, typed arithmetic, null and arrays, native failure, code callbacks, timers, suspension and deterministic restoration. Native ability effects, world queries, damage event ordering, visibility, physics and complete main execution remain separate acceptance requirements.

The build-layer VM offers `createVm(native, { initialize: false })` for capability inspection before any global initializer runs. `nativeCoverage()` distinguishes registered endpoints from missing endpoints; it never marks full gameplay ready. `requireNativeCoverage()` rejects an incomplete bootstrap. Explicit `initializeGlobals()` can run only once. Host native functions are called with the VM as `this`, and return explicitly typed values.

The proof scheduler accepts null timer callbacks for stopwatches and uses a one-microsecond minimum timer quantum. That quantum, timer pause behavior and event context policies still require calibration against Warcraft III. The proof is not connected to the room runtime or published as a complete native adapter.

## Isolated original Sven world bridge

`games/dota/build/jass-world.mjs` runs the original compiled `T03 → SU3 → SQ3 → SP3` path, including the real `DD1`, `DB1`, `P6I`, pooled-group, target-reference and trigger-cleanup helpers. It does not replace those functions with JavaScript implementations. The full original program and its source identities remain unchanged.

The host supplies an already-accepted spell-effect event. Its reviewed bootstrap binds players, `K1` heroes, `LY`, the 120 `OJ` groups with `BJ/CJ`, and stopwatch `M` at the source timeout of 99,999 seconds. It runs global initializers but does not call `main`. Spell admission, mana/cooldowns, damage-event triggers, death/kill credit, complete armor/buff interactions and visibility are outside this profile.

Native unit coordinates retain their original binary32 words. Range queries explicitly round coordinates to the nearest 1/256 world unit using JavaScript `Math.round` and compare integer squared distances within ±32,768 world units. Life uses integer hundredths; the native damage amount is rounded to hundredths, then an explicitly supplied resistance in basis points is applied with truncation. These are the bridge's declared boundaries, not a claim that Warcraft III's spatial sampling or complete damage engine has been measured. The proof uses unmitigated targets plus a separately declared 2,500-basis-point fixture. Only the actual `P6I` normal/fire/unknown-weapon tuple with its original attack/ranged flags is supported; other damage contracts fail.

The native ability scope is the actual `A0X6`/`AHtb` level 12 selected by original `DB1(2)`: zero native damage, two-second unit/hero duration and `BPSE`. Unresolved low-level object fields are retained as unknown, and other native ranks/orders are rejected. Effect and buff operations carry an owner and explicit player recipients. They are presentation records for an enclosing renderer, not proof of native visual playback.

The original 35 ms callback advances 35 units per step. At a stationary target 600 units away, the source distance condition resolves at 595,000 microseconds; its two-second stun expires at 2,595,000 microseconds. Tests cover timer boundaries, the exact 280-unit radius and adjacent 1/256 positions, CA1 filtering and primary-target deduplication, source NNI/4422 blockers, all four damage expressions, homing after a midflight checkpoint, native ABI failures and complete checkpoint replay. Math natives quantize host transcendental results back to binary32; their exact agreement with Warcraft III's math library remains uncalibrated.

**Execution environment:** this new world bridge is validated in Node.js only. The earlier compiler/VM proof ran in Node and Goja; that earlier result does not establish Goja validation for this adapter. The world profile registers 111 of the full program's 558 required endpoints; 447 remain missing and `runtimeReady` remains false. Endpoint registration also does not establish complete semantics for every registered interface. No room, production rules or 112-hero completion status is changed by this proof.

Run `python3 -B games/dota/tests/jass_world_e2e.py`. The authenticated source/object evidence, generated full program, profile, 105,000-microsecond checkpoint, matching final snapshots, native coverage and execution report are retained under `.local/dota/validation/jass-world/`.

## Reproduction

With the authenticated original archives in `.local/dota/`, run:

```sh
python3 -B games/dota/tests/hero_catalog_e2e.py
python3 -B games/dota/tests/jass_compile_e2e.py
```

The second command compiles the original 4,676 map functions and 923 Blizzard functions, executes a fixture containing the original NCO function in Node and Goja, and saves numerical, callback, checkpoint and native-failure evidence. Its Go caches and temporary files stay under `.local/dota/cache/`.

Generate the program without running the fixture with:

```sh
python3 -B games/dota/build/jass_compile.py --full-map --output-dir .local/dota/jass
```

Generated `typed.json`, `program.json` and `program.mjs` remain local artifacts. Validation results and the complete missing-native list are under `.local/dota/validation/jass/`. Neither successful compilation nor successful isolated execution enables unimplemented heroes.
