# 经典地图与八人对战

本地地图列表已加入 Big Game Hunters 与 Lost Temple，房间容量继续由每张地图的实际出生点决定。规则内核沿用 stage26；地图目录改变后，浏览器与服务端主机身份同步更新。此项验收不代表完整游戏已上线。

stage27 的炮塔和选中状态条修正后，已在当前候选重新执行经典地图规则、BGH 八账号平台与浏览器验收。八席各自采矿、生产、恢复和重演正常，第八席接替主机及真人／电脑同盟结算通过，五种视区完成第八席采矿生产，游玩期间素材下载为零。当前结果仍写入下表路径；stage26 的原接受证据保存在后续阶段基线中，不能把两个阶段的源码身份混为一份。

| 地图 | 实际席位上限 | 地图尺寸 | 水晶矿／气泉 | 版本与来源 |
| --- | ---: | --- | --- | --- |
| Big Game Hunters | 8 | 128×128 | 204／26 | 公开历史录像中的同名地图 |
| Lost Temple (iCCup 2.4) | 4 | 128×128 | 104／10 | 明确标注赛事版本，未冒充暴雪原图 |
| Heartbreak Ridge | 2 | 128×96 | 120／10 | 原有地图，正文与地形 PNG 未变 |
| Python | 4 | 128×128 | 110／12 | 原有地图，正文与地形 PNG 未变 |
| Hunters KeSPA 1.1 | 8 | 128×128 | 143／17 | 原有地图，保留独立身份 |

BGH 的 CHK 为 186,178 字节，SHA-256 为 `7f1ac79989f7b1714de72905e542edbd273097d9bbb78ee7988146ef03b4e98d`。固定提交的 [BWHF 历史录像](https://github.com/icza/bwhf/tree/87d089dd3efbf5f7e531df66985db7db5e66af5a/replays)与 [screpdb 录像夹具](https://github.com/marianogappa/screpdb/tree/cfec02b0edcc4dd937e29b7f68c5de48645dd52b/internal/testdata/replays)分别提供旧版与新版录像；两者解压得到完全相同的地图正文。不是修改 Hunters 的矿量得到的替代图。

Lost Temple 2.4 的 CHK 为 102,497 字节，SHA-256 为 `19cffc59d2b6ff0cb909374b8a2a3b4bfbb5da03f135b26b3ab13f778a6f3f50`，来自同一固定 BWHF 提交的公开录像。完整原始数据、独立解析结果与来源清单保留在 `.local/starcraft/research/maps/classic-source/`；运行所用明文 CHK 保留在 `.local/starcraft/reference/maps/`。界面保留 iCCup 2.4 标记，官方 Lost Temple 的独立身份仍需另行核实。

## 明文编译与一致性

重建入口为 `python3 -B games/starcraft/build/compile_classic_maps.py`，只读取已保留的明文 CHK、CV5、VX4、VR4、WPE 和地形特征表。输入文件的路径、长度、SHA-256 与公开提交登记在 [classic-map-inputs.json](../../../games/starcraft/build/classic-map-inputs.json)。公开录像使用 [screp](https://github.com/icza/screp/tree/d9a53e8cb23268d82b14797ff193c4119c05fab9) 的既有压缩解码器做研究期处理，不进入游戏运行时。

地形图片来自固定提交的 [bwmapgfx](https://github.com/msikma/bwmapgfx/tree/997130ec718841ef74e0aafe29a193aa66bec975)；固定提交与文件摘要同时登记在输入清单中。WPE 与 VX4 和既有原版记录完全相同；CV5、VR4 的经典部分前缀分别与既有原版文件的完整摘要一致。可行走信息使用固定提交 [scmapanalyzer](https://github.com/marianogappa/scmapanalyzer/tree/5cc5c6392aeb0a6f373507aa4e3b4919903b1e4e) 的公开明文 `features.bin`，按每格十六个小格还原。

重建时逐格比较现有三图的全部 45,056 格行走、建造、菌毯数据，以及 184,549,376 字节 RGBA 地形像素。全部相同，生成的六份原有 JSON／PNG 字节也未改变。未知图块、来源不符、越界、缺失起点或重复归属会拒绝，不使用近似地形填补缺口。

Lost Temple 样本含 32,768 与 14,153 字节两个 MTXM 区块。后段覆盖前段的前缀，最后一个奇数字节也参与覆盖；依据保留的 OpenBW 明文参考逐字节处理。独立录像解析器对起点和资源提供另一份核对结果，其忽略 MTXM 末尾单字节的行为未被照搬。无关的截断尾部记录为 tail，不把缺失的必要区块当作完整地图。

## 可重复验收

以下入口使用已登记的本地素材，不启动 Windows 原版。

| 入口 | 证明范围 | 结果 |
| --- | --- | --- |
| `python3 -B games/starcraft/build/compile_classic_maps.py --check` | 五图确定性重建、生成正文与现有文件一致 | `validation/classic-maps/compile-check.log` |
| `node games/starcraft/tests/classic-maps-e2e.mjs` | 7 项编译检查、20 项拒绝输入、四／八席采矿生产、容量限制、检查点、重演、同盟结算与第八席接替主机 | `validation/classic-maps/rules.json` |
| `node games/starcraft/tests/multiplayer-assets-e2e.mjs --classic-maps` | 五图目录、摘要、队色、所选地图交付、重复构建零新增对象 | `validation/classic-maps/assets.json` |
| `node games/starcraft/tests/multiplayer-platform-e2e.mjs --map=big-game-hunters` | 八个独立认证账号、HTTP／WebSocket、第八席命令与换主、全员确认、七电脑与不计分结算 | `validation/classic-maps/platform/result.json` |
| `node games/starcraft/tests/multiplayer-browser-e2e.mjs --map=big-game-hunters` | PC、390／320 像素手机、手机横屏、Pad 的第八席真实输入采矿及生产，八队色实际像素，操作期间零素材下载 | `validation/classic-maps/browser/browser.json` |

上表结果路径均相对于 `.local/starcraft/`。源码策略覆盖 `games/starcraft/**`，入口为 `node games/starcraft/build/lint.mjs`；不代表全仓库 lint 已通过。新增结果与 stage26 归档分开保留。

浏览器触屏使用 CDP 事件模拟，尚非手机／Pad 真机验证。公开地图接入保证本阶段核对的地形、起点与资源；额外装饰精灵、原版逐帧寻路、完整动画／炮塔、正式网络与生产发布仍在完整交付范围内。地图列表不改变这些剩余工作的状态。
