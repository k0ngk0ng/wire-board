# Original JASS compiler proof

- Parse the complete original map, common declarations and Blizzard dependency source without changing string bytes or hiding unsupported syntax.
- Compile typed expressions, globals, arrays, code references, function calls, conditions, loops and returns to stable instructions and source maps. Emit deterministic output twice.
- Exercise signed integer division, integer-to-real promotion, binary32 quantization, negative comparisons, signed zero, short-circuit evaluation and exact array boundaries.
- Execute the original NCO restoration function with explicit unit-state natives. Preserve its source digest and original native arguments.
- Execute conditions, actions, timers and nested sleeping calls through the generated module. Save before a deadline, restore and obtain identical state and operations.
- Preserve the statically verified Game.dll counter distinction: constructor zero, event dispatch increments before conditions even if false, explicit TriggerEvaluate does not increment and still evaluates conditions, explicit TriggerExecute does not increment evaluation count, and a disabled event does not evaluate. Checkpoint before the timer and reproduce both counts and callbacks.
- Reject unknown native calls, wrong native return types, out-of-bounds arrays, invalid programs and foreign checkpoints. Report the original function and source position.
- Compile all original functions while keeping complete runtime readiness false until the full native adapter and ability-effect coverage is available. Never substitute generic damage for unresolved original behavior.

Failure scenarios are specified before implementation: malformed source, unterminated strings, UTF-8 continuation bytes mistaken for line endings, invalid types or calls, undefined names, mutable constants, integer zero division or overflow division, discarded integer precision, wrong real promotion, NaN and signed-zero comparisons, invalid array indexes, null identity collisions, lost callback code, missing event context after suspension, unstable equal-time callbacks, repeating timers after destruction, incompatible checkpoints, unhandled natives and duplicate source-owned/platform-owned schedulers.

Results and emitted modules are retained under `.local/dota/validation/jass/` and `.local/dota/jass/`.
