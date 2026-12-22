# UNO

乐境中的经典 UNO 独立规则实现，按 Mattel W2085-0629 的 108 张、2～10 人规则运行。规则对照和边界见 [游戏规范](../../rules/twinbow.md) 与 [来源说明](../../docs/research/uno/rules.md)。

游戏名称为 UNO。内部目录、房间 ID 与 CDN 命名空间沿用 twinbow，以保留历史房间和管理设置。新对局使用 schema 2，旧 schema 1 只有恢复兼容入口。

完整实现单一弃牌堆、每次一张、主动摸牌、限定新摸牌、万能选色、加四质疑、UNO 补喊和抓漏喊、起手特殊牌、双人反转、跨轮累计 500 分和全部人数的电脑策略。

## 验收

先准备仓库内 Go 缓存和 web 依赖，确保 TMPDIR、GOTMPDIR、GOCACHE 指向已创建的本游戏 .local/twinbow/ 子目录。

- go test -count=1 -race ./games/twinbow/...
- node --test games/twinbow/tests/source.test.mjs
- TWINBOW_BROWSER=1 go test -count=1 -run '^TestTwinbowBrowser$' -timeout 15m ./games/twinbow/tests

浏览器验收还需要 TWINBOW_PLAYWRIGHT 指向本机 Playwright 包、Chrome、.local/business.json 和已恢复的前端资源。真实对局包含 2、4、10 人、鼠标、键盘、触屏和普通／原生／网页全屏，比赛累积分数达到 500 后才通过。使用浏览器设备模拟，未声明实体手机实测。
