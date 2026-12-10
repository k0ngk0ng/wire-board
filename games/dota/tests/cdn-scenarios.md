# DotA shared CDN delivery acceptance

The local acceptance uses the existing `dota-gzip-pack-v1` format, actual generated runtime and resource packs, loopback HTTP readback, and the shared inventory, reuse, trim and server-package validators. It performs no OSS/CDN downloads or uploads.

Failure scenarios declared before implementation:

- A valid `.pack.gz` is rejected as an undeclared gzip sidecar, its compressed byte identity changes, or HTTP gzip decoding is accepted.
- The root `dota-delivery.json` is uploaded or removed as a payload, omitted from the verified report, changed after verification, missing from a package, or embedded with another digest.
- The delivery root, receipt, runtime, pack or member is missing; an extra runtime/pack/file is present; paths traverse or alias; any input is a symlink.
- Runtime names, SHA-256, size, MIME, SRI or URL disagree; identity responses become gzip; bound URLs are moved by common reuse planning.
- Pack SHA-256, compressed size, expanded size or deterministic gzip stream is wrong, truncated, concatenated, has trailing bytes, or exceeds expansion limits.
- Members reference unknown packs, omit assets, add undeclared files, use invalid offsets, overlap different bodies, or disagree with the bytes at their ranges.
- The same unchanged publication plans another upload, changes URL, reads an OSS body, or overwrites an immutable object.
- A shared delivery mapping replaces a bound DotA URL or response encoding while retaining the same logical path.
- Reopening/reconnecting in the sealed resource worker treats root delivery metadata as an undeclared payload.
- A platform build copies historical cached runtime objects that are absent from its current manifest.

Run `python3 -B games/dota/tests/cdn_delivery_e2e.py`. Results are stored under `.local/dota/validation/cdn/`. The first successful preparation saves an exact local snapshot; subsequent checks use it while game development continues. Use `--refresh` explicitly to prepare a new snapshot from the current local assets. The server-package test uses an identified compiler-receipt fixture and does not claim production binary acceptance.

Run `python3 -B games/dota/tests/metadata_browser.py` for the actual sealed worker probe. The old classification must return 504 for all three metadata reads; the updated worker must obtain three successive server versions while undeclared game resources still return 504.
