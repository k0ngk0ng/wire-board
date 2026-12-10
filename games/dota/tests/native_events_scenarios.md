# Original death, spell-start and direct-sight scenarios

Failure scenarios precede implementation. The actual original-map match and accepted operations exercise common native-event boundaries; engine micro-ordering remains a separate native observation requirement.

- A targeted native reveal invents an area radius, does not follow its unit, grants true sight by itself, applies to the wrong team, starts before its from frame, survives its until frame or fails to preserve explored fog.
- Spell-start observers run for illegal orders, after resources or item charges, once per windup frame, only for hero spells or never for an otherwise legal SPELL_CAST subsequently cancelled by a source callback.
- An item rejected for cooldown, missing charges, damage lock or target admission still breaks native Wind Walk; an accepted item starts only at its effect callback.
- A native unit-death observer is skipped by Aegis/Reincarnation, runs only after ordinary rewards, runs twice for a neutral/ancient/ordinary unit, or receives a fabricated visual killer for KillUnit.
- Reentrant watched damage kills a target and outer damage settles it again, duplicating a death event, bounty, Track reward or experience. A per-life guard must reset on genuine resurrection, survive recovery and never suppress a subsequent life.

The accepted simulation profile dispatches one death notification before custom resurrection admission, then ordinary rewards when appropriate. Native trigger ordering between individual original callbacks and pre/post-life damage-event observation remains explicitly uncalibrated.
