# 原版 IPTH Ubersplat 静态证据

已建立 Jakiro 白色 `CreateUbersplat`、`RenderAlways(true)`、直接 `Destroy` 的可实现输入。Scale160 对应320×320纹理范围；原生 U 随世界X增大，V随世界Y减小；调用颜色覆盖三阶段表颜色；实际混合为 SRC_ALPHA / ONE_MINUS_SRC_ALPHA，并启用严格 `alpha > 4/255`。表中的 BlendMode1 没有进入这条 native Create 的渲染参数。

本研究只读分析 Warcraft III 1.26.0.6401 的本地 Game.dll，使用已安装 REA CLI 与独立 Rizin 进程。静态证据未覆盖游戏运行时和原版 GPU 画面。原版迷雾合成与边缘采样仍未知，因此 `findings.json` 的整体 `ipthImplementationReady` 保持 false。可见地形的静态输入单独标为 ready。后续 Three.js 渲染与浏览器验收见文末。

## 原始输入

所有本次产物位于 `.local/dota/validation/native-ubersplat/`，摘要、覆盖源、声明和读取范围登记在 `source-index.json`。

| 输入 | SHA-256 |
| --- | --- |
| Game.dll | `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c` |
| DotA v6.83d.w3x | `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495` |
| 原始 scripts\war3map.j | `0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347` |
| 换行规范化后的完整 JASS | `df427bb98cf13454f68da34cf32e5fb2cc6f2494b16524caef18235e65489e59` |
| 原地图 Splats\UberSplatData.slk | `d3257cbd6ac454d49e1147f3c94c8b567a57f259791c182ee1ddab433e88df7a` |
| 原地图 Textures\IcePath.blp | `02b983de2a334fa409e13f0a8b3f75ba3d8728cb3c4d8d9e54014c494525b055` |

IcePath.blp 为64×64、5974 bytes、BLP1，原始 compression字段0、flags字段6。flags6没有被解释成“6位alpha”。表与贴图都由原地图覆盖，native声明由 War3Patch.mpq 的 scripts\common.j 提取。原始 JASS 与规范化 JASS 的摘要不同；不能沿用旧摘要的“normalized”标签。所选 ZM3/ZN3 的独立正文摘要保存在索引中。

IPTH 原行包含 Scale160、BlendMode1、BirthTime0.4、PauseTime30、Decay0.2。三段RGB均255，MiddleA255，StartA和EndA未写。Sound为NULL。common.j 的 Create声明参数依次为 x、y、name、red、green、blue、alpha、forcePaused、noBirthTime。

## 原图调用与生命周期

ZN3 新建触发器，注册 50 ms 周期后立即调用 `TriggerEvaluate`。按[原触发器计数](native-trigger-clock.md)，显式求值时计数仍为 0，自动事件在求值前加一。ZM3 的 `NPI < 10` 因而覆盖 0 至 9 共十次。第一片在施法者脚下，其余九片沿施法方向每隔 100 单位创建。调用颜色均为 255，forcePaused 与 noBirthTime 均为 false，随后执行 `SetUbersplatRenderAlways(...,true)`。终止时加载 0 至 9 槽位直接 Destroy。所选调用图没有 Finish。

按当前 50 ms 规则步长，十片分别在 0 至 450 ms 出现。计数到 10 时，也就是 500 ms，首次执行 ZL3 命中检查。一级技能在 1400 ms 销毁地贴，内部检查仍可持续至 1500 ms。这是结合静态调用和脚本得到的模拟时间。原版同帧事件顺序和浮点阈值仍需原机比对。

注册表将 Create绑定到 `0x6f3b85f0`，Destroy到 `0x6f3b44c0`，Finish到 `0x6f3b44e0`，RenderAlways到 `0x6f3b4530`。它们分别进入以下不同消费链：

| 路径 | 原始消费位置 | 已证实行为 |
| --- | --- | --- |
| Create | `6f3b85f0 → 6f01f380 → 6f76fc80 → 6f76fa90` | 读取表几何/时间，传调用颜色，分配terrain记录 |
| Destroy | `6f010100 → 6f74e840 → 6f743660 → 6f741760` | 释放纹理引用，清active位1，wrapper id置-1，回收索引；不安排Decay |
| Finish | `6f0100c0 → 6f7439f0 + 6f743a30 → 6f73b4b0` | 先打开RenderAlways，再清字段+48、设phase+4c为2，必要时采样当前出生段颜色，局部age跳到birth+pause；不调用Destroy |

Finish的通用暂停、时钟与耗尽调度没有完整验收。Jakiro使用直接Destroy，最小绘制路径不需要推测一次额外的销毁淡出。

## 范围与 UV

`0x6f00fc70` 记录Scale列，`0x6f01ef20` 读取Scale，`0x6f017240` 保存到信息结构+2c，Create再传给 `0x6f76fa90`。该函数把Scale分别存成两轴offset160，并通过 `fadd st0,st0` 生成两轴size320。`0x6f76f420` 将offset写到terrain记录+18/+1c，将size写到+20/+24，位置写到+0c/+10/+14。

`0x6f75a7b0` 用中心减offset得到纹理最小位置，计算对应的terrain128格点，使用128/width作为U步长、-128/height作为V步长；UV起点分别是 `(gridX-minX)/width` 与 `1-(gridY-minY)/height`。因此：

```text
u = (worldX - (centerX - 160)) / 320
v = 1 - (worldY - (centerY - 160)) / 320
```

世界角点的UV依次为：西南(0,1)、东南(1,1)、西北(0,0)、东北(1,0)。各片使用固定世界轴，不随施法方向旋转。这是原生UV方向；解码图像行序与Three纹理上传的flipY仍需各自核对。

Scale是纹理名义半边长。原生mesh还有地形格点扩展：`0x6f751780` 通过 `2-trunc(-320/128)` 得到每轴4格、5个顶点，物理网格跨度512，UV允许超出0至1。不能把“纹理320范围”写成“原生只生成四角320平面”。高度按原地形采样，再由 `6f75aaa4–6f75aab6` 索引 `0x6faa1764` 叠加kind4偏移0.8，原float32 bits为0x3f4ccccd。原贴图边缘的sampler模式没有在本次闭合。

## 缺失颜色与 Create 覆盖

表列绑定与逐行读取已追到 StartA/EndA：SLK读取器 `0x6f4cb320` 把空单元格返回为type B、数值0，数字访问器 `0x6f4c8790` 仅接纳I/F类型，其他类型返回0。因此该行的表alpha是0、255、0。

这三个alpha并不决定本次 native Create 的颜色。`0x6f01f380` 在 `6f01f3ec–6f01f419` 连续三次解引用同一个调用颜色指针，分别写入三个phase color参数。`0x6f76fa90` 据此构造颜色与差值。Jakiro传入RGBA255，故三段都是白色alpha255，出生段的颜色差值为0。BirthTime0.4仍参与native阶段时钟，但不能据缺失StartA为该调用添加alpha淡入。

## 实际 blend 与 alpha gate

表构造函数虽然绑定BlendMode列，`0x6f01ef20` 的完整行读取函数没有读该列；Create固定传terrain kind4。`0x6f741d10` 按kind查两张表：`0x6f9818a4` 的kind4值为8，`0x6f9818d4` 的kind4值为2。

8是material mask；在graphics device状态逻辑中参与 `globalFlags & ~mask`，屏蔽位3对应的Z写入。2才是blend code。它经 `6f72b380 → 6f72b330 → 6f5260e0 → 6f527550` 保存到graphics device+3a0。D3D与OpenGL分别消费该字段：

| 消费 | 原始地址/表 | code2值 |
| --- | --- | --- |
| D3D SRCBLEND，state19 | `6f52e6e7` / `6fa88eec` | 5，SRCALPHA |
| D3D DESTBLEND，state20 | `6f52e6fe` / `6fa88f04` | 6，INVSRCALPHA |
| GL glBlendFunc源因子 | `6f531fd5` / `6fa88ffc` | 0x302，GL_SRC_ALPHA |
| GL glBlendFunc目标因子 | `6f531fce` / `6fa89014` | 0x303，GL_ONE_MINUS_SRC_ALPHA |
| Alpha reference | `6f5276c0` / `6fa88790` | 4 |
| D3D alpha函数，state25 | `6f52e720` | 7，GREATER |
| GL glAlphaFunc | `6f53201f` | 0x206，GL_GREATER；参数为4/255转binary32，bits0x3c808081 |

两后端都打开alpha test和blend。片元alpha等于4/255也会丢弃，贴图alpha仍然参与测试；顶点alpha255不等于每个贴图像素都不透明。若WebGL shader使用alphaTest，应检查等号语义。这里不将同名SLK BlendMode编号映射到MDX或粒子枚举。

这些setter没有显式写出blend operation。常规ADD是继承默认状态的候选；其全局初始化、framebuffer alpha与色彩空间仍未建立完整对照。

## RenderAlways 与迷雾边界

`0x6f741b50` 设置或清除terrain记录flags+4的0x40；普通Render由 `0x6f741b00` 操作0x20，Show由 `0x6f741ac0` 操作0x2。绘制循环 `0x6f748930` 先要求active1及目标kind/pass，再检查0x40；存在时绕过普通0x20检查，随后仍须通过frustum4。Show在视区更新 `0x6f75abd0` 中控制frustum4能否成立。

RenderAlways的setter不修改地图探索/可见数据，也没有直接关闭所有fog shader状态。完整FOW可见性调用策略、战争迷雾最终合成与距离fog没有闭合，不能把flag0x40重命名成“完全不受迷雾影响”。本次只把这个窄门控行为列为静态已证实。

## Evidence 与复跑

`native-evidence.json` 登记全部44份完整REA Evidence文件、Evidence ID及各文件SHA。每份保留parameters、原始与规范化结果、provider/environment、目标前后摘要、completion、truncation、exit和限制。`native-byte-pins.json` 另存21段完整选定原始字节；测试从PE section重新映射虚拟地址并逐字节对照Game.dll。部分早期context输出从非指令边界开始，仅作为定位记录；结论使用完整procedure及后续原始字节，不把那些无效反汇编行当作指令证据。

核心Evidence ID：

| 证据文件 | Evidence ID |
| --- | --- |
| native-entrypoints.json | `ev_e74e304565e8ba18148a67d973a1ac72c3fa08c212805a049ea87564c9afc483` |
| create-backend.json | `ev_76e018743789f35a7db297b31d31bf29c0cc919451ba2144a7cce7aab33724b4` |
| ipth-row-reader.json | `ev_8f26b94fe8bddb825c1cb5c78ae1b7fea4fa6ed08435b8163263b0bc2bdeb2b6` |
| terrain-geometry-uv.json | `ev_1c77b84afa8afb4bd7e55a1368309537428991f7bf812d5dce1babe62a98572a` |
| terrain-draw-fog.json | `ev_7f358d666c337e1cfa65e6df4b26ade16039a5e5d2a21d4653308db6fb5663f1` |
| d3d-texture-and-blend-state.json | `ev_cf9b7272fb21e4401eb6a411e5c41266aef5bd30cba38844d294ea8d450ee0e0` |
| opengl-blend-method-complete.json | `ev_66b4bc99ef1bb6581ac0b0e213f374c75db7b82e1f34c2cd96bb0e3fbeb1c542` |
| blend-exact-values.json | `ev_eb6e1a6f17155cf57b280153e1c3496d6997cf0d7036e1362c0d7ba5378f44ac` |
| verified-original-byte-ranges-complete.json | `ev_fc87311662e1f08631764f64b91c759f984f4a4868e966d323db29bb7c024ba9` |
| verified-row-reader-bytes-complete.json | `ev_899ddc6702afd23a58b1bd33c37a094666cf3ab755f3278c068f6961eed6783d` |

从仓库根目录运行：

```text
python3 -B .local/dota/validation/native-ubersplat/source_probe.py
python3 -B .local/dota/validation/native-ubersplat/seal.py
python3 -B games/dota/tests/native_ubersplat_source_e2e.py
```

原始研究命令无需猜测：每份Evidence的 `parameters.command` 可经本目录 `native_probe.py` 在隔离配置/缓存/临时目录中重跑。源测试只验证本次原件、静态调用和证据完整性，不代表原版运行时、整体英雄或发布验收。lint范围明确仅本研究文档、失败场景文档与source E2E脚本。

## 浏览器渲染

`web/ability-splats.mjs` 直接消费英雄的地贴记录。战场加载时解码原版 IcePath.blp，保留 64×64 至 1×1 的七个层级。文件尾部多出的两个 1×1 层与第七层逐像素相同，继续上传会触发 WebGL INVALID_OPERATION。地贴与建筑地纹共用投影、透明混合和严格 alpha 阈值。当前采用边缘钳制采样，已探索地区参与战场迷雾合成，未探索地区隐藏。这两个细节仍属于渲染配置。

在已提取的完整英雄构建上运行 `node games/dota/tests/ability_splats_browser.mjs`。浏览器通过编码指令施法，逐帧校验创建、激活、销毁、回退、重现和资源释放。使用同一帧单独开关地贴网格，对比迷雾合成后的实际像素。结果和截图在 `.local/dota/validation/ability-splats/registered/`，独立测试构建与已注册构建的记录分开保存。
