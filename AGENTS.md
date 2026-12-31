# 开发守则索引

开发前阅读[通用规范](rules/common.md)，再按改动范围阅读专题规范和对应游戏文件。通用要求不在各游戏文件中重复；新增游戏时，补充 `rules/<game-id>.md` 并更新本索引。

用户提出新规则或修改已有规则时，必须自动同步到 `rules/` 下对应的规范文件，无需用户再次要求记录。通用规则写入 `rules/common.md`，专题或游戏规则写入对应文件；没有适用文件时新建并更新本索引。记录前检查已有条目，合并重复内容，修订规则时更新原条目。

## 通用与专题规范

| 规范 | 适用范围 |
| --- | --- |
| [通用规范](rules/common.md) | 所有开发：测试、工作区、游戏接入、积分和电脑玩家 |
| [通用游戏容器与开发 SDK 规范](rules/game-sdk.md) | 共用运行环境、独立创作、强制兼容检查、提交与原包发布 |
| [发布与部署规范](rules/deploy.md) | 检查范围、构建产物、版本发布、客户端自动更新、服务器更新、备份／回滚和清理 |
| [即时游戏开发规范](rules/realtime.md) | 浏览器主机、操作中继、自动选举、本地预测和响应延迟验收 |
| [存档与续玩规范](rules/saved-games.md) | 可选接入、原账号权限、席位释放、冻结时钟、事务与幂等、版本兼容和续玩验收 |
| [扑克牌游戏开发规范](rules/poker.md) | 选牌、牌面、手牌布局、牌桌稳定性和手机交互 |
| [复刻游戏开发规范](rules/recreation.md) | 原版对照、独立规则实现、平台席位与原版角色映射 |
| [界面与交互开发规范](rules/ui.md) | 公共界面、视觉、动画、原生选择与菜单保护、全屏和游戏目录 |
| [乐境平台 UI 设计系统与开发落实规范](rules/joyverse-ui.md) | Launcher、管理后台和公共组件的设计变量、字体、图片、交互状态及验收清单 |
| [移动端交互规范](rules/mobile.md) | 手机和平板触控、长按保护、控件对齐与横竖屏验收 |
| [控制器开发规范](rules/controller.md) | 按游戏改键、实体手柄、触屏、导航、连发和输入释放 |
| [加载与资源发布规范](rules/loading.md) | 按需加载、就绪门槛、OSS/CDN 资源和构建剥离 |
| [音效开发规范](rules/audio.md) | 平台音频接口、静音、媒体播放和音频恢复 |
| [地图交互开发规范](rules/maps.md) | 具有缩放功能的地图、拖动平移、命中与视区比例 |
| [塔防游戏开发规范](rules/tower-defense.md) | 建造点、塔身操作、缩放命中与手机交互 |

## 技巧与经验

生成或处理游戏美术素材前，阅读[游戏生图技巧](docs/image-generation-tips.md)：包含当前 API 的模型调用、提示词、行走图集、透明背景处理和验收经验。

## 游戏专属规范

文件名与 `games/` 下的游戏 ID 一致。

| 游戏 | 规范文件 |
| --- | --- |
| RuneMaster Puzzle（初代） | [runemaster.md](rules/runemaster.md) |
| DotA | [dota.md](rules/dota.md) |
| 宝可梦：巡径守卫 | [pokepath.md](rules/pokepath.md) |
| 热血格斗传说（工作室开发） | [kakutou.md](rules/kakutou.md) |
| 热血篮球 | [basketball.md](rules/basketball.md) |
| 红色警戒 | [redalert.md](rules/redalert.md) |
| 沙丘 2 | [dune2.md](rules/dune2.md) |
| 坦克大战 | [battlecity.md](rules/battlecity.md) |
| 泡泡堂 | [bubbleparty.md](rules/bubbleparty.md) |
| 卡卡颂 | [carcassonne.md](rules/carcassonne.md) |
| 卡坦岛 | [catan.md](rules/catan.md) |
| 反恐精英 | [cs16.md](rules/cs16.md) |
| 国际象棋 | [chess.md](rules/chess.md) |
| 征服时代 | [conquest.md](rules/conquest.md) |
| 魂斗罗 | [contra.md](rules/contra.md) |
| UNO | [twinbow.md](rules/twinbow.md) |
| 斗地主 | [doudizhu.md](rules/doudizhu.md) |
| 绿茵足球 | [football.md](rules/football.md) |
| 疯狂坦克 | [fortressblue.md](rules/fortressblue.md) |
| 五子棋 | [gomoku.md](rules/gomoku.md) |
| 掼蛋 | [guandan.md](rules/guandan.md) |
| 军棋 | [junqi.md](rules/junqi.md) |
| 强手棋 | [monopoly.md](rules/monopoly.md) |
| 连连看 | [pairs.md](rules/pairs.md) |
| 迈阿密热线 | [hotlinemiami.md](rules/hotlinemiami.md) |
| 极品飞车 | [racing.md](rules/racing.md) |
| 铁路环游 | [rail.md](rules/rail.md) |
| 三国杀 | [sanguosha.md](rules/sanguosha.md) |
| 升级 | [shengji.md](rules/shengji.md) |
| 九球对决 | [nineball.md](rules/nineball.md) |
| 斯诺克 | [snooker.md](rules/snooker.md) |
| 璀璨宝石 | [splendor.md](rules/splendor.md) |
| 星垒 | [starfort.md](rules/starfort.md) |
| 星际争霸：母巢之战（开发阶段） | [starcraft.md](rules/starcraft.md) |
| 仙剑奇侠传 | [pal.md](rules/pal.md) |
| 植物大战僵尸 | [pvz.md](rules/pvz.md) |
| 乒乓球 | [tabletennis.md](rules/tabletennis.md) |
| 俄罗斯方块 | [tetris.md](rules/tetris.md) |
| 围棋 | [weiqi.md](rules/weiqi.md) |
| 中国象棋 | [xiangqi.md](rules/xiangqi.md) |
| 幽游白书：魔强统一战 | [yuyuhakusho.md](rules/yuyuhakusho.md) |
