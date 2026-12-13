# Published combat data

The extractor and the standalone combat builder must emit identical compact UTF-8 JSON. All values, strings, array elements and object key order must survive. Reject invalid non-finite numbers instead of serializing a non-JSON token.

The executable check reads the extracted combat file, rebuilds from the authenticated map, and checks the bytes consumed by the real packer. Check the generated Go input separately after running the platform builder so an outdated embedded match identity cannot pass. Record both decoded bytes and gzip bytes compared with the previous indented encoding under `.local/dota/validation/combat-payload/`.

## 规则数据与嵌入资源检查

- 61 版服务器规则为 zlib 压缩的 JSON，解压后须与客户端战斗数据逐字节一致。Base64 正文内部碰巧出现 JPEG、PNG、GIF、Ogg、FLAC、WAV、WASM 或 GZip 的文件头字符串，不能将整个规则串误识别为该种文件。
- 同一段文本中混有独立的资源串时应继续拒绝。检查引号、空白、赋值、换行和 Data URL 等开头，保留原有资源类型、长度和业务域名校验。运行 `python3 -B scripts/resource_store_e2e_test.py`、`python3 -B scripts/resource_store.py check` 及 `python3 -B games/dota/tests/combat_payload_e2e.py --server`。
