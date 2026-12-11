# Viper classic 6.83d validation

Source baseline: map SHA256 `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495`; JASS SHA256 `0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347`. Native runtime observations remain false.

Failure scenarios written before implementation:

1. EC77 hero identity, original button order A09V/A1A3/A0MM/A080, hover movement, tinted original Netherdragon, ordinary OrbVenom missile and Poison Attack CorrosiveBreath missile become confused with obsolete abilities or modern Dota 2.
2. Poison Attack incorrectly becomes a separate magic nuke, omits the physical attack roll, spends mana on a missed or cancelled windup, applies on a miss, duplicates an ordinary projectile, fails to capture rank or disjoint generation, accepts structures/mechanical/allies, or fails with insufficient mana. Manual orb must retain a real attack flight; automatic orb must use the attack pipeline and checkpointed switch.
3. Poison tick cadence, two-second expiration, refreshed shared buff, 10/16/22/28 DPS and independent 10/20/30/40 percent attack/movement slow vary by frame ordering. Buff removal/death must stop poison and original visual attachments. Immunity must reject poison while ordinary physical attacks remain possible.
4. H45 samples target life after physical impact instead of at attack start or Poison SPELL_CAST. Its strict 80/60/40/20 percentage boundaries, adjacent integer hundredths, 2.5-per-rank value, half nonhero value and R2I truncation become rounded incorrectly. G21 bit abilities must survive only the original 350ms and H55 guard4277 must suppress repeated ATTACKED, while the explicit Poison SPELL_CAST bypasses the guard. Cancellation and multiple reset timers must retain their source behavior.
5. Corrosive Skin is incorrectly limited to physical attacks or positive damage, accepts allied/structure/immune sources or distance1400 equality, ignores Doom on Viper, loops two Vipers' retaliation, fails to resolve original A04R proxies, or registers from an illusion. H75 target-key684 refresh retains the initial caster/rank; it must not reset the one-second timer or replace the active source on refresh. H65 strictly expires after the stored deadline and at equal expiry still deals damage; death/immunity removes all containers and B0EA. Native AIdd resistance must multiply after hero/item resistance and leave physical/pure damage unchanged.
6. Viper Strike uses obsolete data, swaps rank values, treats AEsh Cast1 as an additional one-second cast windup, applies magic damage through immunity, loses the original slow, repeats spell block at impact, or fails to disjoint. A080 normal125/175/250mana,80/50/30seconds,500range; real A1V1→A1V0→A1UZ Scepter replacement125mana,12seconds,900range at every rank. Mid-flight rank/item changes must preserve captured rank. The authenticated Game.dll binds Cast to first/periodic DOT delay, DataD to the recovery exponent, and Dur/HeroDur to the buff clock. A separate fixed one-second event samples abs(elapsed-duration)^DataD/duration^DataD and multiplies both slow values; test each event, its preceding frame, the held value between events, and5100ms removal. Native fractional rounding, same-frame DOT/recovery order, missing field defaults and damage through immunity remain explicit profiles until original runtime observations establish them.
7. Original B06D/B001/B0EA, A23T chest effect, MDX sequences, original BLP icons and model SND events are omitted or replaced with invented art/audio. Querying visuals, stats or autocast state must never mutate checkpoint state.
8. Normal operations exceed20bytes, actor is confused with team, automatic spell spending diverges from manual policy, checkpoint midflight or during a timer loses captured state, hidden enemy AI targets leak position, or a stale source/headless pass is called a release acceptance.

Repeatable commands, run at repository root:

```sh
mkdir -p .local/dota/validation/viper
PYTHONDONTWRITEBYTECODE=1 python3 games/dota/tests/viper_source_e2e.py
node games/dota/tests/viper_hooks.mjs
node games/dota/tests/viper_match_e2e.mjs .local/dota/validation/viper/candidate/combat.json
```

`source.json`, `data.json`, `source-members.json`, `hooks.json` and `match.json` are repeatable local evidence. Actual-match validation requires root-owned registration and a complete candidate; browser/original native acceptance and final112 readiness are separate root-owned tasks.
