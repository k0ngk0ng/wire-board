# 乐境游戏开发 SDK 0.1.0 预览版

这个版本提供游戏版本检查器、内容清单、差量计算、双人取石规则示例和规则测试。使用 Node.js 24，在解压后的根目录运行。无需安装依赖，不要求平台源码、平台账号或 AI 密钥。可直接将下列命令交给自己的 AI 运行。

```sh
node --test sdk/example/test.mjs
node sdk/versions.mjs sdk/example/game.json
```

两人轮流取 1 或 2 颗石子，取完最后一颗者胜。测试验证越权操作、非法数量、结算、终局保护和原状态不被改写。复制 `sdk/example` 开始自己的项目，修改 `gameId` 和规则。测试只在自己信任的项目中执行。版本检查器只读取清单和文件，不执行游戏代码。

当前提供本地开发和检查工具，尚未包含联机测试宿主、在线提交、平台复验或自动上架。版本检查通过只代表列出的检查通过。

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

运行文件禁止路径穿越、符号链接、大小写同名、独立网页入口和原生安装程序。检查器会逐项核对文件长度、内容摘要和兼容声明。可将成功结果中的 `release` 单独保存，用作下一次本地比较的基线。
