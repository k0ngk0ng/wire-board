# Original terrain ripple rendering

Tests precede renderer implementation. Actual Leshrac Split Earth supplies its authenticated NP4/Blizzard.j parameters to the original map mesh. Static native registration and parameter packing are evidence; the full native displacement equation and runtime are separate checks.

- Ignore the terrain-ripple descriptor, replace it with a new disc or texture, or claim success from a render call. Require a nonzero same-frame GPU difference from displacement of the original ground vertices.
- Modify pathing, vision height, original surface samples, tile IDs, UVs or terrain colors. Compare independent baseline signatures before, during and after the original300ms ripple.
- Displace vertices outside300world units, overwrite original elevations, accumulate frame-to-frame drift, leave a raised map after expiry or lose a ripple after checkpoint recovery. Test the150ms frame, restore that checkpoint, terminal300ms and reset with exact baseline geometry recovery.
- Process terrain descriptors as model attachments, require a nonexistent MDX model or load extra assets during casting. Keep original EarthQuakeTarget, delayed damage/BPSE, original terrain art and zero gameplay downloads.
- Pause the effect on the last simulation frame forever, let render interpolation run past the next50ms frame, leak effects across matches or change shared rule state while sampling the terrain. Keep bounded interpolation and explicit visual-state reset.
- Frame sampling, same-frame visibility toggling and debug queries must not advance game state or change other original models/particles. Save PC and touch screenshots plus pixel counts; fixture controls are distinct from original native execution.

The initial rendering profile remains explicitly pending native displacement, radius expansion and easing proof. Preserve original parameters, static evidence IDs and any missing behavior instead of calling the profile exact.
