# Original Locust direct targeting

Tests precede the shared correction. Original Leshrac e00E/e00T carry A04R and Aloc, while Shadow Fiend's original e00C receives Aloc during wave creation. Their presence and damage attribution must not be replaced by fabricated Avul or invisibility.

- An Aloc carrier is a valid explicit attack, an automatic weapon target, Sven unit spell target, targeted item or bot target. Use actual original e00E after a ten-seat Edict cast and verify failure before correction, then checkpoint replay and ordinary legal inputs.
- Treat Locust as generic invisibility, hiding a visible original model or disabling a Locust unit's own attacks. The same source hero model with Aloc remains visible under current team sight but cannot be picked; remove Aloc and restore ordinary targeting.
- Native ability flags are represented on the unit, native override arrays or original blueprint. Use the common ability lookup rather than only one dynamic field. Retain explicit removed-native-ability behavior.
- Show floating health bars or minimap dots for a Locust target, or let an invisible dummy's fallback hitbox cover a real hero. Verify real raycasting and canvas pixels in the original scene, plus PC and touch command regressions.
- Block original script area enumeration or change damage source/ownership to solve targeting. Restrict the correction to direct targeting and presentation; leave native Locust incoming-damage and full area-spell admission semantics explicitly pending original runtime proof.
- A single remaining Locust enemy causes the bot to loop on rejected attacks. It must resume its ordinary push objective using only visible legal targets. Record the real actor, faction, proxy ID and selected bot operation.
