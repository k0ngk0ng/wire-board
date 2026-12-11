# Original portrait underlay

The original FDF four-tile placement and native CPortraitButton frame precede implementation changes. The portrait viewport is `(415,967.55,180,171.2)` in the canonical top-origin frame; the decorative alpha aperture is a separate bitmap region.

- The old black underlay remains opaque across the right half of the original portrait aperture after native FDF placement.
- Clearing the old approximate rectangle exposes the wrong region or forces the correct source tiles back into a compressed placement.
- Resizing changes the independent portrait camera aspect or replaces its body/skeleton instead of preserving the original frame ratio.
- Source alpha samples are replaced by screenshot colors or synthetic expected images, hiding the actual HUD-canvas obstruction.

Run `python3 -B games/dota/tests/portrait_underlay_browser.py` after preparing the original main assets and native-ui-layout decoded RGBA tiles. The test launches the actual production client with the existing authoritative cooldown fixture; it reads the HUD canvas and the production layout inspection port. Artifacts stay under `.local/dota/validation/portrait-underlay/`.
