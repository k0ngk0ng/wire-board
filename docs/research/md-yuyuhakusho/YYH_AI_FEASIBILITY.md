# 幽游白书复刻版能从 YYH-AI 借用什么

> 下文是开发前的可行性分析。实际交付范围以[游戏规范](../../../rules/yuyuhakusho.md)和[双版本验收](../../../games/yuyuhakusho/tests/modern-failures.md)为准。两版只提供对战，共用原有 11 名角色。没有引入新角色包、模拟器或外部推理服务。

**优先验证可切换的画面增强，保留原版像素模式。** 旧版已公开的通用滤镜可以在网页端工作，现有渲染器也保留了分层所需的信息。高级电脑适合独立开发。扩充阵容可先用一名获授权的原创角色验证外观和动作映射，再决定是否投资完整的新招式和 AI。

| 方向 | 本次确认的条件 | 建议与相对工作量 |
| --- | --- | --- |
| 更清晰的画面 | 旧版 9 组着色器在 WebGL 2 中全部链接成功，场景与精灵处理通过合成图测试 | 整帧去抖动较小，分层增强中等，后者更接近现代版效果 |
| 高级 AI | 本地有调度源码，缺推理核心和权重。现有电脑已使用原版最高档 | 先做有反应时间、能适应对手的独立策略，中等到较大 |
| 更多角色 | 双方原有 11 人编号一致。现代版发行说明另列 4 名原创角色和 2 个技能改版 | 获授权的外观试验中等，独立角色较大 |
| 回放和练习 | 已有输入重放、检查点与摘要 | 优先做全局输入记录和同帧复盘，服务于画面比较和 AI 评估 |

本次对照 wire-board `main@1dd66a5b` 与本地 `hellojiaru/yyh-ai` 的 `v3.2.0@d20bcf2`、`v2.0.0@23ae6da`。分析开始时，`feat/dota@b1a83201` 与该主分支的 `games/yuyuhakusho` 目录树相同，均为 `de54a5a7`。没有下载发行包，也没有改动对局实现。

## 可以复用的版本

- [v3.2.0 许可第 2、5、6 条](https://github.com/hellojiaru/yyh-ai/blob/d20bcf2febf36661db4c6165bacf5c79f097d6ec/LICENSE)允许个人非商业研究。将该版渲染器、推理服务、权重、工坊等实质组件接入第三方游戏大厅需要作者事先书面许可，免费大厅也在限制范围内。创作者的原创作品另行确认授权。
- [v2.0.0 许可及适用范围](https://github.com/hellojiaru/yyh-ai/blob/23ae6da3ea8cbd95b396ed802e57fe7e82ac8b9e/LICENSE)明确将当时的原创客户端源码、工坊和部分脚本列入 MIT。现行许可保留了这项历史授权。从该标签到许可分界提交 `76e73f0`，只有两份 README 变化。实际选用时应从该标签取文件，保留版权和许可声明，单独核对第三方来源。
- MIT 范围不含训练权重和 `core/yyh_infer.py`，也不授予原作人物、美术、音频或其他作者模组的使用权。模拟器及其挂钩另有许可，按[复刻规范](../../../rules/recreation.md)继续使用本项目独立规则。

## 画面增强的关键在分层

[上游画面对比图](https://github.com/hellojiaru/yyh-ai/blob/d20bcf2febf36661db4c6165bacf5c79f097d6ec/docs/images/hd2d_compare_screenshot.png)能看出背景网点减少、人物边缘变平滑、血条与文字更清楚。两侧动作不同，只适合作风格参考。默认效果来自实时处理。当前检出的 `hd_packs/` 仅有说明文件，没有可直接替换的全套高清原画。

在 [v2.0.0 着色器](https://github.com/hellojiaru/yyh-ai/blob/23ae6da3ea8cbd95b396ed802e57fe7e82ac8b9e/hd_client/src/shaders.h)的 12 段定义中，8 段与 v3.2.0 逐字节相同，包括人物放大、描线、泛光和整帧滤镜。程序化背景的差异集中在阴影。新版本的额外前景遮挡、异色皮肤和 HUD 改动不能一并套用旧版许可。

| 处理位置 | 当前情况 | 可行做法 |
| --- | --- | --- |
| [网页绘制](../../../games/yuyuhakusho/web/network-client.ts) | `paint()` 只收到 320 × 224 的 RGBA 成图，Canvas 2D 写入后由 [CSS](../../../games/yuyuhakusho/web/network.css) 按像素放大 | 可先用 `FS_NATIVE` 验证整帧去抖动。它只能平滑部分网点，对已经合成的文字和细线也会起作用。应在创建画布上下文前选择后端，保留原版回退 |
| [场地和 HUD](../../../games/yuyuhakusho/presentation/arena.go) | `RasterizeArena` 区分背景来源与优先级，`Sources == 3` 标识可见的窗口像素 | 背景单独去抖动和放大。保留原版 HUD 文字、血条和遮挡顺序，避免整帧滤镜抹掉细节 |
| [角色、特效与最终合成](../../../games/yuyuhakusho/runtimebridge/session.go) | `renderPixels` 合成前还有[精灵的归属、透明和优先级](../../../games/yuyuhakusho/presentation/raster.go) | 按可见遮挡处理角色，再做两遍放大和描线。区分角色、场地精灵和特效，避免把前景画穿或给文字加光晕 |

当前[显示范围](../../../games/yuyuhakusho/presentation/hud_profile.go)是第 14 至 207 行，前 48 行可能使用窗口。上游增强画面处理第 16 至 207 行，输入 320 × 192，输出 1280 × 768。直接裁切会漏掉两行并改变现有 10∶7 外框。建议维持当前画布与触控坐标，只在本地显示时处理对应区域，保留其余行。单张 1280 × 768 的 RGBA8 纹理占 3.75 MiB，手机需评估多遍渲染成本。

**验证到哪一步。** 从旧标签提取 9 组原有配对，调整到 GLSL ES 3.00 并指定浮点和整数精度。Mesa 离线链接、Chromium 148 的 WebGL 2 链接均通过。用带透明区的红蓝几何图形测试，最近邻路径的 983,040 个像素全部符合预期。开启人物两遍增强后有 4,270 个像素变化，颜色方向和透明区抽检通过。使用的是 SwiftShader 软件渲染，尚未测量真实游戏画质、手机帧率或触控延迟。

**建议首个验收点。** 用同一输入、同一帧比较原版和增强版，覆盖移动中的双层背景、多人遮挡、同角异色、场地特效、HUD、终局和回滚。比较规则与呈现摘要、按键到首个可见响应的延迟、帧间隔及显存占用。增强失败时仍能继续用原画面游玩。当前网页仍有历史 WASM 桥，新增工作遵循[通用规范](../../../rules/common.md)，不扩建 WASM 运行时。

## 高级电脑需要独立策略

[现有房间](../../../games/yuyuhakusho/server/options.go)固定 `Difficulty: 6`。[原版策略](../../../games/yuyuhakusho/engine/chu_ai.go)只接受 0、2、4、6 四档，已会判断队伍、换线与飞行物威胁，并有[各角色的独立决策](../../../games/yuyuhakusho/engine/fighter_ai.go)。开放低档可改善新手体验，提高数字无法得到更强的对手。

现代版[按席位调度](https://github.com/hellojiaru/yyh-ai/blob/d20bcf2febf36661db4c6165bacf5c79f097d6ec/scripts/multi_ai_runtime.py)不同电脑。[决策脚本](https://github.com/hellojiaru/yyh-ai/blob/d20bcf2febf36661db4c6165bacf5c79f097d6ec/scripts/play_vs_ai.py)将对局观察转成连续按键。单挑预设使用 `v30_duel.onnx`，在自由移动阶段按 4、8、12、16 帧区分决策节奏，连招和防御受压时另有处理。多人专用模型为 `v50_crowd.onnx`。本地没有这些权重或推理核心，无法复现对方公布的胜率。旧版的调度脚本同样依赖外部模型。

**主要接入风险。** [服务器](../../../games/yuyuhakusho/server/module_clock.go)清空托管席位的按键，[共享规则步](../../../games/yuyuhakusho/sessiontick/tick.go)将这些席位切到原版电脑通道。只在外层返回一串按键，原版电脑仍会接管。建议把「平台由谁控制」「本帧使用原版电脑还是普通按键」分开。保留托管、接管和不计分语义，让增强策略通过普通 12 位按键参与对局，记录实际生效的输入供校正重放。

先做不依赖模型的对照版本。单挑按可见动作统计重复跳入、持续远程压制和换线习惯，限制反应速度，受击时取消已经失效的连续按键。多人先排除队友，再选择同线威胁，降低频繁切换目标和错线空挥。仅使用本席位可见的信息，局内记忆随对局恢复，手动接管时释放排队按键。若未来取得模型许可，再测量服务器多房间推理成本和超时回退。

评估时固定种子、交换出场位置，分别统计胜、平、负、错线空挥和接管后的残留输入。按 11 个角色的对阵和不同赛制分组，单独观察一对三的双方表现。

## 扩充角色要区分外观和玩法

[现代版发布说明](https://github.com/hellojiaru/yyh-ai/blob/d20bcf2febf36661db4c6165bacf5c79f097d6ec/README_CN.md#L117-L119)列出岑弦、芦照、苍锋、赤炎拳圣 4 名原创角色，另有浦饭和户愚吕的 2 个技能改版。[打包脚本](https://github.com/hellojiaru/yyh-ai/blob/d20bcf2febf36661db4c6165bacf5c79f097d6ec/scripts/build_macos_release.py#L110-L126)只在文件存在时复制。本地检出没有 `.yyhchar`、`.yyhpack` 或 `.yyhstage` 成品，未核实发行压缩包内的实际内容及逐项授权。

现代版[角色分配](https://github.com/hellojiaru/yyh-ai/blob/d20bcf2febf36661db4c6165bacf5c79f097d6ec/character_studio/mod_patcher.py#L425-L509)让原创角色临时借用空闲的原角色编号，技能改版绑定原角色编号，最后生成内存补丁。wire-board 使用独立规则，无法直接执行这类补丁。双方 11 人编号一致，包含 8 为户愚吕兄、10 为户愚吕弟。角色编号与玩家席位仍须分开。

**可用于验证的样本。** [v2.0.0 的「苍锋」生成器](https://github.com/hellojiaru/yyh-ai/blob/23ae6da3ea8cbd95b396ed802e57fe7e82ac8b9e/character_studio/demo_generator.py)实际定义 77 个命名姿势、117 个图形槽映射。按[现有图形目录](../../../games/yuyuhakusho/presentation/catalog.go)的浦饭幽助模板比较，97 个索引有 96 个能在示例中找到，涉及 70 个姿势。模板索引 0 缺映射，示例另有 21 个模板外索引。这个交集只说明编号相符，不能推断动画完成度。完整生成器仍从原版数据读取动画与判定。

- **只换外观。** 使用独立外观标识，先验证脚底锚点、朝向、深度缩放、受击、同角色不同颜色和缺帧回退。保留原招式和判定，不把外观计为新角色。
- **真正新增角色。** 现有选人、随机抽取、恢复校验、[指令表](../../../games/yuyuhakusho/engine/character_commands.go)、[调色板和名称](../../../games/yuyuhakusho/engine/match_start.go)、[音频表](../../../games/yuyuhakusho/audio/catalog.go)多处依赖 11 人范围。建议让新角色独立声明动作、判定、音效和电脑策略，开局固定版本与资源摘要，覆盖同角对战、随机、重连和结算。先用一个获授权原创样本估算成本。

## 复盘与本次验证记录

值得借鉴的另一项功能是整局回放。[现有同步窗口](../../../games/yuyuhakusho/syncwire/inputs.go)最多保存 120 帧，只够短期纠错。可另存初始配置、版本、已生效的逐帧输入、控制权变化和校验摘要，不扩大实时网络负载。它可同时用于复盘、画面同帧对照和 AI 复测。

本次 Go 复跑覆盖 5 个包、14 项顶层测试。8 个场地各跑双人、三人、四人混战和二对二，共 32 组，另测一对三、托管接管、预测恢复及终局。原版像素对照的 20 帧共 1,433,600 个像素，差异为 0。这些是现有实现的基线。

首轮场地 6 三人局在第 5,026 帧得到和局码 `-32768`。[结果转换](../../../games/yuyuhakusho/server/module_state.go)支持和局，但[完整对局测试](../../../games/yuyuhakusho/server/module_e2e_test.go#L380)要求有赢家。复跑换了随机种子后通过，原断言仍可能偶发失败。首轮工作树还缺少 Git 忽略的终局参考帧，从原工作区补齐后通过。两项情况均未改动生产代码或测试断言。

在原工作区的 `.local/yuyuhakusho/research/verification/` 可查看 `README.md` 中的复跑命令、`webgl2.json`、`shaders.log`、`roster.log`、`complete.log` 和 `draw.json`。
