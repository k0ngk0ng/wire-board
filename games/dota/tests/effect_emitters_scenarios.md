# 原版 MDX 粒子与带状特效验收

只实现 `web/effect-emitters.mjs` 的独立渲染器，不调整游戏发射、飞行、命中和实例池生命周期。输入使用本地已经认证的原始 MDX、BLP 和骨骼姿态，不生成替代图片。

- 读取 ParticleEmitter2 的 KP2S、KP2R、KP2L、KP2G、KP2E、KP2N、KP2W、KP2V，支持普通与全局序列、步进、线性、Hermite 和 Bezier。
- KP2E 的 Squirt 在跨过原始关键帧时突发一次，不能每帧重复；跨多个关键帧和切换序列不能漏发或沿用旧序列状态。
- 原始颜色、三段透明度、缩放、TimeMiddle、头尾模式、贴图网格与出生／衰减帧区间分别核对。
- 世界空间粒子在实例移动后留在原处；ModelSpace 粒子跟随骨骼。release 后冻结必要变换，停止新发射，已生粒子与 Ribbon 按原寿命结束，不能因实例入池而瞬移。
- Ribbon 使用真实 KRHA、KRHB、KRAL、KRCO、KRTX、KRVS 和材质，保留上下边、连接链、重力、贴图槽及原版混合方式。
- 相同材质的多个实例实际合并 WebGL 绘制；验收记录真实 draw calls、活跃粒子、头尾面片、带状段和释放后归零。

隔离失败场景先覆盖：缺失纹理、没有发射器、可见性为零、无有效关键帧、全局序列边界、零时长更新、较大帧间隔、重复 bind/release、实例复用、寿命边界、容量上限和无效数值。不得回源补图或以示意图代替原图。

像素与帧回归采用真实 RifleImpact、FlyingMachineImpact、StormBoltMissile、CannonTowerMissile、GlaiveMissile、VolcanoMissile 和 ArcaneSanctum。为独立验明 ModelSpace 与动态通道，测试只选择原模型中的指定发射器，字段和值不改动。实际 WebGL 帧、像素摘要与原资源摘要保存在 `.local/dota/validation/effect-emitters/`。

二进制字段解释同时对照当前锁定的 `mdx-m3-viewer` 5.12.0 解析器及其 particle2、ribbon 和 geometryemitter 实现；不引入该查看器的粒子质量倍率推测。
