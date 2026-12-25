# 六张确认地图接入

原始地图与导航按 `games/cs16/assets/community-sources.json` 固定仓库、提交、路径、Git blob、字节数和 SHA-256。沿用初始归档的三张官方图，社区图来自具有相同 BSP 身份的归档。地图作者和 Valve 的原有权利不受项目许可证影响。

| 地图 | 目标 | 导航 |
| --- | --- | --- |
| `de_dust` | 爆破 | PODBot v7，原 hull 检查 |
| `cs_italy` | 人质营救 | PODBot v7，原 hull 检查 |
| `de_nuke` | 爆破，上下层 | PODBot v7，原 hull 检查 |
| `fy_pool_day` | 原图爆破区、泳池与地面武器 | PODBot v7，原 hull 检查 |
| `awp_india` | 回合歼灭、专用出生装备、两队禁购 | PODBot v7，原 hull 检查 |
| `cs_mansion` | 人质营救 | PODBot v7，原 hull 检查 |

`awp_india` 的 `game_playerspawn` multi_manager 在出生时触发 `stripper`，一秒后触发 `equipment`。独立规则保存本生命的待执行帧，恢复和下一回合均保持这一语义。装备为 AWP、小刀、30 发备弹、防弹衣与头盔。`info_map_parameters.buying=3` 同时禁止两队购买，电脑沿用同一接口。原 `fy_pool_day` 存在 `func_bomb_target`，因此不能按前缀将其标记为纯歼灭。

存储兼容代次升级为 23。旧版本的地图目录不认识新增的六个地图 ID，已经写入新图状态后不能用旧镜像自动回滚。保留更新前的在线数据库备份，失败时使用兼容镜像恢复。旧地图的规则摘要保持，现有旧图对局不因此失效。

Italy 的 WAD、酒瓶和鸡模型，India 的 TrainYard 天空，以及 Mansion 的水纹和城市天空随同转换。Pool Day 有四个原始面引用 BSP 中空缺的 miptex 槽，保留实际面多边形、碰撞 hull 与默认混凝土材料。绘制沿用转换器对原空纹理槽的跳过行为，未合成替代贴图。

增量入口为 `python3 -B scripts/cs16/build_assets.py --output .local/cs16/expanded-assets --add-maps de_dust cs_italy de_nuke fy_pool_day awp_india cs_mansion`。仅增加六图和 Italy 的两种装饰模型，旧六图、原模型与全部声音资源保持。资源按原内容地址复用，不将 BSP、MDL、WAD 或公开绘制载荷放入 Git。

验证入口包括 `python3 -B scripts/cs16/test_expanded_maps.py`、Go 的 `TestExpandedMapSpawnsAndLoadoutE2E` 和 `TestNaturalTenSeatClassicMapMatches`、前端测试，以及 `node games/cs16/tests/expanded-maps-browser.mjs`。浏览器入口使用 `.local/cs16/tmp/expanded-site/` 下由实际模块构建的隔离页面与编译后的既有浏览器夹具。

实际结果保存在 `.local/cs16/verification/new-maps/`。六张新图分别通过桌面、320 像素手机、横屏手机和平板的原生 Chromium 操作，保留选图、实景截图和权威输入确认。触屏模拟不代表真机测试。全部十二图的十席电脑对局由正式规则自然结束，未注入胜负。第一次混合执行时的压力结果单独保留，重跑只针对该项，不更改门槛。
