# Published combat data

The extractor and the standalone combat builder must emit identical compact UTF-8 JSON. All values, strings, array elements and object key order must survive. Reject invalid non-finite numbers instead of serializing a non-JSON token.

The executable check reads the extracted combat file, rebuilds from the authenticated map, and checks the bytes consumed by the real packer. Check the generated Go input separately after running the platform builder so an outdated embedded match identity cannot pass. Record both decoded bytes and gzip bytes compared with the previous indented encoding under `.local/dota/validation/combat-payload/`.
