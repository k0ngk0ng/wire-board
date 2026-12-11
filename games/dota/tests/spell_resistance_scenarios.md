# Intrinsic spell resistance acceptance

Tests precede implementation. Read AIsr from the authenticated 6.83d UnitAbilities and AbilityData tables, including Warlock's six A03A golems. DataB1 is the reduction fraction; absent DataA1 must remain absent and must not become invented flat reduction. Emit integer basis points and retain the native ability identifier.

- An ordinary unit receives magic damage without its intrinsic resistance, or hero-only defenses leave summons unprotected. Real DotaMatch damage must consult the same resolver for every unit kind.
- A removed ability continues reducing damage, a restored/explicitly active ability is ignored, or native immunity is confused with resistance. Test removal, re-addition and original immunity short-circuit separately.
- Resistance changes physical/pure damage, affects enemy outgoing damage, or turns nonhero golems into heroes with innate25percent resistance. Cover all damage categories and innate hero resistance independently.
- Existing same-type item strongest resistance changes, or combining intrinsic and item resistance uses addition. Declare the simulation profile: strongest active intrinsic AIsr, strongest item resistance, then multiply the two integer basis-point factors with floor. Native simultaneous ability/item stacking and rounding remain unobserved.
- Invalid noninteger/out-of-range extracted factors silently enter business comparisons. Reject these factors; cover0,1,9999,10000and invalid adjacent integers.
- Damage rounding is off by one hundredth, dead owner changes intrinsic defenses, or checkpoint restore loses removed abilities. Test adjacent raw damage at99/100/101and cloned checkpoint damage/checksum sequences.

Artifacts belong to `.local/dota/validation/spell-resistance/`. Source proof and independently configured actual-match integration are reported separately; neither establishes native runtime equivalence.
