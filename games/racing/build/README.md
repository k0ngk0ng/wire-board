# 原版内容扩充

新增宝马 M5、捷豹 XKR、奔驰 CLK GTR，以及德国乡间公路的日夜场景。车辆性能取自各车原始 base CARP；模型保留外观、四轮与原驾驶舱，声音保留原发动机循环。输入及派生文件摘要登记在 `../assets/source/nfs4/content-inputs.json` 和 `content-previews.json`。

离线适配器 `prepare_content.py` 通过现有 GPL-3.0-or-later 转换工具及 speedtools 读取原始资源，适配器按 GPL-3.0-or-later 提供。浏览器只发布转换产物，不打包原始解析器；工具许可不改变 EA 美术、声音等输入资源的权利归属。依赖及原有坐标契约见 [原版资源记录](../assets/source/nfs4/README.md)。

## 复现

以下路径均位于仓库内。原始输入保存在 `.local/racing/content/source`，合并原有输入的目录为 `.local/racing/content/game-root`。取得记录校验每个文件的长度及 SHA-256；未下载完整 ISO，不宣称核验整盘摘要。

使用安装 speedtools 0.38.0 和 Pillow 13.0.0 的 Python 环境，先导出模型、音频及菜单迷你赛道：

```sh
TMPDIR=$PWD/.local/racing/content/tmp PYTHONDONTWRITEBYTECODE=1 \
.local/racing-nfs-reference/asset-venv/bin/python -B games/racing/build/prepare_content.py \
  --source .local/racing/content/source \
  --acquisition .local/racing/content/acquisition.json \
  --game-root .local/racing/content/game-root \
  --converted .local/racing/content/rebuilt \
  --audio .local/racing/content/rebuilt-audio \
  --miniatures .local/racing/content/rebuilt-miniatures --export-only
node games/racing/build/render-previews.mjs \
  .local/racing/content/rebuilt-miniatures .local/racing/content/rebuilt-previews
```

渲染器使用 Three.js 0.180、正交相机和 Chromium SwiftShader，输出 384×216 PNG 与来源报告。车辆缩略图直接解码原 QFS 的 `shp1`，保留 381×178 原像素。两类缩略图无损编码 WebP，逐像素回读检查。

再合并公开产物与服务端／前端数值表：

```sh
TMPDIR=$PWD/.local/racing/content/tmp PYTHONDONTWRITEBYTECODE=1 \
.local/racing-nfs-reference/asset-venv/bin/python -B games/racing/build/prepare_content.py \
  --source .local/racing/content/source \
  --acquisition .local/racing/content/acquisition.json \
  --converted .local/racing/content/rebuilt \
  --audio .local/racing/content/rebuilt-audio \
  --track-previews .local/racing/content/rebuilt-previews
node games/racing/build/lint.mjs --self-test
node --experimental-strip-types --test games/racing/tests/content-assets.test.mjs
```

已存在的不可变模型、音频和几何若字节变化，合并立即失败。新增德国赛道的规则、地形、可破坏物件与场景绑定同一几何摘要。原五车默认编组保留，新增车可在房间选择。

## 验收

先行失败场景见 [内容扩充失败清单](../tests/content-expansion-failures.md)。`content_catalog_e2e_test.go` 覆盖新车完整比赛、德国赛道全部人数／圈数组合及新旧车混跑恢复。真实页面使用：

```sh
python3 -B games/racing/build/check_content.py \
  --base http://127.0.0.1:PORT --dist .local/racing-release/web/dist \
  --out .local/racing/content/evidence/browser
```

`--base` 必须指向自行启动的 `TestRacingBrowserFixture` 本地夹具。检查器保存可重复运行的 JSON 结果、原生输入记录及桌面／320px 截图；浏览器仿真不代表实体手机验收。

## 玩家提供的五辆车

原件按 SHA-256 锁定，部件编号仅对这五份输入有效。游戏与 CI 直接使用资源清单恢复精简版，无需安装转换工具。离线复现将包含 `EVO10.max`、`GT4RS.obj`、`SKD.obj`、`Model3/3d66.com_20202186.max` 和 `AE86红色.max` 的目录设为 `CARS`。使用 Python 3.14、Node.js 24 和仓库的前端依赖。在仓库根目录运行下列命令，所有中间产物均在 `.local/racing/cockpits/tmp/`。

```sh
work="$PWD/.local/racing/cockpits/tmp"
mkdir -p "$work/tools" "$work/tmp"
export TMPDIR="$work/tmp" PIP_CACHE_DIR="$work/tmp/pip" npm_config_cache="$work/tmp/npm"
export PYTHONPATH="$work/tools/python"
python3 -B -m pip install --target "$PYTHONPATH" --no-compile numpy==2.5.5 scipy==1.18.1
npm install --prefix "$work/tools" --ignore-scripts --no-audit --no-fund meshoptimizer@1.3.0
curl -fsSL https://raw.githubusercontent.com/nrgsille76/io_scene_max/6030f28430de432cf34354fc62c189d64e271e99/source/import_max.py -o "$work/tools/import_max.py"
python3 -B games/racing/build/import_cabins.py "$CARS"
python3 -B games/racing/build/compact_cars.py
for car in evo10 spyderrs octavia model3 ae86; do
  cmp "$work/generated/$car.glb" "games/racing/assets/public/racing/v3/cars/$car.glb"
done
```

`import_sources.py` 校验 [io_scene_max](https://github.com/nrgsille76/io_scene_max) 读取器摘要后使用其场景解析功能，依赖按 GPL-2.0-or-later 授权。适配脚本按 GPL-3.0-or-later 提供。适配器读取 MAX 的几何、变换及材质编号和 OBJ 的部件、顶点、面与逐角法线。两个 OBJ 缺少材质库，按部件指定车漆、玻璃、灯组和金属。车漆和玻璃在精简时保留原始法线的分界。缺少逐角法线时，按相邻三角面夹角拆分平滑区，36° 及以上保留折角，区内按顶角加权。灯组先沿颜色分界切割跨界三角形。再按各车部件分配面数，保护车尾和翼子板等曲面。位置与法线使用 KHR_mesh_quantization 量化，超出 16 位索引范围时分批写入。左右轮复用几何。生成目录中的 `conversion.json` 记录原始三角面数、保存的几何面数、字节数和摘要。四轮在游戏中独立滚动，前轮可转向。

远景网格复用近景的位置、法线和材质，仅另存索引。距离相机达 16 米时使用远景，接近到 14.4 米以内时恢复近景。近景外观含四轮不超过 35 万个三角面，远景不超过 5 万个。模型文件上限为 4 MB，Node gzip 校验上限为 2.5 MB，正式传输量以发布清单的 wireBytes 为准。

转入驾驶舱时，`source-dashboard` 与 `source-steering` 分别装配在车身和方向盘转轴下。转换器保留各节点在原件中的部件编号 `references`。下表位置按整车归一化后的毫米坐标记录，依次为左、上、前。

| 原件 | 方向盘中心 | 轮辐和盘圈 | 仪表台及相关部件 |
| --- | --- | --- | --- |
| EVO10.max | 366, 894, 394 | 60，标志取 58 | 0、115、116、121、118、58，门板取 65 |
| GT4RS.obj | 335, 723, 181 | 649 至 651 等，盾徽取 1 | 393、397、398、537 至 539，单独提取风口叶片、挡把和饰板 |
| SKD.obj | 361, 891, 531 | 82 的两个连通部分 | 83 的完整台面 |
| Model 3 | 398, 855, 498 | 44 至 48 | 26 至 32 |
| AE86红色.max | 330, 802, 92 | 105 的方向盘区域 | 106 |

原件、模型读取器和转换临时文件均不上线。五辆车的缩略图用 `COCKPIT_THUMBNAILS=1 node games/racing/tests/vehicle-cockpit.e2e.mjs evo10 spyderrs octavia model3 ae86` 从精简 GLB 离线渲染为 600×280 WebP。预览图按 `assets/resources.json` 中的内容地址登记到 `classic-vehicles.json` 的 `previewKey`。原始 MAX、OBJ、中间网格和转换依赖仅留在本地。更新模型时重新执行[车型验收](../README.md#验收)，核对选车、赛道和驾驶舱视角。

选色预览使用同机位的黑白两层 WebP，同图内上半为黑色车漆，下半为白色车漆。两层相同的像素保持原色，按车漆各通道混合发生变化的像素。执行 `COCKPIT_THUMBNAILS=1 node games/racing/tests/vehicle-cockpit.e2e.mjs p911 fm50 ldia mcf1 ccor bmw5 jxkr mclk evo10 spyderrs octavia model3 ae86` 导出 `*-paint.webp`。资源放在 `previews/paint/`，内容地址由 `paintKey` 引用。三辆程序建模车在本地按颜色绘制预览。

## 上海国际赛车场三维预览

本阶段只生成独立的离线 Three.js 页面，保存在 `.local/racing/shanghai/index.html`。页面有 7 个机位、轨道旋转、沿线巡游和里程定位，按 H 隐藏或恢复控制栏。该页面与正式游戏资源、选项和比赛逻辑相互独立。

### 尺寸与近似

- [Tilke 设计资料](https://tilke.de/projects/shanghai-international-circuit/)给出全长 5,451 米、主路宽 13～15 米、左 7 右 9 共 16 弯，纵坡设计极限为上 3% 和下 8%。[FIA 2025 中国站场地图和维修区图](https://www.fia.com/system/files/decision-document/2025_chinese_grand_prix_-_event_notes_-_circuit_map_pit_lane_and_quarantine_zone.pdf)用来核对转向、维修楼分区和两条线的位置。根据 [F1 赛事页](https://www.formula1.com/en/racing/2025/china)的 56 圈与正赛 305.066 公里，推算发车线在计时线前 190 米。
- 平面来自 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，ODbL 1.0。使用[主线第 14 版](https://www.openstreetmap.org/way/156328670/history/14)的 256 个不同节点，在起终点直道建立以米为单位的平面，平滑弯道并校准三维弧长。[公开参数汇总](https://zh.wikipedia.org/wiki/上海国际赛车场)中的 T6、T14 半径 18.70 米、10.07 米及后直道约 1,175 米用来约束拟合。平滑后的局部半径存在偏差。
- [主看台](https://www.openstreetmap.org/way/107371135)、[翼形桥](https://www.openstreetmap.org/way/1371942059)、[维修楼](https://www.openstreetmap.org/way/156328694)、[H 看台](https://www.openstreetmap.org/way/1372223261)和 [K 看台](https://www.openstreetmap.org/way/1372223262)按地图轮廓、建筑高度和 Tilke 照片建模。跑道以外的场内道路、停车场和水面使用地图平面数据。标牌、护栏、植被、远景和材料为本次绘制。
- 在 [OpenF1](https://openf1.org/docs/#location) 2025 中国站正赛 9998 号场次中，取 81 号车非出站、用时 90～100 秒的完整样本。逐圈按平面里程分成 218 段，取高度中位数，平滑并缩放到公开的 6.74 米高差。实际预览纵坡约为上 3.0%、下 6.5%。局部道路宽度、横坡、起伏、缓冲区、建筑细部和巡游速度是近似值，精度限于公开数据。预览不具备赛道测绘精度。

### 构建与验收

保留本机 `.local/racing/shanghai/sources` 下的三个 JSON 输入。使用已恢复的 web 依赖从仓库根目录运行，浏览器验收使用 Playwright Core 和本地 Chromium。可用 `PLAYWRIGHT_CORE` 和 `CHROMIUM` 分别指定模块目录及浏览器可执行文件。

```sh
mkdir -p .local/racing/shanghai/{sources,tmp,evidence}
export TMPDIR="$PWD/.local/racing/shanghai/tmp"
node games/racing/build/shanghai-preview.mjs
node games/racing/build/lint.mjs --config games/racing/build/shanghai-lint.json --self-test
node games/racing/tests/shanghai-preview.e2e.mjs
```

预览页的屏幕截图、脚本断言、文件摘要、离线请求计数和 lint 结果保存在 `.local/racing/shanghai/evidence`。触屏视区使用浏览器仿真。静态页面在本地加载期间不访问外网，只有主动点击资料链接才打开外部网页。

仅在首次取得公开资料或主动更新底图时执行下列步骤。先在新临时目录下载，核对来源版本后再替换本地输入。地图节点变化后须重新核对两个急弯的切点，构建器会拒绝不匹配的主线版本。无需在 CI 或游戏运行时下载这些文件。

```sh
base="$PWD/.local/racing/shanghai"
mkdir -p "$base/sources" "$base/tmp"
curl -q -fsSL 'https://api.openstreetmap.org/api/0.6/way/156328670/full.json' -o "$base/tmp/way"
curl -q -fsSL 'https://api.openstreetmap.org/api/0.6/map?bbox=121.213,31.334,121.23,31.348' -o "$base/tmp/osm"
curl -q -fsSL 'https://api.openf1.org/v1/laps?session_key=9998&driver_number=81' -o "$base/tmp/gps"
curl -q -fsSL 'https://api.openf1.org/v1/location?session_key=9998&driver_number=81' -o "$base/tmp/pos"
cp "$base/tmp/way" "$base/sources/circuit.json"
python3 -B games/racing/build/shanghai_survey.py
rm "$base/tmp/way" "$base/tmp/osm" "$base/tmp/gps" "$base/tmp/pos"
```

## 上海国际赛车场游戏资源

`shanghai-export.mjs` 使用与预览相同的中心线、道路和建筑，输出比赛用的日夜 GLB、天空、缩略图、路线、接地面和标志牌目录。同时写入服务端的规则、地形和物件数据及索引，登记 `assets/resources.json`。实体、材质和发车线从同一坐标系生成。比赛版在维修区和发卡弯内侧补齐护栏。18 块刹车距离牌有独立的碰撞边、低速和高速倾倒动画。柏油、草地、砂石、路肩分别映射到地面类型 1、2、3、7。

模型保留实例化网格，按区域裁剪植被和建筑，颜色与灯光离线写入顶点，WebP 内嵌到 GLB。日夜共享同一几何版本。构建在本地离线执行，不会上传资源。首次生成需按上文准备输入，并已恢复原有赛车资源和 web 依赖。使用 Node.js 24、Playwright Core 和 Chromium，环境变量设置同上文。

```sh
. scripts/env.sh
game="$PWD/.local/racing/shanghai/game"
mkdir -p "$game"/{dist,tmp,evidence}
export TMPDIR="$game/tmp" GOTMPDIR="$game/tmp" npm_config_cache="$game/tmp/npm"
export WIRE_BOARD_RACING_EVIDENCE="$game/evidence"
node --experimental-strip-types games/racing/build/shanghai-export.mjs
node games/racing/build/lint.mjs --self-test
node --experimental-strip-types --test games/racing/tests/{shanghai-assets,content-assets,nfs4-polish}.test.mjs
python3 -B scripts/racing/nfs-terrain.e2e.py
go test -race -count=1 -timeout=24m ./games/racing/server ./games/racing/tests -run 'TestShanghai|TestClassicCanonicalTrackNames|TestClassicTerrainClientParity'
npm --prefix web run build -- --outDir "$game/dist" --emptyOutDir
node games/racing/tests/shanghai-game.e2e.mjs day
node games/racing/tests/shanghai-game.e2e.mjs night
```

[失败清单](../tests/shanghai-failures.md)对应规则比赛、资源一致性和真实房间测试。浏览器脚本只启动本地测试服务器，先通过房间界面选择上海，检查键盘、地图、复位、触摸和托管。白天场景继续开到冲线，夜间场景开到一号弯。完整夜赛由规则模块测试。手机和平板使用 Chromium 触屏仿真。报告和截图保存在 `.local/racing/shanghai/game/evidence`。
