# DotA

当前试玩已注册经典 DotA 6.83d 的 112 套英雄技能。双方可补刀、反补、获取经验、升级，在原版商店购买和合成装备，推进三路兵线并摧毁敌方遗迹。平台支持二至十个席位，独立试玩支持单人对电脑和双人对战。特殊技能联动与完整装备效果仍在验证，具体范围见[全英雄复刻进度](research/hero-progress.md)。

平台新局从 `6.83d-match-61` 起由房主浏览器执行战斗和电脑决策。其他玩家用开局种子和已确认的操作重演。平台保留加载门槛、席位权限、中继、重连和结算，旧协议房间保留原有计算路径。主机停止确认超过 2.5 秒后，已同步且在线的真人可接替。只有一位真人时，断开后可在关房前重连。全体真人连续 10 分钟没有操作时自动关房，不生成续玩存档。电脑、托管和普通帧确认不会延长时限。房间管理权限和英雄控制权保持不变。详见[主机与中继验收](tests/browser_host_scenarios.md)和[十席连续操作验收](tests/host_pressure_scenarios.md)。

点选或框选商店查看原图物品和配方。河道两侧的隐藏商店分别对应独立的交易目标。技能或物品等待选目标时，原格显示取消图标。己方基地与中立商店可交易。回城卷轴消耗一张和 75 魔法，和飞鞋共享 65 秒冷却。选点时右键点小地图可切换镜头并保留准星，左键确认落点。抵达时避开建筑和其他占位。末张消耗后立即清空格子，剩余卷轴与新买的卷轴仍受共享冷却限制。泉水复活播放原版动画。控制器设置可直接点按物品格与技能格改键。剩余点数可用时，加点后能继续选择技能。

局域网试玩使用单独打包的规则与资源，源码修改不影响已启动的版本。本次局域网试玩版本 `6.83d-match-59` 的规则摘要、浏览器截图及验收结果保存在 `.local/dota/validation/roster-112-59/`。

`6.83d-match-60` 更新了火枪手的榴霰弹、补弹节拍和地面视野。选点后立刻获得视野，经过 0.8 秒开始造成范围伤害。在线对局结算时，与胜负结果同时到达的操作依旧按顺序重放。可用[双浏览器实战](tests/platform_duel_scenarios.md)检查断线重连、施法和结算。

电脑对手参考用户提供的 DotA v6.83dAI PMV 1.42 EN 地图，按可见信息估算双方战力，等友军在塔下承伤才推进。房主只发送普通操作。药膏、净化药水和魔瓶使用原版状态模型。狂战斧命中分裂、攻击被动和装备光环的验证范围见[装备对局](tests/attack_passives_scenarios.md)。另见[电脑与转火](tests/feedback_scenarios.md)和[指向操作与隐藏商店](tests/interface_targeting_scenarios.md)。

英雄和装备的暴击伤害按原版显示在攻击者头顶，取护甲减免前的整数并加感叹号。窒息之刃沿用脚本中的目标飘字。详见[暴击与战斗飘字](tests/critical_text_scenarios.md)。

## 试玩

打开独立试玩首页，在加载图下方选择准备时间和选人模式。可选全阵营选择（AP）、阵营选择、全随机（AR）或三选一（SD）。四种模式都可以勾选简单模式（EM）。选择「单人练习」或「双人对战」，再点近卫或天灾入场。双人对战请在选边前复制邀请链接，另一位玩家打开链接后即可选择空位。进入地图后模式、准备时间和阵营锁定，刷新恢复本局。要换模式，请重新打开首页。

在平台上创建 DotA 房间，房主在等待区设置选人模式、准备时间和 EM。近卫和天灾每方最多五人，新玩家默认进入真人较少的一方，人数相同时优先近卫。开局前点击另一方空位可以换边，电脑自动补位。两边都有人且全员准备后，由房主开始游戏。平台创建列表和等待房间共用原版加载图的等比例裁切封面。

在平台的「控制器设置」中选择 DotA，可分别设置六个物品格、四个主技能和两个附加技能的主键和替代键。配置跟随账号，保存后在当前房间生效。技能格显示「英雄原键」时按所选英雄的原始学习键和施放键操作。例如 Sven 的风暴之锤用 T，火枪的榴霰弹用 R。希望统一使用 Q、W、E、R 时，把它们依次绑定到四个主技能即可。未改的格位沿用各自默认操作。

清空物品键会解除该格键盘绑定，清空技能键会恢复英雄原键。「恢复默认键位」会重置整个方案。主技能改键也用于学习和同格后续技能，附加技能按当前面板位置排列。独立试玩不登录平台，使用默认按键。

独立试玩点左上角全屏按钮，平台房间用全屏按钮或 F11。横向全屏时战场向两侧展开，地图、头像和图标保持原比例。小地图与头像靠左，背包和命令栏靠右，昼夜时钟和单位信息居中。地图边缘会把新增视野留给地图内侧。退出全屏时恢复原窗口比例，英雄选择、技能和当前对局不变。

鼠标停在酒馆、商店、物品或命令图标上可以看说明。改键后，技能和物品会提示当前主键与替代键。在学习菜单里查看下一级的要求，回到命令栏查看当前等级的效果和耗魔。英文地图的技能与物品保留英文，移动、攻击等基础指令使用中文安装包的原文。

左上头像下方的生命与魔法条一直对应自己的英雄。存活且有技能点时，头像边框发光，右下角显示尚未分配的点数。点数用完或英雄阵亡后，发光和数字消失。选中其他单位后，中下面板跟随选择变化。英雄经验条按当前等级计算。攻击、护甲和属性的加成用绿色标出，减益用红色标出。将鼠标移到状态图标上可查看说明。视野内的其他英雄会显示物品、剩余次数和说明。你无法使用或移动他们的物品，也看不到他们的物品冷却。失去视野后，物品栏和说明会一起关闭。

| 操作 | 桌面 | 触屏 |
| --- | --- | --- |
| 选人 | AP 可选全部酒馆，阵营选择限本方英雄。SD 点三个候选头像中的一个，AR 自动分配 | 相同 |
| 选择单位 | 左键选择，左键拖动框选自己的可控单位，Shift 追加或移除选择 | 轻点单位 |
| 编队和队列 | Ctrl 加顶排数字保存编队，数字召回并切换镜头；按住 Shift 下令保留当前操作并排队 | 使用所选单位的原命令按钮 |
| 学习技能 | 按 O 或点命令面板的红十字，再点技能。终极技能在 6、11、16 级可学 | 点红十字，再点技能 |
| 行走和攻击 | 右键地面行走，右键敌人攻击。按 A 再点地面可沿途攻击；按 S 停止 | 轻点空地行走，轻点敌人攻击。点攻击命令再点地面可沿途攻击 |
| 施法 | 点已学的技能或按技能快捷键，再选择单位或地面。战吼和神之力量无需选目标 | 点技能图标，按需要选目标 |
| 使用物品 | 小键盘左列从上到下为 7、4、1，右列为 8、5、2。顶排数字用于编队 | 点物品格，再按需要选目标 |
| 整理背包 | 右键点物品拿起，左键点目标格位、地面、友方单位或商店。右键或 Esc 取消。按住 Shift 可把放下、交付或回售排到队尾 | 长按物品 450 毫秒后拖放，或松手再点目标 |
| 购物 | 在商人附近选中商人，点命令栏中的商品。选中商人时点击背包物品可出售 | 相同 |
| 买活和防御符文 | 选中泉水附近自己的能量环，阵亡后按 R 买活，按 F 使用全队共享的防御符文 | 点能量环，再点对应图标 |
| 镜头 | 全屏时鼠标靠近屏幕边缘连续移屏，移开即停。也可使用方向键，滚轮缩放。F1、英雄头像或中下方头像定位单位，小地图可连续定位或下令 | 单指拖动、双指缩放，轻点小地图定位，点英雄头像返回 |
| 新一局 | 一方遗迹被摧毁后，独立试玩点「再来一局」沿用本局设置。平台可返回等待房间 | 相同 |

放下物品的距离是 100，拾取、交付和回售距离是 150。单位会自动走近再执行。地上的物品可在满包时叠加或参与合成，直接交付则要求接收方留有空位。临时禁丢的物品可作为来源换到空格。另一名玩家持有的装备采用原图的代持形态，允许的能力和属性由物编决定。

准备时间默认 1 分钟，从进图开始计时。还可选 30 秒、1 分 30 秒、2 分钟、3 分钟或原版时长。全员共用右上角倒计时，提前选完不跳过，重连按原时间继续，重开按房间设置重新计时。AP 和阵营选择的酒馆在第 15 秒解锁，SD 可直接三选一，AR 按原席位每半秒处理一个位置。每方平分 4375 金，AP 和 SD 手选扣 250 金，阵营选择手选净扣 75 金，AR 不扣。AP 保留开局前 76 秒的免扣期，之后仅在剩余 74 秒到 1 秒之间每秒对尚未选人的玩家扣 1 金。

英雄入场即可行动。多人房间在选人、正常复活和买活时优先使用本方泉水中心。中心已占用时，新入场的英雄会站到附近的空位，已有英雄保持原位。不朽之守护仍在死亡点复活。倒计时归零时，第一波兵从双方高地同时出发。选择原版时长时，AP、阵营选择、AR、SD 分别在进图后 151、106、91、121 秒出兵。每路 3 个近战、1 个远程，之后每 30 秒刷新，第七波及其倍数加入攻城车。先拆同路外塔和高地塔，再拆敌方两座基地塔，即可攻击遗迹。摧毁兵营会加强对应兵线。阵亡的英雄按等级在泉水复活。

首波出兵时河道放置两枚赏金神符，此后每两分钟刷新一枚赏金和一枚其他神符。魔瓶可以装符，信使可独立选中并交接物品。技能、物品、召唤物、能量环和酒馆的冷却遮罩逐步转开，恢复时直接消失。装备和神符行为见 `tests/*_items_scenarios.md`。

肉山出生和重生后主动寻找 150 范围内的目标。请进巢穴附近攻击，站在原图限定的攻击区外会停止普通攻击。肉山追到 600 的守卫距离附近会掉头回巢，地图另有独立的越界检查。

肉山每 15 秒可抵挡一次符合条件的指向法术。普攻重击的标称概率为 15%，额外伤害为 50，眩晕 1.65 秒。重踏范围为 350，造成 70 至 350 点基础伤害，降低移动和攻击速度。普通英雄持续 2 秒，普通小兵持续 4 秒。首波出兵后每 5 分钟提升一次生命、攻击和护甲，重踏的等级按地图时间计算。

### 个人金币和军团金币

选中本方小兵、防御塔或兵营时，面板右栏显示所属军团的余额。顶栏仍显示自己的钱。小兵或防御塔击杀敌兵所得的赏金记入所属军团。团队建筑奖另算，阵亡的队友也能收到。每座塔按级别给对面每个席位 160、200、240 或 280 金，反补塔减半。近战兵营 175 金，远程兵营 100 金，反补不折半。

击杀英雄的基础赏金为 200 加死者等级的 9 倍。终结三连杀另得 60 金，之后每多一杀再加 60 金，十连杀及以上封顶 480 金。一血另有 150 金。军团补刀时，回看最近 15 秒的伤害记录。仅有一名玩家参与时，该玩家获得击杀。多人参与时，参与者平分主赏金并各记一次助攻。没有玩家参与时，同阵营在场席位平分。后两种情况下军团获得完整主赏金。附近英雄的奖励与这笔主赏金分开结算。

### 经验和附近奖励

敌方单位死亡时，距离 1325 以内的合格英雄平分基础经验。杀死英雄还会给附近队友发额外经验和金币。即使队友没有攻击过死者也能分到这笔奖励。两队的经验和财产差会影响金额。财产由个人金币和实际归该玩家所有的装备按原图登记价计算，代持装备、幻象和军团金币不计入。

击杀者的主英雄离死者超过 1300 时，另获一份完整的英雄击杀经验。距离大于 1300 且不超过 1325 时，两项都能拿到。例如在没有追赶补偿的情况下，两名队友平分四级敌方英雄的基础经验，各得 110 点，再各加 60 点附近经验。若击杀者距死者 1301，还会再拿到 220 点。地图直接发放的经验在普通和简单模式下相同，简单模式仍有双倍被动收入。

米波主身和分身按实体分享基础经验，随后同步。风暴双雄参与平分但不增加本身经验。血精石标记暂存属于它的份额，英雄复活时转交。英雄等级上限为 25，满级经验为 32400。德鲁伊的熊灵被击杀时，主人受到最大生命 10% 的伤害，保留已有经验。

升级光效跟着当前可见的英雄移动。一次奖励连升多级只播放一次，分别获得的奖励各自判断。米波正常共享经验时只更新等级与技能点。分身自己获得经验升级时，光效出现在分身身上。

斯温用 T 选择敌方单位投出风暴之锤。命中时影响目标周围 280 范围内的敌人，普通目标眩晕 2 秒。魔法免疫会挡下伤害和眩晕，林肯法球成功抵挡或目标在飞行中成功闪避后不会爆炸。巨力挥舞只在普攻命中后触发，伤害斯温正前方的其他地面敌人。战吼默认用 W 施放，周围符合条件的友军获得 12% 移速和 4、8、12、16 点护甲，持续 8 秒。施放后再靠近的单位不会获得加成。

斯温的神之力量默认用 R 施放。经过前摇，斯温转为红色形态，头顶出现战吼特效。自身加成按基础攻击平均值的 100%、150%、200% 计算，持续至施法生效后 25 秒。例如白字 73–75 时，一级大招额外增加 74 点攻击，装备的固定加攻另算。生效时拥有神杖可让附近能攻击的友军获得 50%、75%、100% 的增益。光环半径为 900，接触目标的碰撞范围才算进入。友军离开、斯温隐身或阵亡后，已获得的加成会保留至最后一次刷新后 4 秒。

## 63 版火枪手验证

火枪手的[爆头](tests/sniper_headshot_scenarios.md)在攻击起手时按 40% 判定。成功后记录 1.5 秒内对该目标的首次有效伤害，包括先于普通弹道命中的榴霰弹。四级分别追加 15、40、65、90 点物理伤害。减速与榴霰弹分开处理。[瞄准](tests/sniper_take_aim_scenarios.md)由原图 R005 科技增加射程，基础 550，满级 950。自动索敌为 950，已经开始的攻击在发射时另有 250 距离缓冲。

[暗杀](tests/sniper_assassinate_scenarios.md)按 T 选择可见敌人，指定目标后共享其视野。施法者一方和观战者可以看见原模型的头顶准星。被指定单位的所属英雄可在状态栏看到原图警告。发射前取消不耗魔法，发射后子弹继续追踪，命中时判定林肯。拉比克持神杖窃取暗杀时可取得 A1AU，普通火枪手使用 A04P。原机历史记录只核对了一级施法、中断、收招和伤害，追踪与视野在平台复演验证。

## 62 版对局验证

点地技能和跳刀可以选择迷雾里的位置。雾里的敌方建筑不会截走地面指令，单位指向仍须看见目标。选框与商店重叠时优先选择可控英雄，神符支持点击查看、接近拾取和装瓶。操作验证见[迷雾选点](tests/fog_cast_scenarios.md)、[河道神符](tests/rune_pick_scenarios.md)、[回城落点](tests/town_portal_landing_scenarios.md)和[框选](tests/shop_access_scenarios.md)。

英雄对敌方英雄下达攻击命令时，符合条件的敌兵和防御塔按进攻者周围 500 的范围转火。防御塔丢失当前目标时，在射程内优先选择正在攻击本方英雄、塔或其他友军的可见敌人。军团兵结束强制攻击后可转向近处的攻击者，脱离追击后返回行军路线。普通索敌使用各兵种原始距离。肉山与普通野怪按出生点限制追击。斧王复活后恢复反击螺旋光环。一血额外奖励 150 金，全局文字显示十秒，个人多杀、连续击杀和本队压制分别计时和播报。复测入口见[兵塔仇恨](tests/creep_aggro_scenarios.md)、[野怪回巢](tests/neutral_guard_scenarios.md)、[被动恢复](tests/passive_respawn_scenarios.md)和[击杀播报](tests/kill_announcement_scenarios.md)。

## 资源包与部署

独立试玩在选边前只读取入口、脚本、样式和加载图。59 版独立试玩冷启动的 95 个包共 153,010,573 字节。59 版局域网平台首次加载 89 个包，共 153,126,909 字节，同一浏览器重载时没有再次下载游戏包。脚本、样式、入口、加载图和清单单独计量。

62 版本地合包包含 4,627 个逻辑资源，73 个包共 125,733,996 字节，其中 71 个包沿用 61 版。14 段新增击杀播报来自用户提供的 6.83d 地图，原始 MP3 共 158,479 字节。

61 版平台有 4,613 个逻辑资源。72 个游戏包共 125,581,749 字节，沿用上版 69 个包。

60 版平台清单包含 4,589 个逻辑资源。沿用既有非音频包时，首次进入共读取 70 个包、125,529,221 字节。相对同版未做声音压缩的构建减少 27,597,895 字节。平台生产构建通过 GitHub 缓存恢复这些包、压缩清单和加载图。封面另行登记。前端运行时代码由当前源码构建，服务器只使用裁定所需的规则和通行数据。缓存不完整或与服务器规则不匹配时构建失败。

62 版本地构建保留全部 1,454 条原始声音路径，共 1,450 段不同的声音。打包时用本机 `flac` 无损压缩 WAV，逐段验证采样，保留体积更小的格式，已有 MP3 不转码。验收见[平台无损声音](tests/pack_audio_scenarios.md)。原图、原声音和完整依赖图留在本地，平台运行清单只携带加载所需字段。

修改原料后，先生成匹配的服务器规则，再通过平台构建流程生成 `.local/dota/platform/packages/manifest.json`。执行以下命令登记本地输入，复核干净目录恢复与内容地址。登记只更新本地原料、资源元数据及 `.local/dota/platform/upload.json`，不会上传。具体边界见[资源恢复测试](tests/registry_scenarios.md)。

```sh
python3 -B games/dota/build/runtime_inputs.py stage
python3 -B games/dota/tests/registry_e2e.py
```

生产构建的 `app/` 只含入口和资源清单，`rules/` 保存服务器裁定用的通行数据与规则数据，`cdn/` 保存带哈希的 JS、CSS、加载图和 gzip 包。CDN 对 `.pack.gz` 按 `application/octet-stream` 原样返回，支持跨源 GET。文件名包含实际压缩正文的摘要，由客户端校验和解压。设置 `DOTA_CDN_BASE_URL` 为实际静态资源前缀后，可从仓库根目录执行以下命令。

```sh
python3 -B games/dota/build/pack.py --lossless-audio --output .local/dota/production
node games/dota/build/release.mjs --packed .local/dota/production --output .local/dota/release --cdn-base "$DOTA_CDN_BASE_URL"
```

`plan.json` 记录复用和新增对象，`receipt.json` 记录入口、资源地址及摘要。构建只写本地目录。向外部 CDN 发布前须按仓库发布规范核对现存对象及回读结果。局域网验收可分别使用 `build/serve-release.mjs` 和 `build/cdn-local.mjs` 运行应用入口和静态资源服务。

## 本地运行和复核

源码位于 `games/dota/`。仓库根目录下的 `.local/dota/source/` 保存本机提供的 Warcraft III 档案，`.local/dota/provided/` 保存用户提供的英中两份 6.83d 地图。构建优先使用其中的英文版，校验摘要后读取。原图和提取物保留在本地。提取和封面构建需要 PATH 中有 `cjpeg`、`djpeg` 和 `hb-subset`。第一次提取语音前，准备经固定摘要核验的 StormLib 解码辅助。

```sh
python3 -B games/dota/build/prepare_codec.py
python3 -B games/dota/build/extract.py
python3 -B games/dota/build/cover.py
node games/dota/build/platform-engine.mjs
node games/dota/build/serve.mjs --host 127.0.0.1 --port 0
```

```sh
node games/dota/build/lint.mjs
go test ./games/dota/server -count=1 -run '^TestBrowserHost'
node games/dota/tests/browser_host_match_e2e.mjs
node games/dota/tests/browser_host_victory_e2e.mjs
python3 -B games/dota/tests/respawn_source_e2e.py
node games/dota/tests/town_portal_match_e2e.mjs
node games/dota/tests/shop_access_match_e2e.mjs
python3 -B games/dota/tests/inventory_orders_source_e2e.py
node games/dota/tests/inventory_orders_match_e2e.mjs
node games/dota/tests/inventory_wire_e2e.mjs
python3 -B games/dota/tests/inventory_gesture_browser.py
python3 -B games/dota/tests/inventory_room_browser.py
python3 -B games/dota/tests/rapier_source_e2e.py
node games/dota/tests/rapier_match_e2e.mjs
python3 -B games/dota/tests/aegis_expiry_source_e2e.py
node games/dota/tests/aegis_expiry_match_e2e.mjs
python3 -B games/dota/tests/command_keys_source_e2e.py
node games/dota/tests/command_keys_e2e.mjs
node games/dota/tests/controller_bridge_e2e.mjs
python3 -B games/dota/tests/command_tips_source_e2e.py --registered
python3 -B games/dota/tests/tooltip_frame_source_e2e.py
python3 -B games/dota/tests/unit_panel_source_e2e.py
python3 -B games/dota/tests/unit_buffs_source_e2e.py
node games/dota/tests/unit_buffs_match_e2e.mjs
node games/dota/tests/unit_buffs_roster_e2e.mjs
node games/dota/tests/command_tip_model_e2e.mjs
python3 -B games/dota/tests/faction_rewards_source_e2e.py
node games/dota/tests/bounty_dice_e2e.mjs
node games/dota/tests/faction_gold_match_e2e.mjs
node games/dota/tests/hero_bounty_match_e2e.mjs
python3 -B games/dota/tests/experience_source_e2e.py .local/dota/assets/combat.json
node games/dota/tests/hero_wealth_match_e2e.mjs
node games/dota/tests/experience_match_e2e.mjs
python3 -B games/dota/tests/level_up_source_e2e.py .local/dota/assets/combat.json
node games/dota/tests/level_up_match_e2e.mjs
node games/dota/tests/model_sound_origin_e2e.mjs
python3 -B games/dota/tests/level_up_browser.py
node games/dota/tests/layout_hooks.mjs
python3 -B games/dota/tests/layout_browser.py
python3 -B games/dota/tests/widescreen_browser.py
python3 -B games/dota/tests/camera_bounds_browser.py --label widescreen --devices wide cinema superwide --quick
python3 -B games/dota/tests/nearby_rewards_browser.py
python3 -B games/dota/tests/command_slots_browser.py
python3 -B games/dota/tests/unit_panel_browser.py --label faction
python3 -B games/dota/tests/command_tips_room_browser.py
python3 -B games/dota/tests/controller_room_browser.py
node games/dota/tests/unit_pick_source_e2e.mjs
python3 -B games/dota/tests/unit_pick_browser.py
python3 -B games/dota/tests/target_surface_browser.py
python3 -B games/dota/tests/loading_screen_e2e.py
python3 -B games/dota/tests/cover_e2e.py
python3 -B games/dota/tests/opening_timeline_source_e2e.py
python3 -B games/dota/tests/opening_gold_source_e2e.py
python3 -B games/dota/tests/opening_audio_source_e2e.py
node games/dota/tests/preparation_match_e2e.mjs
node games/dota/tests/opening_match_e2e.mjs
node games/dota/tests/opening_lanes_e2e.mjs
node games/dota/tests/opening_partial_heroes_e2e.mjs
node games/dota/tests/opening_path_e2e.mjs
node games/dota/tests/opening_ai_e2e.mjs
python3 -B games/dota/tests/first_wave_browser.py
python3 -B games/dota/tests/roshan_leash_source_e2e.py
node games/dota/tests/roshan_leash_match_e2e.mjs
python3 -B games/dota/tests/roshan_combat_source_e2e.py
node games/dota/tests/roshan_combat_match_e2e.mjs
python3 -B games/dota/tests/roshan_visual_browser.py
node games/dota/tests/stream_cadence_e2e.mjs
node games/dota/tests/structure_sight_e2e.mjs
node games/dota/tests/body_motion_scale_e2e.mjs
python3 -B games/dota/tests/minimap_browser.py
python3 -B games/dota/tests/edge_pan_browser.py
python3 -B games/dota/tests/cooldown_finish_browser.py
node games/dota/tests/pregame_e2e.mjs
node games/dota/tests/faction_seats_e2e.mjs
node games/dota/tests/fountain_placement_e2e.mjs
python3 -B games/dota/tests/pregame_browser.py
DOTA_FACTION_REWARDS=1 python3 -B games/dota/tests/platform_browser.py
python3 -B games/dota/tests/platform_touch_browser.py
python3 -B games/dota/tests/combat_assets_e2e.py
node games/dota/tests/match_e2e.mjs
node games/dota/tests/extended_roster_e2e.mjs
python3 -B games/dota/tests/sven_bolt_source_e2e.py
python3 -B games/dota/tests/sven_combat_source_e2e.py
node games/dota/tests/sven_bolt_match_e2e.mjs
node games/dota/tests/sven_combat_match_e2e.mjs
python3 -B games/dota/tests/sven_combat_browser.py
python3 -B games/dota/tests/sven_strength_native_e2e.py
python3 -B games/dota/tests/sven_strength_source_e2e.py
node games/dota/tests/sven_strength_match_e2e.mjs
python3 -B games/dota/tests/sven_strength_browser.py
python3 -B games/dota/tests/full_roster_e2e.py
node games/dota/tests/rune_items_match_e2e.mjs
node games/dota/tests/shop_prices_e2e.mjs
node games/dota/tests/network_e2e.mjs
python3 -B games/dota/tests/match_browser.py
node games/dota/tests/match_victory.mjs
python3 -B games/dota/tests/match_soak.py
python3 -B games/dota/tests/packed_browser.py
python3 -B games/dota/tests/ramp_walk.py
python3 -B games/dota/tests/visual_combat.py
```

`roster_browser.py` 接受试玩 URL、规则数据路径和英雄代号。使用 `sven --opening` 可用正常时钟验证默认一分钟的选人、重连和高地出兵。加上 `--original --roshan` 验证原版 AP 准备时间及 Sven 引出肉山后脱战回巢。

`match_browser.py` 在正常时钟下用鼠标和触摸选人、购物、学习和施法，并检查刷新后的资源复用。`match_soak.py` 使用独立回环服务，把测试时钟设为 24 倍。测试玩家只发合法操作，浏览器独立重演兵线、死亡、复活和拆塔，直到显示胜负，再重新开局。结果、操作记录与截图保存在 `.local/dota/validation/match/`。

Three.js 使用原版模型、材质和地形。常规操作为 12 至 20 字节，开局或恢复才传输压缩检查点。对局素材在开局前验证 SHA-256，正文保存在 IndexedDB 和本局内存中。已接入装备购买与合成、野区、肉山和平台房间的开发流程；112 英雄均可在酒馆选择。全套装备效果、特殊技能交互和跨设备自然完整比赛仍在验证。范围和证据见 [全英雄复刻进度](research/hero-progress.md)。

[坡道与特效依据](research/terrain-effects.md) · [原版来源](research/README.md) · [原生游戏观测](research/validation.md) · [首轮行走验证](research/first-walk.md) · [对局验收场景](tests/match-scenarios.md)
