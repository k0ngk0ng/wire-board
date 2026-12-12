# 重置版的对照与验收

- 建房封面与默认经典版均须保持原样。房主可在准备区选择三版，来宾、观战者不能更改。检查从增强AI版切回后电脑水平失效、选人和场地保留、未知版本、重复字段和缺省字段。重置版使用经典版电脑和规则，增强AI版单独验证原有设置、画布、回放和降级。
- 核对 11 名角色的全部动作、头像、特效、8 个场地的两层与动态附加物、开战和结算字图。核对透明、空白格、越界、错位、重复、原图方向、色盘、上一帧依赖、同号多个来源、镜像、图层顺序、隐藏与滚动。排除凭空补画动作、换造型、错误文字、图集溢色与封面变动。
- 魔性之森的六个树景块共用同一对象编号。检查每处可见像素归属的实际区域，包含重复图块和画面外的部分。对照草丛、脚部、阴影与血条的前后关系，确保遮挡标记不会被当作新的图层。
- 验证图集只在重置版加载，按本局角色与场地选择。下载失败、校验不通过和解码失败不得假报就绪。已就绪对局不再取图，恢复与重连不能改变规则和图形状态摘要，丢失像素层不能卡死操作。
- 记录桌面、手机和平板横竖屏实际浏览器画面、切换操作、键盘和多指操作。核对 HUD、场地、同人异色、冲刺、跳跃、特效、终局和四人局的可见情况。用现有按键记录和相同场地、人物及种子核对两条渲染通道。

## 本地复核

使用独立工作树中已校验的资源，按[游戏版本验收场景](modern-failures.md#复跑)的命令准备 `trace.json`、`mixed.json` 和客户端运行文件。将 Chromium Headless Shell 的路径赋给 `CHROME_BIN`。在仓库根目录执行以下命令。

```sh
out="$PWD/.local/yuyuhakusho/remaster"
mkdir -p "$out"/{tmp,cache,telemetry,probes,logs}
export TMPDIR="$out/tmp" GOTMPDIR="$out/tmp" GOCACHE="$out/cache" TEST_TELEMETRY_DIR="$out/telemetry"
YUYU_REMASTER_TRACE=1 go test -count=1 -run '^Test(Remaster|ModernRoomEdition|ModernLayerOutput)' ./games/yuyuhakusho/server ./games/yuyuhakusho/runtimebridge
node --experimental-strip-types --test games/yuyuhakusho/tests/*.test.mjs
YUYU_REMASTER_TRACE=1 node games/yuyuhakusho/tests/modern-browser.mjs
```

服务端为八个场地写出实际对战窗口。浏览器验证分包、键盘、多点触控及原有两版行为，截图和结果保存在 `.local/yuyuhakusho/modern/` 的 `remastered-*.png` 与 `browser.json`。重置版由已确认的角色与场地确定图集，实测只统计就绪后的额外请求。
