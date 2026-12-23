# 沙丘 2

在大厅创建 2～3 人自由对战。新房间默认使用重制版。房主在准备区的「游戏版本」中切换重制版和经典版，选择同步给全房间，保留席位和家族。开局后本局版本固定。真人选择自己的家族，房主可为电脑选择。允许同家族对战。直接开放三家族的后期科技，保留局内生产条件。平台不读取战役密码或关卡进度。

| 家族 | 重工厂专属武器 | 王宫 | 其他差异 |
| --- | --- | --- | --- |
| 厄崔迪 | 声波坦克沿射线伤害地面目标 | 弗雷曼援军 | 三轮车、扑翼机、轻步兵 |
| 哈肯尼 | 毁灭者可主动自爆 | 死亡之手导弹 | 重兵营，不生产扑翼机 |
| 奥多斯 | 偏离者暂时转化敌方车辆 | 破坏者 | 掠夺者、两类兵营、可通过星际港订购导弹车 |

每席从建造厂、风力发电站、精炼厂、前哨站、采集车、步兵与四轮车开始。建轻工厂、重工厂、高科工厂可生产家族装甲，建星际港再建王宫可使用特有能力。电力不足会放慢生产并停用王宫与防御塔。没有地基的建筑落成时损失部分耐久。全部建造厂和基地车都损失后出局，最后存活的席位获胜。

## 地图

房主开局前在「对战地图」中选择。默认保留 42 × 32 自由对战。另有下列三张 64 × 64 地图，选图不影响阵营和版本。

| 地图 | 使用这一地形的原版关卡 | 卡带偏移 |
| --- | --- | --- |
| 8 | 厄崔迪 8、奥多斯 9 | `0x76D74` |
| 17 | 奥多斯 8、哈肯尼 9 | `0x7E574` |
| 27 | 哈肯尼 8、厄崔迪 9 | `0x86D74` |

`build/campaign.py` 核对关卡表中的场景名和 0x0153 地图字段，使用 0x1B276 指针表定位 4,096 个图块。依照原版加载例程归一化 0xB0 和 0xC0 后，用六次原版运行内存 0xFF6C98 的内容逐字节验证并去重。规则端按 0x5818 类型表保留可建岩地、沙丘、山地、沙地和两级香料。战役建筑、单位和任务目标不进入多人局。为使三家能同时开局，出生点改到能容纳初始基地且靠近香料的岩地。装饰性地形细节按版本重新绘制。

## 操作

战场铺满 10∶7 画幅。资金在右上，选中目标后出现图标和状态条，右下为雷达。点选建造厂，再点一次或点右上图标，进入独立生产面板。选择建筑后逐步扣款，完成后在相邻岩地放置。绿纹表示可放，红纹表示位置无效。点第二个图标可快捷生产或恢复选址。面板顶行的 EXIT 返回战场，FIX 切换维修，STOP 撤单。

点资金打开选项。鼠标左键点选或拖动框选，右键移动、攻击、采集或取消选址。中键或 Alt 加左键拖动平移，滚轮缩放。触屏拖动平移，长按拖动框选，双指缩放。方向键移动准星或菜单选框，J 确认，K 或退格键取消，L 快捷操作，B 打开建造厂，O 打开选项。王宫就绪后点右上第二个图标，再选择战场目标。

## 版本与范围

原版为 MD 欧版，产品号 T-70246-00，容量 1 MiB，CRC32 为 `B58AE71D`，SHA-1 为 `133cc86b43afe133fc9c9142b448340c17fa668e`。归档内文件虽以 .smd 结尾，实测为连续布局。REA 7.2.0 对卡带头和向量表的分析与 [No-Intro 数据](https://github.com/libretro/libretro-database/blob/master/metadat/no-intro/Sega%20-%20Mega%20Drive%20-%20Genesis.dat) 和 [MAME 数据](https://github.com/mamedev/mame/blob/master/hash/megadriv.xml) 相符。地区码 E 单独解释有歧义，以上判断还核对了内容摘要及实机模拟时钟。

- REA 与 Ghidra 12.2 的 68000 复位入口为 `0x200`，六级中断向量为 `0x17f4`。函数清单有 764 个候选，含向量表处的误判。静态检查未覆盖全部路径。
- `build/technology.py` 从镜像读取建筑表的 19 条记录和移动单位表的前 18 条记录，分别以 102、92 字节为步长。保留价格、初始耐久、发电与用电量、家族掩码和部分战斗参数。家族掩码为零的 IX 不进入菜单。弹体、沙虫和运输舰不进入单位生产队列。
- 经典版使用 320 × 224 画布。`build/art.py` 按图块读取色表，生成战场图集。`build/console.py` 读取卡带字体、图标、预览图和本地原版回放的面板部件。界面由浏览器按当前状态绘制。`build/motion.py` 按单位表的图形编号从 0x60E84 读取图案指针，解码步行、扑翼、车体和炮塔，利用对称翻转补全方向。重制版沿用重绘的单位图，移动、后坐和扑翼使用独立绘制逻辑。部分单位共用原版图案，炮塔独立转向和所有动画相位未逐帧对齐。
- `build/sound.py` 通过卡带的 MUSIC TEST 与 SOUND TEST 分别录制两首曲目、八条语音和十六种短音效。录音为本地内核输出的 44.1 kHz 双声道 16 位 PCM，去除首尾静音并无损压缩，逐文件解码比较。平台按作战状态切换 Spice Trip 和 Evasive Action，选择、移动、进攻、建造完成、敌情和死亡之手等事件触发对应反馈。曲目选择、混音和触发时机按多人对战适配，未收录全部过场配乐。
- 重制版使用 1280 × 896 画布。六组 `gpt-image-2.5` 高质量编辑图分别用于建筑、单位、地形、生产面板、预览和封面。游戏动态绘制数字、进度、选框和交互提示。两版共用规则、逻辑坐标和输入。对战只加载当前版本的两张图集，房间和大厅共用重制封面。
- 两次原版冷启动按相同输入运行，前 26,000 帧的工作内存、画面和尺寸摘要相同。第 5,400 帧恢复后重演 20,600 帧一致。部分其他存档点的内存摘要有差异。原版实测覆盖首关的建造和采集，未完成三条战役的逐关核验。

## 对战实现

服务器每 160 毫秒推进一次整数逻辑。地面单位使用格子寻路，单席常规生产上限 36。服务器检查席位、家族、视野、占用、资金和生产队列。手动接管保留已有指令。浏览器先响应选择、镜头、放置预览和指令标记，再按确认状态插值显示。首次接入和恢复发送席位视图，常规流发送差异和可见效果。

在原版哈肯尼第八关观察部队结构偏移 0x56 的重装计数。68000 指令 0x44BEA 起将武器表间隔乘二，部分武器使用 5 或 6 的短间隔再射击。对战按每个原版计数约 96 毫秒取整到 160 毫秒步长，普通坦克间隔 48 步，部分双发单位的短间隔为 3 到 4 步。发射和伤害分开结算，飞行中的弹体随服务器状态保存。移动目标、弹速、随机抖动和范围伤害仍有近似。

开局资金和建筑、视野、速度、特技持续时间、建造前置关系、星际港供应、采集周期、寻路、电脑决策和胜负是本项目的对战设计。对照重点为三个家族的可玩差异，尚未验证与单人原作逐帧等价。电脑对战矩阵用于检查能否完成一局，不能据此推断竞技平衡。

## 本地验证

在仓库根目录执行。每次先创建本地目录，工具缓存和输出均留在工作区。

```sh
D="$PWD/.local/dune2"
mkdir -p "$D"/{cache/go,home,tmp,results}
export TMPDIR="$D/tmp" GOCACHE="$D/cache/go" GOMODCACHE="$PWD/.local/go-mod" GOTELEMETRY=off PYTHONDONTWRITEBYTECODE=1
go test -count=1 -v ./games/dune2/server ./games
node games/dune2/build/lint.mjs
web/node_modules/.bin/tsc -p web
```

原始归档留在 `.local/dune2/Dune - The Battle for Arrakis (E).zip`，ZIP 的 SHA-256 为 `0b0fc581a09daf41f6c7c1bb655b3aeb442479e7b9e304a964a4a94ef96107af`。源素材、图集、内核和浏览器产物均不入 Git。复核图集需要 Pillow 12.1 或更高版本、FFmpeg 和已核对摘要的 Genesis Plus GX 对照内核。若已有完整原版回放和面板部件，可跳过第一行，并对第二行省略内核参数。

```sh
python3 -B games/dune2/build/reference.py --core "$DUNE2_REFERENCE_CORE"
python3 -B games/dune2/build/console.py "$DUNE2_REFERENCE_CORE"
python3 -B games/dune2/build/art.py
python3 -B games/dune2/build/remaster.py
python3 -B games/dune2/build/sound.py "$DUNE2_REFERENCE_CORE"
python3 -B games/dune2/build/campaign.py "$DUNE2_REFERENCE_CORE"
node games/dune2/tests/campaign.mjs
python3 -B games/dune2/build/technology.py
gofmt -w games/dune2/server/catalog.go games/dune2/server/landscapes.go
web/node_modules/.bin/prettier --write games/dune2/web/catalog-data.ts
```

重制图集依赖本机 `.local/dune2/remaster/` 中的 `source`、`prompts` 和 `output` 三个目录。制作脚本直接使用保存的六张生成图，不会再次调用图像服务。`checks/manifest.json` 记录输入、提示词、生成图和成品的摘要。相同提示词重新生成的图像可能不同。

设置 `CHROME` 和 `PLAYWRIGHT_CORE` 分别指向 Chromium 可执行文件和 Playwright Core 入口。运行 `node games/dune2/tests/console.mjs`，在原生分辨率下把浏览器绘制的同状态界面与 MD 回放比较。整帧测试覆盖 4690、4970、5370、5620、6380 五个生产画面。另六帧仅比较资金、图标、状态条、放置条纹、建筑、准星或选项页指定区域。选项内容适配了多人对战。测试固定了数值、选项和动画相位，不能推断战斗时序或整局与原版一致。

浏览器测试使用真实大厅界面、独立测试数据库和本地回环地址。先运行 `node games/dune2/tests/build.mjs`。执行 `DUNE2_BROWSER=1 go test -v -count=1 -timeout 24m -run '^TestDuneBrowser$' ./games/dune2/server`，待本地 url 文件出现后在另一终端执行 `node games/dune2/tests/browser.mjs`。结束时在 `.local/dune2/` 创建空文件 `stop`，令测试关闭服务并清理独立数据库。分别以 `DUNE2_EDITION=remastered` 和 `DUNE2_EDITION=classic` 运行，每个版本使用两个独立房间，分别指定 `DUNE2_TECH=0` 进行人机混合测试，`DUNE2_TECH=1` 核对三个席位生产、王宫发动及冷却。

`.local/dune2/results/{classic,remastered}/` 保留浏览器结果与截图。`.local/dune2/md-verification/records/` 保留静态证据、核对资料和原版回放。`.local/dune2/interface/evidence/pixels.json` 列出每个对照画面的区域、比较像素数和差异。另以 `DUNE2_MAP=arrakis8`、`arrakis17`、`arrakis27` 分别启动新房间，验证地图同步、鼠标操作、音乐和语音。`.local/dune2/campaign/evidence/` 保留关卡、装填、动画和音频的核对记录。
