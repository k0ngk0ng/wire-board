# 数据与素材来源

## 九球对决

九球规则模块与界面来自用户提供的独立开发包。球桌、场景、球杆、球体和目标栏图标共 32 项，随包提供的清单标注为 MITNC-1.0。封面由用户提供，经确认裁切为 480 × 285。来源及内容摘要见[九球素材清单](../games/nineball/assets/sources.json)。

## 沙丘 2

《Dune II – The Battle for Arrakis》由 Westwood Studios 开发、Virgin Games 发行。本地研究依据用户提供的 Mega Drive 欧版卡带镜像。单位和建筑数值、界面图标、地形、单位图案和原版画面取自该版本。家族颜色、部分图形和对战规则经过适配。原作的名称、角色、设定与原始素材权利归各自权利人所有，项目许可证不授予这些内容的再分发权。

经典版解码卡带图块、字体和预览图，并从本地回放提取界面部件。三张地图缩略图和经典版地表、围墙、施工、废墟、选框及分层车辆来自原版图块与运行时显存。两个版本使用从卡带与显存解码的矿尘、工位灯、弹体、弹坑、烟气和爆炸图案。重制版以这些素材为参考，用 `gpt-image-2.5` 编辑建筑、单位、地形、生产面板、预览图和封面。两版使用独立的 Go 对战规则和 TypeScript 界面。末两关的地形数据由卡带读取，音乐、语音和战斗音效从原版试听菜单录制。Genesis Plus GX 仅用于本地原版对照，不随对战客户端分发。版本、提取和验收范围见[沙丘 2 开发说明](../games/dune2/README.md)。

## RuneMaster Puzzle

「符文大师」复刻 ATTOMEDIA 的初代《RuneMaster Puzzle》，iOS App Store ID 为 `470156573`。原版图像和声音从初代应用的 Android 3.5.5 发行包 `com.PolarBearTeam.RMSingle` 中提取；原包 SHA-256 为 `cddbfad0bd5d52b46faf932c795cb584d2f458a51dbddc19002562bbdfa4ad8f`。3.3.3 与 3.5.5 包中的核心图集和 45 份原音频逐字节一致。372 张派生 WebP 逐张校验完整 RGBA 与原图相同，音频保留原始 Vorbis 编码及字节。具体来源、摘要和版本边界见[资源记录](research/runemaster/media.md)、[原版规则证据](research/runemaster/original-rules.md)及游戏目录下的资源清单。

游戏规则由独立 Go 模块实现，界面使用原版符石、棋盘、动画帧和音乐／音效，通过平台公共资源与音频接口呈现，不执行原版程序。单局采用教程中 Easy I-1 的目标模式，不引入原版章节解锁或购买系统。未取得 2011 年首发安装包，不能将后期同一代发行包宣称为首发文件的逐字节副本。RuneMaster Puzzle 的名称、美术、音乐和音效归 ATTOMEDIA 及各自权利人，未发现开放许可，本项目许可证不涵盖这些第三方素材。

## 宝可梦：巡径守卫

「宝可梦：巡径守卫」的规则事实与图形、音频素材参考 PokéPath TD v1.7.3，网页为 <https://pokepathtd.org/>，实际游戏来源为 <https://pokepath-game.pages.dev/>。平台使用自行编写的 Go 规则与原生 React／Canvas 界面，不嵌入原网页、不执行上游游戏程序。上游素材署名包括 KHYDRA、Nox、Raguto、Noelle、Innerthunder，以及 PMD Collab、PokéSprite、BDRAGON1727、Kiranshastry、Freepik、Media Factory、Sokudo 等贡献者；逐文件来源、摘要与派生处理见 `games/pokepath/assets/manifest.json`。宝可梦角色及相关素材归各自权利人所有；不将源站可访问推断为额外授权或开源许可。

## 游戏规则数据

- Splendor 90 张发展卡及 10 位贵族数据，取自 [filipmlynarski/splendor-ai](https://github.com/filipmlynarski/splendor-ai) 的 `environment/cards.csv` 和 `environment/nobles.csv`。来源许可证：MIT，完整文本见 [splendor-data-LICENSE](splendor-data-LICENSE)。本项目仅使用 CSV 数据，自行实现 Go 规则引擎。
- Ticket to Ride 美国版城市坐标、路线与目的地数据，取自 [Rob217/TicketToRideAnalysis](https://github.com/Rob217/TicketToRideAnalysis) 的 `data/USA/city_locations.json`、`routes.csv`、`tickets.csv`。来源许可证：MIT，完整文本见 [rail-data-LICENSE](rail-data-LICENSE)。规则数据整合为 `internal/game/rail_data.json`；显示坐标与路段几何按 BGA 美国标准底图重新对齐。
- CATAN 基础版规则由本项目自行实现；地图拓扑、随机地形、数字与港口由 Go 生成，不连接外部游戏服务。
- Carcassonne 基础版的 72 张地块数量与规则参照 [WikiCarpedia](https://wikicarpedia.com/car/Base_game) 和 [BGA 帮助](https://en.doc.boardgamearena.com/Gamehelpcarcassonne)。Go 地块拓扑、区域连接、农民与计分由本项目自行实现。
- 数据下载日期：2026-10-02。原作者许可证的适用范围以原始文本为准。

## 视觉和声音

反恐精英使用固定第三方归档中的 GoldSrc 原图、贴图和模型，经离线转换供独立网页规则使用。新增 `de_dust`、`cs_italy`、`de_nuke`、`fy_pool_day`、`awp_india`、`cs_mansion` 的逐文件来源与摘要见 `games/cs16/assets/community-sources.json`。Valve 及地图作者保留原有权利，项目许可证不涵盖这些第三方素材。原始文件与客户端载荷不进入 Git 或正式服务器镜像。

- 界面、大厅封面和未配置外部素材时的替代图案由本项目 SVG/CSS 实现，资源颜色对应基础版桌游含义。
- 可选外部美术来自 Board Game Arena 的 Splendor（发展卡、贵族、筹码）、Ticket to Ride（列车牌、目的地、美国地图）及 CATAN（地形、资源卡、发展卡、港口与棋子）资源。目的地卡裁切后叠加中文名称和基础版分值；美术不包含在代码仓库、Release 或镜像中，由部署者上传到独立素材目录。
- 图标来自 Lucide，ISC License（通过 npm 依赖安装，许可保存在该依赖包中）。
- 提示音通过 Web Audio 本地合成，无外部声音资源。
- 启用 `ASSETS_BASE_URL` 后，图片从所配置的素材服务器加载；游戏运行不请求 BGA。

Splendor / 璀璨宝石、Ticket to Ride / 铁路环游、CATAN / 卡坦岛及 Board Game Arena 的名称、商标和商业美术归各自权利人。本项目是独立的私人联机实现，不代表这些产品的官方服务。本项目的许可证不涵盖上述商业美术。

CATAN 素材参考 BGA 当前第六版视觉资源（2026-10-03），按地形、卡片和透明棋子裁切为 36 个 WebP，约 258 KiB。仅存于独立素材服务器。

Carcassonne / 卡卡颂的名称、商标和商业美术归各自权利人。可选地块与随从美术参考 BGA 第二版图集（2026-10-03），裁切为 72 张地块和 5 色随从，共 77 个 WebP（约 1.74 MiB），只存于独立素材服务器，不包含在仓库、Release 或镜像中。基础版不包含修道院长，图中的花园、牲畜等装饰没有额外规则。

三国杀经典武将画像和牌面参考 [Mogara/QSanguosha-v2](https://github.com/Mogara/QSanguosha-v2)，固定提交 `e8768851bd8054db9fd1b63cd6f1feca813590d7` 的 `image/fullskin/generals/full/`（优先怀旧 `nos_`）和 `image/big-card/`。共 25 张画像、32 种牌图，经 WebP 转换后只存于独立素材服务。图片的原有美术权利不因该参考项目的代码许可而改变。本项目独立实现 Go 规则引擎，没有复制该项目的 C++/Lua 引擎源码。经典版规则和卡牌表交叉参考游卡官方卡牌介绍及标准版卡表；详见 [三国杀实现说明](sanguosha.md)。

铁路欧洲、印度、瑞士、北欧和传奇亚洲地图的城市/路线/任务事实与几何坐标，参照 [thoun/tickettoride](https://github.com/thoun/tickettoride) 固定提交 `d0fad9d18f0d92152d443dcff26de221897a5047` 的 `modules/maps/`。本项目仅整理桌游组件事实，Go 支付、隧道、图连通、车站借路、计分与电脑策略均自行实现；没有复制 PHP 游戏逻辑。该参考实现的 `LICENCE_BGA` 是面向 BGA 的限制性许可，不将其视为通用开源代码许可。

这五张地图及对应目的地、欧洲车站的商业美术亦以同一参考提交的 `img/` 为来源；裁切、去除城市标签并转换为 WebP 后，仅存放于部署者的外部素材服务。黑色车站从原紫色棋子调色以匹配现有玩家色。原始商业美术权利仍归各自权利人，不包含在本仓库许可范围内。

三国杀身份局扩展继续使用相同固定版本的画像与卡图，军争、风火林山、神将和界限突破的来源与SHA-256见各 `sanguosha-*-assets.json`。基础国战的规则与美术参考独立项目 [Mogara/QSanguosha-For-Hegemony](https://github.com/Mogara/QSanguosha-For-Hegemony/tree/c787f870ac8f30084800c08782c89ba4ca32b039)，固定提交 `c787f870ac8f30084800c08782c89ba4ca32b039`。60张武将画像、1张暗将背面和6种专用牌图的来源见 [国战素材清单](sanguosha-hegemony-assets.json)，转换为WebP后仅存于独立素材服务；规则引擎独立以Go实现。

施工主图像另使用 [bwmapgfx](https://github.com/msikma/bwmapgfx/tree/997130ec718841ef74e0aafe29a193aa66bec975) 的公开明文 GRP，以及 [raydogg779/StarCraft](https://github.com/raydogg779/StarCraft/tree/e226434577e28b4f051c55f084f6f624a9e8de98) 的已解码建筑复合 PNG。固定来源、逐文件 SHA-256、裁切与队色处理见 `games/starcraft/build/construction-inputs.json`。复合 PNG 存在量化和锚点差异，主图像阶段复现不代表原版完整子图像、阴影或时间线等价；这些素材仍属于原权利人。

顶部资源图案取同一固定仓库的 `img/Menu/Thingy.png`，数字与MENU文字由已授权的1.16.1实机截图裁切。源图、实机来源摘要、裁切范围及调色边界见[顶部资源栏](research/starcraft/top-hud.md)和 `games/starcraft/build/resource-inputs.json`；没有补画缺失字形，素材仍归原权利人。

## DotA

经典 DotA 6.83d 的地图和 Warcraft III 原版素材归各自权利人所有。研究使用的版本、来源与摘要见[取证记录](../games/dota/research/evidence.json)。旧桌游曾使用 iCCup 的英雄和物品图标，历史来源可从提交 `ee269bd7` 的 `docs/research/dota1/retired-sources.json` 查询。

璀璨宝石新版贸易站及 CATAN Helpers 人物图取自官方规则书，固定来源与哈希见 `board-expansion-rule-sources.json`。CATAN 五至六人扩充的紫、绿建筑棋子沿用既有蓝色原图的轮廓、阴影与透明通道，仅调整着色区域；转换脚本不包含部署地址。上述美术仅存于独立素材服务。

## 街霸方块

街霸方块已退役，当前程序不再包含其游戏实现和素材。历史素材来自用户提供的 Super Puzzle Fighter II Turbo（Europe 960529, CPS2）提取结果；版权归 Capcom 及各自权利人。来源摘要与原提交定位见[退役来源记录](research/retired-games/sources.json)，已发布对象和原授权限制保留。

## 坦克大战

坦克大战使用用户提供的 `Battle City (J).nes`（24,592 bytes，SHA-256 `a869aead5b6957fc62002ff9636e048cc34baf0100d629b07dc51aa18f220c0c`，mapper 0 NROM-128）。派生图像、音乐和音效只上传到 `bga/v20261002-1/battlecity/v1/`，不提交 Git、Release 或镜像；来源 ROM/归档摘要、生成器 SHA-256、逐文件字节数和摘要记录在 `games/battlecity/assets/sources.json` 与 `manifest.json`。项目不声明这些商业素材的再分发许可，部署者需自行确认授权。封面是 `games/battlecity/web/Cover.tsx` 中的原创 SVG，不使用原版标题画面、盒装封面、Namco Logo 或大段标题字。Battle City 及其名称、商标和商业美术归 Namco 及各自权利人；本项目是独立的私人联机实现，不代表官方服务。

## 疯狂坦克

疯狂坦克使用官方《Fortress 2 BLUE》网页客户端公开资源包中的原版坦克、地图、炮弹、爆炸与音乐，经用户明确授权仅在本私有平台使用；原始媒体不提交 Git，而由 OSS 不可变目录 `bga/v20261002-1/fortressblue/v2/` 发布并提供同源回退。版权归 CCR / 原权利方所有，不再对外分发。封面仍为 wire-board contributors 原创 SVG。来源、解码方法、许可说明与逐文件 SHA-256 见 `games/fortressblue/assets/README.md`、`sources.json` 和 `manifest.json`。

## 仙剑奇侠传 98 柔情篇

服务端规则核心基于 [SDLPAL](https://github.com/sdlpal/sdlpal)，固定上游源码、许可证和逐文件摘要见 `games/pal/native/upstream-manifest.json`；本项目的适配与构建源码保存在 `games/pal/native/` 和 `games/pal/build/`。SDLPAL 使用 GPL-3.0，完整许可见 `games/pal/native/upstream/LICENSE`；应用包同时保留 `docs/LICENSE.SDLPAL`，运行镜像保留于 `/usr/local/share/licenses/wire-board/`。YJ2 解压移植的声明另见 `games/pal/resources/LICENSE.SDLPAL`。

原版 98 游戏数据与媒体的来源、固定版本和摘要分别见 `games/pal/assets/source-manifest.json` 与 `media-source-manifest.json`；图像、音频、影片和字体的派生对象按独立发布清单从 OSS/CDN 加载。服务端分发包仅含经过剥离验证的计算规则、文本和规则核心。原版商业内容的权利归原权利人，不因 SDLPAL 的代码许可而改变。

浏览器本地规则使用 [fflate 0.8.3](https://github.com/101arrowz/fflate) 解压网络检查点及原版规则数据，采用 MIT 许可证。完整文本见 [LICENSE.fflate](LICENSE.fflate)，前端公开资源同时保留该许可。

## 红色警戒

《红色警戒》的完整规则核心基于 [Vanilla Conquer](https://github.com/TheAssemblyArmada/Vanilla-Conquer/tree/9103a8e5aa9189ac222b74b5e439d0ae2c4fc39a) 固定提交 `9103a8e5aa9189ac222b74b5e439d0ae2c4fc39a`，采用 GPLv3 及 Electronic Arts 附加条款。完整许可见 `games/redalert/native/LICENSE.upstream`，应用包保留 `docs/LICENSE.REDALERT`，镜像保留于 `/usr/local/share/licenses/wire-board/`。原生适配、兼容处理与构建工具位于 `games/redalert/native/` 和 `build/`；对应源码随 Release 的 `redalert-source.zip` 提供，包含完整固定上游、原始法律声明和实际构建适配。

原版侧栏、位图字体、单位、美术、固定地图与 311 段音效按独立清单提供。封面采用 [原版 Windows 数字封面](https://upload.wikimedia.org/wikipedia/en/7/71/Cncra-win-cover.jpg)，居中裁切、两侧同图延伸，处理后 SHA-256 为 `f3fd83ad5d19428b84bc380e7f41e2f13da41f19ed7eaa942e834eace4e780cc`。媒体身份见 `games/redalert/build/runtime-manifest.json`，完整本地原稿及处理记录保存在 `.local/redalert/`。原版媒体与商标归 EA／原权利人，代码开放许可不包含这些媒体的重新授权。客户端媒体不进入 Git、服务器包或镜像；服务端规则 ZIP 只含计算所需规则和无像素元数据。

## 星际争霸：母巢之战

开发对照使用《星际争霸：母巢之战》1.16.1 Expansion 样本，原版程序、图像、声音、地图与商标归 Blizzard Entertainment 及各自权利人。样本来源和摘要见[可行性研究](research/starcraft/feasibility.md)，地图身份与开发期读取说明见[多人证据](research/starcraft/multiplayer.md)。项目原创代码的许可不改变这些第三方内容的权利；原版样本只保存在忽略目录，派生媒体经项目资源清单发布到独立素材服务，不提交原始样本正文。

开发期读取 Hunters 压缩成员使用 [StormLib](https://github.com/ladislav-zezula/StormLib/tree/86f9b99ffe4d3417dad16d00541cf6f2e3d7bf79)，固定提交 `86f9b99ffe4d3417dad16d00541cf6f2e3d7bf79`，MIT 许可，Copyright (c) 1999–2013 Ladislav Zezula。原始 LICENSE 随本地工具源码保留；该库不进入浏览器运行时、应用服务器或镜像。原图经 `gpt-image-2.5` 编辑的试样与处理记录见[素材增强证据](research/starcraft/enhanced-art.md)，保留原素材来源说明。

新增 BGH 与 Lost Temple（iCCup 2.4）的公开录像及明文地形来源见[经典地图证据](research/starcraft/classic-maps.md)。研究期使用固定提交的 [screp](https://github.com/icza/screp/tree/d9a53e8cb23268d82b14797ff193c4119c05fab9) 做录像压缩解码，代码采用 Apache-2.0，原始许可证随本地证据保留，该工具不进入发布运行时。公开的 bwmapgfx 图形与 scmapanalyzer 派生地形数据仍保留 Blizzard 原始素材权利，不因存放于软件仓库而视为获得软件代码的许可。项目仓库仅保存编译器、来源及摘要清单，素材正文保留在忽略目录。

施工主图像另使用 [bwmapgfx](https://github.com/msikma/bwmapgfx/tree/997130ec718841ef74e0aafe29a193aa66bec975) 的公开明文 GRP，以及 [raydogg779/StarCraft](https://github.com/raydogg779/StarCraft/tree/e226434577e28b4f051c55f084f6f624a9e8de98) 的已解码建筑复合 PNG。固定来源、逐文件 SHA-256、裁切与队色处理见 `games/starcraft/build/construction-inputs.json`。复合 PNG 存在量化和锚点差异，主图像阶段复现不代表原版完整子图像、阴影或时间线等价；这些素材仍属于原权利人。

顶部资源图案取同一固定仓库的 `img/Menu/Thingy.png`，数字与MENU文字由已授权的1.16.1实机截图裁切。源图、实机来源摘要、裁切范围及调色边界见[顶部资源栏](research/starcraft/top-hud.md)和 `games/starcraft/build/resource-inputs.json`；没有补画缺失字形，素材仍归原权利人。

经典光标另取自 [PinkySmile/MixRTS-StarcraftBroodwar](https://github.com/PinkySmile/MixRTS-StarcraftBroodwar/tree/0da66718cbcffa7409112328d2b5cb35529a0111) 的普通索引 PNG 与光标清单，仅裁去透明边缘并保留热点、颜色和帧顺序。固定文件摘要见 `games/starcraft/build/cursor-inputs.json`；这些素材不适用项目原创代码许可，权利仍属于原权利人。

## DotA 的网页模型解析

DotA 使用 Three.js 0.180.0 绘制 3D 场景，使用 MIT 许可的 mdx-m3-viewer 5.12.0 中的 MDX、W3E、DOO、MPQ 场景容器和 BLP 格式解析模块，以及 tga-js 1.1.1 的 TGA 解码。局域网 HTTP 的资源摘要通过 MIT 许可的 @noble/hashes 2.0.1 校验。原始安装包与地图的文件提取通过 REA 执行。MPQ 压缩解码的移植来源见 DotA 的 [codec 说明](../games/dota/build/codec-license.md)。依赖版本固定在前端锁文件，原版美术和游戏数据的权利归各自权利人。[Three.js](https://github.com/mrdoob/three.js) · [mdx-m3-viewer](https://github.com/flowtsohg/mdx-m3-viewer) · [tga-js](https://github.com/vthibault/tga.js)
