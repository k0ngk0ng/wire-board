# 乐境游戏 SDK 版本检查

这是桌面 SDK 的版本与内容差量检查部分。玩家可以把本目录复制到独立项目，用自己的编辑器或 AI 调用。需要支持 TypeScript 类型剥离的 Node.js 版本，验收使用 Node.js 24。当前工具不提交、签名或上架游戏，完整方案见[通用容器和开发 SDK](../docs/game-sdk-plan.md)。

## 游戏声明

在工程根目录创建 `game.json`。列出要交付的运行文件。路径以工程为根，使用正斜杠。示例中的两个文件需由项目提供。

```json
{
  "gameId": "stonepick",
  "version": "1.0.0",
  "api": 1,
  "protocol": 1,
  "saveSchema": 0,
  "readableSaves": [],
  "files": [
    {"path": "/board.js", "mime": "text/javascript", "encoding": "gzip"},
    {"path": "/rules.js", "mime": "text/javascript", "encoding": "gzip"}
  ]
}
```

- `version` 是游戏自己的三段数字版本。升级时递增。平台构建、桌面程序和 SDK 的版本独立维护。
- `api`、`protocol` 分别表示所需宿主接口和对局协议。当前检查器支持的代次均为 1。
- `saveSchema` 取 0 表示无长期存档。支持存档时用正整数声明当前格式，并在 `readableSaves` 中列出能读取或迁移的代次。兼容声明还需要实际载入旧存档的测试。
- `encoding` 是 HTTP 传输编码，取空串或 `gzip`。文件大小和 SHA-256 根据解码后给游戏使用的文件计算。游戏自行解包的文件按包正文计算。

## 检查和比较

```sh
node sdk/versions.mjs game.json
node sdk/versions.mjs game.json last-release.json
```

第二条命令使用上次通过验证的 `release` 对象作为 `last-release.json`，不包含外层报告。平台复验须自行取得可信历史版本。成功时退出码为 0，标准输出为 JSON。失败时退出码为 1，`code` 和 `field` 可供 AI 定位。对照同一版本时，原内容返回 `reuse`，替换内容返回 `VERSION_CONFLICT`。降级、接口不兼容、缺少旧存档读取声明、重复或越界路径均拒绝。

`revision` 绑定游戏 ID，以及按路径排序的逻辑文件名、SHA-256、字节数、MIME 和编码。客户端与 SDK 共用 [game-version.ts](game-version.ts)。相同内容改名可以复用正文。输出的 `missing` 列出相对上一版本缺少的对象，`bytes` 是它们去重后的正文大小，实际网络传输量还取决于 HTTP 压缩和本机现存文件。

独立工程验收入口为 `node desktop/tests/submission.mjs`，在临时目录内复制 SDK、创建样例工程并实际调用命令行。结果位于 `.local/_common/desktop-client/reports/sdk-submit.json`。
