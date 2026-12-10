# Bounty Hunter acceptance scenarios

The authenticated classic 6.83d hero is `Naka`, Gondar, key `bountyHunter`, slots `A004/A1IQ/A07A/A0B4`. Tests precede implementation. Source, hook, actual match, replay and lint artifacts stay in `.local/dota/validation/bounty-hunter/`. Object data and JASS establish source behavior; Warcraft III native execution, graphics and audio remain explicitly unobserved.

- Identity, original tavern/button, proper name, spell targets, icons, SentinelMissile, JinadaFX weapon attachment, HumanBloodKnight chest attachment, TrackBuff overhead attachment or WindWalk audio is lost.
- Shuriken changes original damage100/200/250/325, mana90/115/135/155, range650, speed1000,10second cooldown or10ms native stun. Allies, buildings, mechanical or magic immune direct targets become legal.
- NNI blocks the direct native hit but starts IQ3 bounce scheduling anyway; proxy A04R marker fails to prevent recursive bounce registration.
- IP3 uses impact time instead of its captured distance/1000 timer, requires visibility, adds a team/alive/immunity filter absent from IR3, exceeds900radius, hits a unit twice or loses its shared visited set on reconnect. The random-selection order and native proxy admission remain pending profiles.
- An e00E bounce source is replaced by the hero, native target-owner affiliation is lost, damage loses Bounty Hunter reward credit or the proxy's original blueprint/native ability IDs disappear.
- Jinada becomes native evasion, starts ready immediately, checks cooldown with greater-or-equal instead of IH3's strict greater-than, ignores500ms polling phase, or uses an invented cooldown rather than12/10/8/6seconds.
- The four Aspb containers and nested AOcr multipliers1.5/1.75/2/2.25 are discarded; real first learning and illusion exclusions are bypassed.
- Enemy nonstructure attack-start watches expire at the wrong2500ms boundary; IF3 consumes on damage40exactly, ignores qualifying spell damage during the watch, consumes on another source/target or fails umtw/ebal exceptions.
- Jinada maim fails to slow both movement and attack by25% for3seconds, fails physical/magic immune targets, repeats indefinitely, survives death or mutates source ranks after learning.
- Wind Walk loses fade1000/750/500/250ms, duration20/25/30/35seconds, mana50 or15second cooldown; starts invisibility before fade, changes collision permanently, or keeps an owned invisibility marker after expiry/death/break.
- IK3's fade-minus10ms attack guard,2second attack-target damage watch and IX3's500ms reentry guard disappear. Backstab uses cast-time rank rather than damage-time30*current rank, double-triggers itself, damages structures/allies or ignores physical armor.
- A base attack leaves the tracked target alive, nested Wind Walk damage kills it, and the outer damage settles the same death again: death count, ordinary kill bounty and Track bounty must each change once.
- Casting a hero spell breaks Wind Walk after costs/effect rather than cast start, an accepted item fails to break it, or an interrupted/canceled attack is falsely reported as native-observed break timing. Item start and native attack/fade ordering remain explicit pending checks until the common hook exists.
- Track changes original30seconds, range1200, mana50 or4second cooldown; invents armor reduction, Scepter replacement or modern attack damage/critical rules.
- Track's B00L direct target sight/detection does not follow movement or reveal an invisible target to the casting team, or accidentally reveals unrelated nearby invisible units. Native Faerie Fire area/vision sharing remains pending.
- A115's target-owned e01V proxy fails to grant20% movement speed to the target owner's enemies within900, stacks multiple B062 auras, grants attack speed or remains after marker cleanup. Native aura cadence/linger remains a declared profile.
- IA3's100ms evaluation, first11evaluations grace, per-cast proxy lifecycle or null-killer KillUnit event disappears. Purging B00L incorrectly clears I93's saved bounty timestamp.
- I83's owner200/275/350gold or other allied player main-hero50/100/150gold changes; strict950distance becomes inclusive, dead owner/allies are excluded, killer affiliation is incorrectly required, or the owner receives both payouts.
- Reapplication fails to overwrite shared saved owner/rank/timestamp, pays duplicate bounties, pays after exact30second expiry or loses native hero/illusion death classification. Reincarnation must still deliver the original death event to global bounty logic.
- Timed bounces, watched damage, fade/break, maim, proxy cleanup, payout metadata, random state, effects or aura membership escape checkpoints/checksums. Visual queries mutate state.
- AI sees invisible targets without legal tracking sight, bypasses human command/range/cost rules, cannot cast Shuriken/Track/Wind Walk or invents an active Jinada order.
- Source or headless match success is reported as native runtime, GPU/audio parity or complete112hero readiness.
