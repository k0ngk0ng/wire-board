# 原始古树的 Root 与模型姿态

原 Game.dll 的真实 `root` 订单置状态位 `0x80` 并添加动画 token `11`，`unroot` 要求该位已置、随后清除并删除 token `11`；原词表将此 token 命名为 `alternate`。这条订单／状态链已核对，不能只用类初始化函数命名两态。

原图中五类可扎根古树各有两套姿态。普通 `Stand` 显示分开的腿。扎根后的 Alternate 让中央树干接地、根部展开，两侧前臂随之移动。39 英雄版最初使用普通待机和 JASS 创建朝向，并将其误记为用户要求的坐姿。原机的近卫一级塔、战争古树和知识古树截图，以及同模型、同角度的两套纹理渲染，已纠正该判断。[原机与两套模型并排](../../../.local/dota/validation/rooted-visual-review/alignment-inspection.png)

## 原始对象与地图创建

来源固定为 Warcraft III 1.26.0.6401、英文 DotA 6.83d。原图 SHA256 为 `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495`，原 JASS 成员为 `0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347`，原 Game.dll 为 `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c`。

直接读取原 archive 的 UnitAbilities、AbilityData、UnitData、UnitUI 与原 `main`，得到 20 座初始化 Root 建筑。完整坐标、能力行、对象行、成员摘要及 REA archive range 引用见 [source.json](../../../.local/dota/validation/native-rooted-ancients/source.json)。

| Rawcode | 数量 | 主函数创建变量 | 模型 | Root 能力 |
| --- | --- | --- | --- | --- |
| `e00R` | 3 | `I70 I80 I90` | AncientProtector | `Aro2` |
| `e011` | 3 | `IA0 IB0 IC0` | AncientProtector | `Aro2` |
| `e00S` | 3 | `ID0 IE0 IF0` | AncientProtector | `Aro2` |
| `e019` | 2 | `IG0 IH0` | AncientProtector | `Aro2` |
| `eaom` | 3 | `IZ0 IV0 IW0` | AncientOfWar | `Aro1` |
| `eaoe` | 3 | `IX0 IY0 IJ0` | AncientOfLore | `Aro1` |
| `eaow` | 2 | `OI0 O10` | AncientOfWind | `Aro1` |
| `e025` | 1 | `II0` | AncientOfWonder | `Aro1` |

两条原能力行均为 `code=Aroo`。`Aro2` 明确提供 `DataA1=2`、`DataB1=1`、`DataD1=2`；`Aro1` 明确提供 `DataD1=2`。两者 `Dur1/ HeroDur1=2.5`。缺少的字段保留为缺少，不能为本报告补造默认值。原 AbilityMetaData 的 `Roo1/Roo2` 是两套武器位，`Roo3` 为布尔值，`Roo4` 为 defenseTypeInt。

原 `Units\NightElfAbilityFunc.txt` 中 `[Aroo]` 的 `Order=root`、`Unorder=unroot`，图标分别为 BTNRoot／BTNUproot。

原主函数代表原文如下；数字 rawcode 在表中逐项解码，未采用生成后 `scene.json.animationProperties` 反推原意。

```jass
set II0=CreateUnit(EO,1697657397,ET,FT,270)
set I70=CreateUnit(BO[0],1697656914,QT,UT,90)
set IZ0=CreateUnit(BO[0],1700884333,OP,BP,90)
set IX0=CreateUnit(BO[0],1700884325,ZP,VP,90)
set OI0=CreateUnit(BO[0],1700884343,JQ,KQ,270)
```

这些行在主函数的原始逻辑行 91740、91748、91759、91762、91776。原脚本还含同文的早期函数副本，场景枚举只取 `main`。全 JASS 对上述变量直接引用的动画／下令检索未命中 `SetUnitAnimation`、`SetUnitAnimationByIndex`、`AddUnitAnimationProperties` 或 Root 相关指令；此检索不声称已排除别名、间接调用与原生副作用。

原 `Units\MiscData.txt` 另提供 `[Misc] RootAngle=250`；本次核对的 `Units\MiscGame.txt` 与 `war3mapMisc.txt` 没有 RootAngle 项。Root 原生路径确实读取 `Misc.RootAngle` 并做 360 度归一化。该字段应与姿态一起核对，不能仅沿用 JASS 创建行的 90／270 来声明原机最终朝向；`0x6f063110` 从原配置读取 250 度、归一化并转为弧度，随后调用与原 `SetUnitFacing` 相同的写入函数 `0x6f474830`。这一步在 Root 检查转向选项前执行，`Aro1` 和 `Aro2` 共用该初始化路径。它确定的是扎根初始朝向，不能据此推断所有后续订单都锁定朝向。

## 原 Game.dll 的属性链

下列均为固定 DLL 的静态 VA，分析基址为 `0x6f000000`，不冒充当前 Windows ASLR 后的地址。

RTTI 将 `.?AVCAbilityRoot@@` 的 TypeDescriptor `0x6fa53678` 连接到 CompleteObjectLocator `0x6f995004` 与 vtable `0x6f88957c`。原构造代码 `0x6f06df4b` 把此 vtable 写入对象；名称 getter `0x6f028380` 返回 `CAbilityRoot`，能力代码 getter 返回 `Aroo`。

Root 的设置函数 `0x6f06beb0` 位于此 vtable 的 `+0x7c`。该函数设置对象字段后调用 `0x6f063110`。后者包含以下原指令：

```text
0x6f063198  push 0x0b
0x6f06319a  mov ecx, esi
0x6f06319c  mov [esi+0xe4], eax
0x6f0631a2  call 0x6f27b460
```

`0x6f2c7b61` 的原动画 token 注册明确把字符串 `alternate` 映射为 `11`，并把 `stand` 映射为 `4`。原 JASS API `AddUnitAnimationProperties` 绑定到 `0x6f3c6220`；它解析传入的动画词，并在参数为真时调用相同的 `0x6f27b460`，为假时调用 `0x6f27b4f0`。

`0x6f27b460` 检查单位 `+0x2d8` 的数量与 `+0x2e0` 起的动画属性列表，先去重；数量小于 6 时加入该 token 并递增数量。因此 JASS 没有显式动画行不能证明原生没有修改属性列表；该列表如何影响最终序列另行核对。

原订单表 `0x6f22a5a6` 把字符串 `root` 注册为 `0xd00c5`，下一条把 `unroot` 注册为 `0xd00c6`。Root vtable 中 `+0x308`、`+0x318` 的 getter 分别返回这两个实际订单值。订单与互斥状态分支如下：

| 订单 | 原始消费路径 | 互斥状态与效果 |
| --- | --- | --- |
| `root / 0xd00c5` | `0x6f074ae0 → 0x6f04dd40` 排内部事件 `0xd018f`；同 handler 再到 `0x6f05ac00 → vtable+0x338 → 0x6f054880 → 0x6f05aad0` | `0x6f0548ef` 处要求 `ability+0x20` 的 `0x80` 未置，随后置位；`0x6f05aafb` 压入 `11` 调 `0x6f27b460`，并排后续 stand token `4`。 |
| `unroot / 0xd00c6` | 基类 `0x6f024210 → vtable+0x334 → 0x6f0688d0 → vtable+0x33c → 0x6f054950`；再经 `vtable+0x344 → 0x6f028590` 发内部 `0xd0190`；handler 到 `0x6f071560 → 0x6f071440` | `0x6f0549bf` 要求同一 `0x80` 已置，随后清除；`0x6f071497` 压入 `11` 调 `0x6f27b4f0`，并排后续 stand token `4`。 |

订单分支给出了 Root 和 Uproot 的属性方向。用经过 HUD 确认的原机图像与同角度的原始 MDX 两态分别比对，可进一步判断 Three.js 应选择哪条序列。`0x6f028600` 是两套武器位的启停消费函数，不是动画属性函数。

| 证据文件 | REA Evidence ID | 结论范围 |
| --- | --- | --- |
| `root-rtti-native.json` | `ev_219d11ecfd330ac6bef89224c137c11c4c256531d4258268e1cafe3d651242b6` | Root 类型与 vtable |
| `root-core-fields.json` | `ev_53d09f4f852d18a7b7dd31c2c7395c8dc6ce6f12a5aca2fb6ed22bc67d33016d` | 构造中 vtable 绑定 |
| `root-initialization.json` | `ev_2043d349e77099b10b74782f84e97640e9baaf9b01df5053290fd6bde894a59a` | Root 设置入口至 `0x6f063110` |
| `root-state-consumer.json` | `ev_c69fd9c04d2a7c7c50098b903cb0ad636b2eed36f37d72a04a46687e7e3575da` | RootAngle、添加 token 11 与动画调用 |
| `animation-property-binding.json` | `ev_a15a1fd72b791836953354d9859714e2565b4996f18acbfa4bfce0ea80f7a98b` | API 注册、alternate token 11 |
| `animation-native-api.json` | `ev_691f45a59b3940d66791cad617789be731f30b650f6f6ee3c934dff779414709` | 原 AddUnitAnimationProperties 消费路径 |
| `root-alternate-tag-write.json` | `ev_0a3e00afc76418a4eb761696fe5d687bdbba7433a6a627e1eb0c967e32cb09aa` | 属性列表写入、stand token 4 |
| `root-uproot-native.json` | `ev_0b88128e9868467cb8d2e52ca36d95915a8ee0a19e17574ba21791d5f3da7059` | 反向移除 alternate |
| `root-order-state.json` | `ev_64a0990728ae9866021310e890cbbf6cb9b691f5999bb7fb7d7b7b0c085f878db6` | Root 订单 getter 与内部事件排队 |
| `root-order-transitions.json` | `ev_4f1269d6dd08534b7198d5d4e45fb39900d81a705634bf9f431f1fb44b8e0a30` | root／unroot 字符串订单与 Root 状态入口 |
| `root-order-final-state.json` | `ev_4a7b749f3cf53fc4c03ec110cbc33c2145df4ac508aa848e3f9f353a36cf7f68` | 互斥 `0x80` 及实际 root 的 token 添加 |
| `root-unroot-order-event.json` | `ev_dbb65d17cf65aff084c85f00f5de6cc818af98e5889d3b77d0bf9aa48fc1ee64` | Unroot hook 发出 `0xd0190` |

完整记录均位于 `.local/dota/validation/native-rooted-ancients/`。这些证据是原指令读出，不是执行这些函数的运行记录。

## 原 MDX 的变形端点

五套模型均从原 `War3x.mpq` 读取。摘要和所有原序列区间在 `source.json`，原字节在同目录 `models/`。

| 模型 | MDX SHA256 | 普通待机 | 名含 Alternate 的待机 |
| --- | --- | --- | --- |
| AncientProtector | `203214da044c60341dafd1d1f7f298aa4d41e7eec274e67d9caa93bd751549f7` | `Stand` | `Stand Walk Alternate` |
| AncientOfWar | `41af35f5b19b9c56bc1c6c807400a485de0f8eee0fa06f0cec48b7bf5e117b05` | `Stand - 1` | `stand alternate` |
| AncientOfLore | `25ac2ea5c6c1b22a343f90e7283d777839cf6206c51966422981d68d2b7a9fd8` | `stand` | `stand alternate` |
| AncientOfWind | `fddcfd1b90a258e1891311cff76e2b6b63acd700dd0a8892aa796b421bb58f17` | `stand` | `stand alternate` |
| AncientOfWonder | `2927e8e7c12e76938b9001a9594747fdf4b59295620982d5f64943af81070358` | `stand` | `stand alternate` |

原 MDX 的 `SND?AROO` 事件位于 Morph 区间，`SND?AUPR` 位于 Morph Alternate 区间。原 `AnimLookups.slk` 将 `AROO` 映射为 `Root`、`AUPR` 映射为 `Uproot`；原 `AnimSounds.slk` 分别引用 `Abilities\Spells\NightElf\Root\Root.wav` 与 `...\Uproot\Uproot.wav`。该判断有原表含义，不只是事件名缩写推断。

独立使用原 MDX parser、`mdx-m3-viewer` 的 Sd 插值器与 CPU 节点／矩阵组蒙皮，没有导入当前 `games/dota/web/model.mjs`。对待机、Alternate、Morph、Morph Alternate 分别采样起点、中点与结束前一毫秒，并计算可见公共 geoset 的原索引顶点 RMS。

| 模型 | Morph 起点→普通 | Morph 起点→Alternate | Morph 终点→普通 | Morph 终点→Alternate |
| --- | --- | --- | --- | --- |
| Protector | 3,535 | 25,044 | 25,319 | 1,230 |
| War | 4,821 | 29,841 | 31,216 | 4,677 |
| Lore | 2,878 | 32,503 | 32,398 | 1,439 |
| Wind | 3,072 | 34,805 | 35,574 | 1,675 |
| Wonder | 4,841 | 42,507 | 46,747 | 2,093 |

数值为整数千分之一模型单位。五套模型的 Morph 起点均接近普通待机，终点接近 Alternate；反向 Morph Alternate 的结果也保留在 [poses.json](../../../.local/dota/validation/native-rooted-ancients/poses.json)。带 Root 声音的原始变形终点最接近 Alternate，反向变形终点最接近普通待机。这与兵营及防御塔的原机轮廓一致。

以下为同尺度网格／骨骼分析图，左普通、右 Alternate，不是原机截图：

![AncientProtector 两态骨骼](../../../.local/dota/validation/native-rooted-ancients/poses/ancientprotector.png)

![AncientOfWar 两态骨骼](../../../.local/dota/validation/native-rooted-ancients/poses/ancientofwar.png)

另三模型图像位于同目录 `poses/`。每套 `*-canonical-start.json` 含普通／Alternate 的完整原索引顶点、面索引、可见 geoset、节点 ID／父级与 world matrices，统一为 `frame=sequence.begin`、`globalTimeMs=0`；可与渲染实例的 `elapsed=0 / nativeGlobalElapsedMs=0` 对照。坐标量化至 1/1000 模型单位，矩阵至 1/1,000,000。中段 `*-geometry.json` 的具体 frame／globalTimeMs 单独记录。

## 复跑与边界

```sh
python3 -B games/dota/tests/native_rooted_ancients_source_e2e.py
node .local/dota/validation/native-rooted-ancients/pose_source.mjs
```

源检查先核原图／JASS 身份，重读原能力、对象、主函数、声音表和模型，复用匹配的 REA archive range；新产物仅写 `.local/dota/validation/native-rooted-ancients/`。静态图形对照不覆盖相机 billboard、附着子模型、材质光照或原引擎序列选择的全部优先级。

独立对照覆盖五类模型的 4,676 个可见顶点，显式 Alternate 实例在起始帧的顶点与原始 MDX 相符。[蒙皮比较](../../../.local/dota/validation/native-rooted-ancients/renderer-alt-comparison.json)

## 原机画面和最终场景

原机记录保留完整 HUD。一级塔待机时铺开根部，攻击时保持这个底座并抬臂扔石。知识古树两侧的灯外张，战争古树前臂的圆木端面朝向镜头。这些特征可以在同一地块、同尺度的前后画面中分别检查。世界之树使用地图导入的独立模型，本身没有 Root 能力和 Alternate 序列。[原机关键帧](../../../.local/dota/validation/native-session/runtime-tower-keyframes-annotated.png)

场景同时保留 JASS 的创建角与 Root 的朝向。前者用于地图放置与通行模板，后者用于扎根后的战场外形。脚下的青蓝根纹来自 UnitUI 的建筑地贴，与选中圈、建筑阴影和骨骼姿态分别处理。

已在修复前和修复后的局域网试玩中分别通过正常酒馆选人、小地图定位与选中操作，记录了同地块的一级塔、知识古树、战争古树、两座基地塔和世界之树。六个对象的镜头中心、距离及地面投影前后一致。原机画面保留该次采集的光照与选中圈。[原机、旧版与修复后的同地块对照](../../../.local/dota/validation/rooted-visual-review/final/古树姿态对照.png)
