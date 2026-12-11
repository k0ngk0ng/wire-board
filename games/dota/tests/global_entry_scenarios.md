# AF2/AG2 global entry lifecycle failures

- Any unit other than the exact original e00E/e022 rawcodes receives hidden, pathing, invulnerability or lifetime behavior merely because it is a dummy, proxy or has Aloc.
- A unit born inside the registered playable rect misses the synchronous Hide, pathing false, invulnerable true, BTLF 20-second action order.
- Units born outside the rect, or already inside before trigger registration, incorrectly receive the entry action; an actual later outside-to-inside crossing is missed or fires on every frame.
- The static playable rect is guessed from terrain bounds instead of authenticated InitBlizzard initialization and the original camera-margin cancellation.
- Exact rect boundaries and adjacent fixed256 coordinates use floating comparison or an undocumented native-boundary claim.
- An earlier 20-second global timed-life call overrides a later original short or long call through an invented minimum/maximum rule; a later region reentry fails to run the last call again.
- Hidden units remain visible to their owner, become revealed by true sight or direct sight, supply fog vision, or are confused with ordinary invisibility.
- Hidden or registration/entry state is omitted from checkpoints or checksums; restore repeats an entry action or changes an expiration deadline.
- Timed life credits the proxy owner as killer and gives Shadow Fiend souls or ordinary kill rewards without source evidence.
- Leshrac and Ogre metadata continue claiming permanent or fog-visible e00E proxies; their real match tests accept those incorrect claims.
- Model-free Drow/Razor trigger carriers are described as unified registered entities even though they only exist inside skill state.

Source verification and an actual DotaMatch red scenario must precede implementation. Outputs stay in `.local/dota/validation/combat-framework/global-entry/`. Existing hero mock fixtures and web files are outside this task.

The frame profile will declare center-based inclusive fixed256 rect membership, synchronous common-spawn admission after registration, and frame-dispatched movement crossings. Native region-cell/collision boundaries and same-frame event/timed-life ordering remain unobserved. Exact source action order and later explicit calls are preserved, with no minimum/maximum lifetime combination.
