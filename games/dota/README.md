# DotA

当前可在局域网试玩经典 DotA 6.83d 的三路对局。当前试玩冻结为 12 英雄版本；源码已接入 24 个英雄技能套件，食人魔法师继续开发。具体英雄、版本与未完成范围见[全英雄复刻进度](research/hero-progress.md)。双方可补刀、反补、获取经验、升级，在原版商店购买和合成装备，推进三路兵线并摧毁敌方遗迹。当前入口支持单人对电脑和双人对战。

23 英雄候选可在 `http://172.27.0.201:43939/` 试玩，旧地址继续提供冻结的 12 英雄版本。候选的规则、资源与验收记录相互绑定。

## 试玩

打开 `http://172.27.0.201:43929/`。默认进入本标签页的单人对局。刷新可恢复原对局，重连时校验地图和规则版本。双人对战请点击左上角「双人对战」，再点「邀请对手」，让另一位玩家在自己的浏览器打开同一链接。双方选人后开始出兵。

| 操作 | 桌面 | 触屏 |
| --- | --- | --- |
| 选人 | 点左上红顶的第一座近卫力量酒馆选 Sven，或点它正下方的第一座近卫敏捷酒馆选 Sniper，再点右下头像 | 轻点同一座酒馆和英雄头像 |
| 学习技能 | 按 O 或点命令面板的红十字，再点技能。终极技能在 6、11、16 级可学 | 点红十字，再点技能 |
| 行走和攻击 | 右键地面行走，右键敌人攻击。按 A 再点地面可沿途攻击；按 S 停止 | 轻点空地行走，轻点敌人攻击。点攻击命令再点地面可沿途攻击 |
| 施法 | 点已学的技能或按技能快捷键，再选择单位或地面。战吼和神之力量直接生效 | 点技能图标，再点目标 |
| 购物 | 在商人附近选中商人，点命令栏中的商品。选中商人时点击背包物品可出售 | 相同 |
| 镜头 | 边缘移屏、左键拖动或方向键，滚轮缩放。F1 选中并定位英雄，空格或 Home 返回英雄，小地图可定位或下令 | 单指拖动、双指缩放，轻点小地图定位，点左上英雄头像返回 |
| 新一局 | 一方遗迹被摧毁后，点击「再来一局」回到酒馆 | 相同 |

兵线每 30 秒刷新，第七波及其倍数加入攻城车。先拆同路外塔和高地塔，再拆敌方两座基地塔，即可攻击遗迹。摧毁兵营会加强对应兵线。阵亡的英雄按等级在泉水复活。

## 资源包与部署

当前试玩地址使用合包入口。冻结试玩资源从静态资源服务下载 32 包，共 45,718,626 字节。脚本、样式、入口 HTML 和清单单独计量。刷新会复用 IndexedDB 中已校验的正文。在旧清单上增量构建时，未变的成员继续使用原包和原偏移。

生产构建的 `app/` 只含入口和资源清单，`rules/` 保存服务器裁定用的通行数据与规则数据，`cdn/` 保存带哈希的 JS、CSS 和 gzip 包。CDN 对 `.pack.gz` 按 `application/octet-stream` 原样返回，支持跨源 GET。文件名包含实际压缩正文的摘要，由客户端校验和解压。设置 `DOTA_CDN_BASE_URL` 为实际静态资源前缀后，可从仓库根目录执行以下命令。

```sh
python3 -B games/dota/build/pack.py --output .local/dota/production
node games/dota/build/release.mjs --packed .local/dota/production --output .local/dota/release --cdn-base "$DOTA_CDN_BASE_URL"
```

`plan.json` 记录复用和新增对象，`receipt.json` 记录入口、资源地址及摘要。构建只写本地目录。向外部 CDN 发布前须按仓库发布规范核对现存对象及回读结果。局域网验收可分别使用 `build/serve-release.mjs` 和 `build/cdn-local.mjs` 运行应用入口和静态资源服务。

## 本地运行和复核

源码位于 `games/dota/`。将原版安装包放在 `.local/dota/source/`，将已核对摘要的英文 6.83d 地图放在 `.local/dota/research/`。第一次提取语音前，准备经固定摘要核验的 StormLib 解码辅助。源码、构建缓存、素材及验收产物均放在 `.local/dota/`。

```sh
python3 -B games/dota/build/prepare_codec.py
python3 -B games/dota/build/extract.py
node games/dota/build/serve.mjs --host 172.27.0.201 --port 43929
```

```sh
node games/dota/build/lint.mjs
python3 -B games/dota/tests/combat_assets_e2e.py
node games/dota/tests/match_e2e.mjs
node games/dota/tests/network_e2e.mjs
python3 -B games/dota/tests/match_browser.py
node games/dota/tests/match_victory.mjs
python3 -B games/dota/tests/match_soak.py
python3 -B games/dota/tests/packed_browser.py
python3 -B games/dota/tests/ramp_walk.py
python3 -B games/dota/tests/visual_combat.py
```

`match_browser.py` 在正常时钟下用鼠标和触摸选人、购物、学习和施法，并检查刷新后的资源复用。`match_soak.py` 使用独立回环服务，把测试时钟设为 24 倍。测试玩家只发合法操作，浏览器独立重演兵线、死亡、复活和拆塔，直到显示胜负，再重新开局。结果、操作记录与截图保存在 `.local/dota/validation/match/`。

Three.js 使用原版模型、材质和地形。常规操作为 12 至 20 字节，开局或恢复才传输压缩检查点。对局素材在开局前验证 SHA-256，正文保存在 IndexedDB 和本局内存中。已接入装备购买与合成、野区、肉山和平台房间的开发流程；全部 112 英雄、完整装备效果、特殊单位操作与跨设备自然完整比赛仍在开发。范围和证据见 [全英雄复刻进度](research/hero-progress.md)。

[坡道与特效依据](research/terrain-effects.md) · [原版来源](research/README.md) · [原生游戏观测](research/validation.md) · [首轮行走验证](research/first-walk.md) · [对局验收场景](tests/match-scenarios.md)
