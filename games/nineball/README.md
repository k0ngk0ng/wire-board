# 九球对决

两名玩家轮流击球，支持添加电脑、托管、手动接管和观战。先碰当前最小号码球，可借球打进 9 号获胜。犯规打进 9 号时对手获胜。采用交付版的简化规则，不包含加塞、推杆、三次犯规负或长期存档。

## 接口和计时

接口包基线为 `3cf43e5d526aa5e73e5d563868d4c3823a09ac00`。平台使用 `games/registry.go` 中的 `nineball.Module()` 和本目录的 `controls.json`。前端入口为 `web/catalog.tsx` 和 `web/module.tsx`。无需新增依赖。

房间固定为两席，选项为 `{}`。Go 规则包校验席位、阶段、参数和手数。每次瞄准或摆球有 60 秒决策时间。出杆后转为 `rolling`，玩家和电脑都不能继续提交。各端按平台时钟采样同一组球位，系统时钟到期后按已保存的碰撞结果切换回合或结束。手数在停球和放置母球时递增。活动快照格式为 1，时间单位为 Unix 毫秒。

| 动作 | 示例 |
| --- | --- |
| 瞄准并出杆 | `{"type":"shoot","angle":0,"power":85,"ply":0}` |
| 自由球放置 | `{"type":"place","x":45000,"y":45000,"ply":1}` |

角度是顺时针的十分之一度，向右为 0。球位用百分之一像素的整数保存。服务端按席位返回 `canAct`，旁观者的值始终为假。详见[规则与失败场景](../../rules/nineball.md)。

## 操作和资源

点按或拖动球桌瞄准，调节力度后选择「出杆」。自由球时先在台面上选择空位，再选择「放置母球」。聚焦球桌后用左右方向键调整角度、上下方向键调力度，Q 和 E 微调，Enter 确认。自由球阶段方向键移动预览位置。改键和手柄映射通过平台控制器设置维护。

球桌、球杆、球体和目标栏使用用户交付的 32 项素材。按用户确认，封面复用交付包中的图片，居中裁切成 480 × 285。素材路径、许可说明和校验值见[资源清单](assets/sources.json)。正式版加载内容地址，本地无 CDN 配置时读取已恢复的素材。素材正文不进 Git。

## 复验

在根目录执行，先按平台流程恢复依赖和本游戏素材。浏览器验收另需设置 `PLAYWRIGHT_CORE`（Playwright Core 的 index.mjs 路径）和 `CHROME`（Chromium 可执行文件路径）。本地浏览器构建使用平台页面、真实模块加载器和九球素材，服务器使用临时 SQLite 数据库。

```sh
. scripts/env.sh
mkdir -p .local/nineball/tmp .local/nineball/verification
export TMPDIR="$PWD/.local/nineball/tmp" GOTMPDIR="$PWD/.local/nineball/tmp"
python3 -B scripts/check_game_boundaries.py
python3 -B scripts/ci/scope.py run --game nineball --backend
go test -race -count=1 ./games/nineball/...
node games/nineball/tests/build.mjs
NINEBALL_BROWSER=1 go test -count=1 -timeout=5m -run '^TestNineballBrowser$' -v ./games/nineball/tests
```

浏览器结果和截图保存在 `.local/nineball/verification/browser/`。双人场景验证犯规、自由球、重连和球位一致。人机场景覆盖桌面、手机和平板浏览器视区、触点取消、旋转、全屏、手动出杆和托管完局。模拟视区不能证明实体设备兼容性。
