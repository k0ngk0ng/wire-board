# 原版交互、姿态与视野校验

本文保留规则 `6.83d-match-7` 的历史记录，实际连接地址只保存在忽略目录的验收原件中。当时校验了建筑与单位阴影、命令面板、施法选取、眩晕与战争迷雾，并验证双英雄流程接入平台。近卫古树姿态后来被用户指出仍站立，最新修复不能以本文旧映射作为已完成依据。首版全部 112 名英雄及技能仍未完成。

## 已核对的源数据

- 建筑 BLP 头部的 `pictureType/pictureSubType` 属于格式字段。18 张原建筑阴影中的纯红像素提供各自定位点；定位颜色不进入实际阴影。建筑蒙版与原 `war3map.shd` 合入地形，重叠处不重复加深。
- 英雄、小兵、中立单位和召唤物读取原 `unitShadow`、`shadowW/H/X/Y`、`shadowOnWater` 与 `ShadowImageColor`。尺寸不随模型缩放或转向改变，死亡和模型回收后清除。
- 该历史版把携带 `Aroo` 的结构单位映射到 `Stand Walk Alternate` 或 `Stand Alternate`。后续原模型可见几何表明这套映射仍显示直立；当前修复按用户要求选择原正常 `Stand` 坐姿，并将 Root 能力标记与动态建筑渲染分开，保留原 `Attack` 和石弹。原生状态、属性方向及最终姿态的区别见[古树专项研究](native-rooted-ancients.md)。世界之树仍使用独立模型，近卫远程兵继续使用人形动画。
- 原 W3I flags 为 `0x15c78`，包含 `0x10`「黑幕区域部分可见」。暗雾使用 `FoggedTerrain=170,16,16,32`，不把暗雾当作当前视野，不显示其中的敌方英雄、小兵或召唤物。
- 当前可见、已探索与未探索分别保存，探索记录进入紧凑检查点。视野按 W3E 高度、原树木 `occH` 和独立 LOS 阻挡计算，区分地面／飞行视野、昼夜视距和团队共享。无视野目标不能被施法或主动攻击；显式攻击丢失目标后前往最后已知位置。
- 原命令格由 `CommandFunc` 和技能 `Buttonpos` 决定。按 A 切换原准星；风暴之锤进入选取状态，非法目标不扣魔法或启动冷却。固定六个物品槽保留空位，目标物品支持接近后使用，远程购买使用原十席存放坐标和原地上宝箱模型。
- 风暴之锤经 `SP3 → DD1 → DB1` 使用 `A0X6` 第 12 级，普通／英雄眩晕均为 2,000 ms，状态为 `BPSE`。当前对局以 40 个 50 ms 规则帧表示；四级伤害为 100／175／250／325，实际脚本枚举半径为 280。命中打断攻击、施法和回城，眩晕期间暂停行动与主动装备，截止帧恢复。
- 头顶特效直接使用原 `ThunderclapTarget.mdx`，跟随模型 `overhead` 附着点及原缩放。原 Stand 轨道用 700 ms 淡入至 0.85；验收在淡入后比较同一帧打开／关闭该模型的实际像素，避免把绘制调用当作可见证明。

## 可复跑验收

```sh
python3 -B games/dota/tests/controls_source_e2e.py
python3 -B games/dota/tests/shadow_source_e2e.py
python3 -B games/dota/tests/vision_source_e2e.py
node games/dota/tests/vision_match_e2e.mjs
python3 -B games/dota/tests/vision_browser.py
python3 -B games/dota/tests/controls_browser.py "$DOTA_PREVIEW_URL"
python3 -B games/dota/tests/stun_source_e2e.py
node games/dota/tests/stun_match_e2e.mjs
python3 -B games/dota/tests/stun_browser.py
node games/dota/tests/inventory_match_e2e.mjs
node games/dota/tests/match_economy_e2e.mjs
node games/dota/tests/match_victory.mjs
python3 -B games/dota/tests/platform_browser.py
python3 -B games/dota/tests/platform_touch_browser.py
python3 -B games/dota/tests/packed_browser.py
python3 -B games/dota/tests/cdn_delivery_e2e.py
python3 -B games/dota/tests/metadata_browser.py
python3 -B games/dota/tests/jass_world_e2e.py
```

原速键鼠验收覆盖选人、学习、A 键准星、非法目标、锤子命中、行走与停止。1280×720 测试视区帧间隔中位数和 P95 均约 16.7 ms，常规操作为 12～20 字节，仅初始化一次检查点。低地隐藏高地目标、高地看低地、己方提供高地视野和恢复探索记录另有原图隔离场景；这些场景不冒充原引擎逐像素对照。

更新后的规则另完成一局加速回归：2,461.85 游戏秒、83 波兵，天灾摧毁世界之树后成功重开。早期正常时钟整局记录属于 `804178a5` 基线，两者不能混用。

平台桌面验收使用真实 Go 服务、TLS CDN 和实际前端，覆盖加载就绪、选 Sven／电脑 Sniper、学习、选取与取消、权威移动、购买眼和 TP、地面插眼。最终 `/sync` 验证技能、库存充能和 `o004` 实体；原生音频已播放，CSP 拦截与游玩期间素材下载均为 0。已修复预测／恢复替换单位对象后命令栏为空的问题。

平台触屏验收使用真实 CDP 触点，覆盖 1024×768 Pad、844×390 手机横屏和 390×844 手机竖屏。每个视口完成权威移动、停止、Sniper 散弹、单指移屏、双指缩放与取消；重新进入保留英雄和技能，游玩期间素材请求为 0。横屏窗口的最小高度按视口限制，避免裁掉顶部或命令格。目录准备完成后才创建内嵌战场，消除先导航到空 `srcdoc` 的进入竞态。

眩晕规则验收覆盖四级、279／280／281 范围边界、友军／建筑／死亡排除、重叠时长、施法／攻击／回城打断和检查点逐帧重演。实际键鼠对局连续观察到 40 个受控规则帧，截止帧移除特效并恢复行动。独立渲染夹具中，原模型淡入后的可见变化为 925 像素、最大色差 120；死亡、失去视野、恢复和重新施加均清理或重建模型。

平台日常同步只发送操作和时钟摘要，不发送实体快照。报告中的「20 字节」指编码后的游戏操作，平台 WebSocket 的鉴权与房间封装另计。资源包按内容复用；本次眩晕版本复用 14 个包，新增 3 个包正文共 194,626 字节。保留历史包地址的完整冷包为 17 个、22,233,441 字节；独立冷包重排和历史包复用测试分别留存。

通用 CDN 发布工具已校验 DotA 清单、runtime、包摘要、成员范围和正文，固定原 URL 与 HTTP identity 编码，发布目录仅复制当前清单对象。trim、local-ready 与服务器包校验绑定 `dotaDeliverySHA256`；worker 在 sealed lease 中仍可读取动态目录，未声明资源继续被阻断。本地验证未线上上传或读取 OSS 正文；包边界测试使用明确的收据夹具，不冒充生产二进制验收。

## 交付边界

第 7 版试玩可选 Sven、Sniper、Skeleton King 和 Lich，Luna 当时是第五名候选英雄。新增英雄的手动技能、原模型画面和完整对局进度见 [全英雄复刻进度](hero-progress.md)。原目录已覆盖 112 名英雄和 448 个专属技能条目，原 JASS 与 BJ 共 5,599 个函数已通过类型编译和 Node／Goja 隔离 VM 验证。558 个所需 native 接口中，隔离 VM 当前注册 69 个，缺少 489 个；这不表示 Warcraft 内置技能已实现，`runtimeReady` 仍为 `false`。

独立 world 桥接另执行了原 `T03 → SU3 → SQ3 → SP3` 及真实辅助函数，以 35 ms 周期追踪弹道并施加原两秒眩晕，覆盖 280 范围的相邻 1/256 坐标、四级伤害、阻挡及飞行中快照重演。该桥接注册 111／558 个接口，缺少 447 个；只经过 Node 验证，尚未经过 Goja 验证或接入房间。它不表示全部已注册接口的所有机制已经实现。

树木砍伐／再生对遮挡的动态更新、攻击暴露视野、真实视域与隐身，以及 1.26 的精确遮挡边界和采样仍需原机对照。当前采用 64 世界单位视野网格和整数高度判断。main 中数处修饰器为 Create 后立即 Destroy、未显式 Start，其永久探索效果保留为待证，未用于开放当前视野。

风暴之锤的计时、动作限制和原头顶特效已通过本轮验收；原机的 35 ms 弹道计时与当前 50 ms 对局步长尚不等同，全部免疫／阻挡、完整状态系统与其余技能仍需继续核对。

本轮平台原型仍为两席，验收覆盖桌面与当前 Sniper 触屏核心流程；它不代替原版队伍、全部英雄、装备和自然完整比赛的跨设备验收。全部 112 英雄尚未通过最终发布验收。全站普通构建仍被原有篮球运行时 pin 与源码不一致阻止；DotA 使用独立的平台验收构建继续验证，未修改篮球校验或发布正式版本。全仓本地路径检查仍报告三个既有篮球目录问题，DotA 范围未新增问题。

产物索引与摘要见 [interaction-fidelity.json](interaction-fidelity.json)。
