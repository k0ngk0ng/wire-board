# DotA 平台控制器桥接

运行 `node games/dota/tests/controller_bridge_e2e.mjs`。测试使用平台 KeyboardController、PhysicalController 和真实 iframe 启动脚本，在内存中给定页面焦点、设置响应、受控输入边沿和仿真 Gamepad API。输出写到仓库内 `.local/dota/validation/controller-bridge/result.json`。真实浏览器房间、用户设置 HTTP 往返和硬件检查另验。

## 失败场景

- 当前玩家必须取 room.you 对应的席位。观战、空席位、无身份、权限撤回和切换账号不能读取其他用户的配置。禁止通过首位玩家兜底。同一用户并行加载只发一次请求，迟到的旧账号和低版本响应不能覆盖当前设置。
- 只接受 game:dota 的 game 布局和指定用户设置事件。设置未到达时保留 undefined。清空主键或替代键、恢复默认值、只有空技能键位都要保留原值。给 iframe 的绑定只含 keyboard、keyboardAlt 两个字段。
- 页面焦点按键、快速点击、双键同动作、Shift 追加、Ctrl 数字编队、输入法、重复按下、弹窗、文本编辑和焦点切换。iframe 内部键盘由客户端处理。外层不得转发第二次或伪造键盘事件。
- 复用平台的 data-game-focus 焦点恢复。父页面按住 Shift 时，手柄按下沿也须带上追加标志，松开 Shift、失焦或打开弹窗后不能保留旧标志。
- 标准手柄、稀疏索引、非标准映射、重连、断开、失焦切回、设置关闭、输入禁用与释放后恢复。真实控制器未回中前不能触发，按住不连发，多来源合按不重复触发。
- 只接受同源父窗口及正确通道的消息，拒绝非法动作、跨源和串局消息。同步事件内读取本次修饰键，事件结束立即清空。清理后不得保留监听器、轮询或绑定。
