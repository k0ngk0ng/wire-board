# 初代 RuneMaster Puzzle 素材复原

本次依据 ATTOMEDIA 的初代《RuneMaster Puzzle》资源，未采用《RuneMaster II》或 2020 年另一开发者的《Runemaster classic》。原包来自公开下载镜像，未执行原生程序，未修改或绕过加密与访问控制。包内美术和音频为普通 ZIP 成员。

## 实现前失败场景

- 图集旋转帧没有恢复方向，导致石块或道具侧置。
- 依据文件名猜测颜色，把紫色十字 `nautiz` 与绿色 S 形 `eiwaz` 对调，导致石块、常驻光纹、冰冻和碎片颜色不一致。
- 忽略透明边距和原始画布尺寸，导致符石、选中框和发光动画中心错位。
- 裁切范围越界、负坐标、旋转尺寸不匹配，产生静默截断或透明补边。
- 同名素材来自不同图集而被无提示覆盖。
- 输出路径逃离工作区或临时文件被写到系统目录。
- 无损 WebP 编码后像素、透明度、尺寸发生变化。
- 元数据大小、摘要、MIME 与实际文件不一致。
- 再次生成不能得到相同正文和清单。
- 将压缩后的 OGG 音频再做有损转码，损害原版声音。
- 把未核实的镜像来源或发行版本声明为官方授权或最初发行版本。
- 位图字体的字形坐标超出原图、遗漏负字距或基线偏移，导致文字裁切和排版失真。
- 字体缺少必须字段、字符 ID 重复、记录数量不符或多页字体被当作单页处理。
- 生成字体几何元数据时修改已经验证、发布的原始字形图片。

## 来源与边界

下载入口为 <https://www.ddooo.com/softdown/56716.htm>，下载 API 为 <https://api.ddooo.com/down/56716>。页面标注包名 `com.PolarBearTeam.RMSingle`、版本 `3.5.5` 和 MD5 `ABFF8D1C44B2CF57ED708C8AA243DE72`，取得包的 MD5 与标注一致。原包保存在仓库忽略目录 `.local/runemaster/research/original-runemaster-3.5.5.apk`。同内容亦由 3322、当快镜像提供，未将这些镜像标为官方源。

包内 `image1-hd.png` 与 `image2-hd.png` 保留早期初代的符石、发光帧和拟物界面。`puzzle_ui_*.png` 属于同一初代应用后期界面。运行时优先采用前者，以对应早期原作观感。镜像发行版本不是 2011 年首发安装包，原始规则和视觉细节仍需与当年的截图或录像对照。

另从 <https://www.itmop.com/downinfo/298912.html> 取得页面标为 `3.3.3` 的初代包，SHA-256 为 `ead0fa3bf15536ae1a0b0806d6258e4dc7fd7c0e066d3351ddb36f3d2002b22a`。将两个图集的 PNG／PLIST 和全部 45 份 OGG 与 `3.5.5` 比对，49 份文件全部字节相同，证据保存在 `.local/runemaster/research/version-media-comparison.json`。这些资源跨两个初代发行版本原样保留。2014 年的 `1.5.2` 镜像入口仍可访问，但普通下载返回 403，未获取该包，因此不能据此声称获得了 2011 年首发资源。

石块整图为 `kenaz`（红）、`laguz`（蓝）、`eiwaz`（绿）、`nautiz`（紫）、`daguz`（黄）。`eiwaz` 是绿色 S 形，`nautiz` 是紫色十字；此前记录把这两个名称对调，导致普通符石与常驻光纹、冰冻及碎片颜色不一致。原生 `PuzzleLayer::updateCellImageDefault` 在 `0x26eed4` 读取 `0x5bb7b8` 的五项分支表，颜色编号 0～4 的贴图依次是 `daguz.png`、`laguz.png`、`eiwaz.png`、`kenaz.png`、`nautiz.png`，与原图像素和形状一致。

常驻光纹按黄、蓝、绿、红、紫分别使用 `yellow`、`blue`、`green`、`red`、`magenta` 的 `_01` 到 `_05` 静态透明图，编号对应剩余交换寿命。`updateBoard_WithSpirit` 在 `0x2730d0` 到 `0x2730f4` 将寿命上限限制为 5，再计算 `颜色编号 × 5 + 寿命 − 1`。这些图不是碎片；每个整石的 11 帧 `_e_001` 到 `_e_011` 才是爆碎序列。碎片依次为 `y_1..5`、`b_1..5`、`g_1..5`、`r_1..5`、`m_1..5`，冰冻整石依次为 `ice_05`、`ice_02`、`ice_01`、`ice_03`、`ice_04`，后者由 `updateCellImageIce` 的 `0x26efdc` 和 `0x5bb7cc` 分支表交叉确认。

本次纠正对全部五色的原图、五档光纹、冰冻、爆碎首帧和五块碎片恢复完整透明画布，并逐像素核对 65 张已发布 WebP，全部等于原图。证据为 `.local/runemaster/refinement/reference-colors/palette.json`、`source-families.png` 和 `palette-comparison.png`。`tests/spirit-sprites.test.mjs` 固定原生颜色索引和源图已核验的不可变摘要，先记录绿／紫两项失败，再修正映射；每色覆盖全部光纹寿命、11 帧爆碎及五块碎片，避免只按当前实现的数组互相比较。

纹理以 TexturePacker 格式 3 的 `textureRect` 裁切。`textureRotated` 帧按存储方向反转，按 `spriteColorRect` 位置恢复到 `spriteSourceSize` 完整透明画布。WebP 使用 lossless 和 exact，重新解码后比较完整 RGBA 字节。字体和源图集坐标仅作为研究记录保留。

音频保留包内 OGG Vorbis 字节，不再进行有损转码。音乐为 `Music_01`、`Music_02`、`Music_03`。操作、消除、连锁和多重消除分别有 `wavRuneSelect`、`wavRuneChange`、`wavRuneDrop`、`wavMatched`、`wavCombo_01` 至 `wavCombo_07`、`wavCross_01` 至 `wavCross_06` 等独立原声。

## 重复验证

先运行 `python -B games/runemaster/tests/test_media.py`。这里的 Python 需要 Pillow，依赖锁定位于 `games/runemaster/build/requirements.txt`，WebP 编码使用系统已有的 `cwebp`。准备原图后运行 `python -B games/runemaster/build/prepare_media.py`，验证所有输出 RGBA 与重建画布相同。可指定 `--source`、`--output`、`--manifest` 以在 `.local/runemaster/` 内复现。本次使用 Pillow 12.3.0。

如需独立 Python 环境，在仓库内创建 `.local/runemaster/tools/venv`，并把 pip 缓存指定到 `.local/runemaster/tools/pip-cache`。测试与生成都通过该环境的 `bin/python -B` 执行，不能使用系统默认临时目录安装依赖。

运行产物为 `games/runemaster/assets/public/runemaster/images/` 下的无损 WebP。`games/runemaster/assets/media-manifest.json` 只含资源路径、摘要、大小、类型和尺寸，不含正文。素材版权归原权利人，沿用仓库第三方声明，不推定开放许可。

## 原版位图字体

`games/runemaster/assets/fonts.json` 保存七份原版 BMFont 的几何元数据，包含 Spirit 数字、Match 文字和五种颜色的积分数字。每份字体记录原 FNT 的 SHA-256、已有字形图片 ID、行高、原图尺寸、字形边界、偏移、步进及完整字距。元数据不含像素正文，原 FNT 仍保留在忽略目录。

单独执行 `python -B games/runemaster/build/prepare_media.py --fonts-only` 可重建字体元数据，不会写入已验证的 372 份图像。七份字体共 155 个字形。Spirit 数字原始行高为 47，但数字位图高度为 66，呈现时应按字形实际高度扩展文字边界，不能把位图挤压进行高。
