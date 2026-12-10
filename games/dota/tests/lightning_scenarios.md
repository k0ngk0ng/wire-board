# Original native lightning rendering

Define these failures before renderer implementation:

- CLPB/CLSB become an untextured line or use a replacement asset instead of the original LightningData texture.
- Primary and secondary widths are collapsed, native color/alpha/segment/noise/UV data is omitted, or endpoint heights ignore the original terrain.
- A zero-length segment creates nonfinite vertices, a moving endpoint leaves stale geometry, or hidden/out-of-view links accumulate without bounds.
- Repeated synchronization duplicates a link, expiration retains geometry, a round reset leaves old links, or restoration loses an active link.
- Model preparation does not cover the native texture/material before readiness, or using the spell downloads another asset during play.
- Source Hmbr `animProps=alternate` is ignored, or its portrait/body falls back to the ordinary dwarf.
- A renderer-only effect changes authoritative state/checksum or adds network messages.

`zeus_browser.py` casts the real source-built Zeus kit on the original map, inspects original texture and primary/secondary width, measures same-frame GPU differences and stores screenshots and restoration/expiration results. It tests the Three.js implementation, not exact native vertex-noise or in-game frame parity. Zeus source/match tests independently retain the native AOcl scheduling and proxy-source limitations.
