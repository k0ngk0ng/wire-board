# 乐境网页验收

先覆盖以下故障，再实现网页。

- 首页残留旧品牌或跨游戏房间。已下架游戏出现，顺序与服务端不符，封面错配，分类、搜索、收藏和浏览器前后退失效。无结果不能清除，未开放的功能无响应或进入收费流程。
- 下载没有读取所选程序、首屏下载全部运行时、失败仍进大厅、取消后跳转、重复下载、切换页面被强行拉回、重试丢失进度，刷新后未验证本地资源。开局遗漏对局资源或者提前确认加载。
- 大厅混入其他游戏的房间或存档。重复选游戏、创建错游戏或错误人数，密码、邀请、观战、离开、准备、电脑、开局、结算和返回失效。账号间共享私有收藏或历史。
- 320 px 触控、平板、横屏和桌面导航缺失或溢出，遮住游戏画面，原生 UI 被平台选择器覆盖。对比度不足，弹窗和全屏不可操作，表单或快捷方式失效。
- 验证使用本地 Go 平台、独立 SQLite、生产游戏注册、Vite 资源清单、真实 Chromium 及其触控模拟。使用已准备的本地公开游戏资源、仙剑和红警规则包及魂斗罗运行时凭据。设置 JOYVERSE_PLAYWRIGHT 为工作区 Playwright 或 playwright-core 入口，JOYVERSE_CHROME 为浏览器可执行文件。运行 node web/tests/joyverse-browser.mjs。截图与记录保存在 .local/_common/joyverse/verification/，临时服务和浏览器自动清理。使用 `JOYVERSE_PORT=56759 node web/tests/joyverse-browser.mjs --serve` 在回环地址预览。预览使用独立的 `.local/_common/joyverse/preview-data` 保留测试账号。静态原型使用 `JOYVERSE_HTML_PORT=56760 node web/scripts/export-joyverse.mjs --serve` 在另一回环端口独立运行，和真实应用隔离。

## 完整复跑

- 需在本地按项目构建流程备好 `.local/web-public`、`web/dist/contra-delivery.json`、`.local/_common/room-capacity/runtime/pal` 及 `.local/redalert/verification/delivery/server`。已发布而未保留在本机的独立素材不由测试脚本自动下载。
- 使用 `node web/tests/joyverse-browser.mjs --rooms` 逐款验证 1440 px 和 320 px 下的下载、创建、等待区、文本对比、页面宽度和离开。浏览器测试在独立的配置目录和本机数据库中运行。五子棋验证普通页面开局、全屏落子、结算与回房，国际象棋验证加入真人房间。控制器、许愿池、聊天、排行榜只验证公共界面。
- 使用 `BROWSER_ENGINE=chromium node web/tests/resident-assets-browser.mjs "$JOYVERSE_PLAYWRIGHT" "$JOYVERSE_CHROME"` 复跑工作线程缓存、重启、媒体读取和故障用例。验收报告见 `.local/yuyuhakusho/resident-assets/chromium-result.json`。

访客与社交入口按[访客入口与好友验收](auth-page-scenarios.md)执行。登录前验证公开商店展示服务端的上架顺序、搜索、详情、关闭登录和注册，登录后使用不同测试账号操作好友列表、查看战绩与管理申请。公开接口不返回玩家、存档或房间数据。

## 单文件离线原型

在已恢复公共封面后运行 `node web/scripts/export-joyverse.mjs`，再运行 `node web/tests/joyverse-static.mjs`。产物位于 `.local/_common/joyverse/Joyverse.html`，验收从磁盘直接打开，浏览器上下文离线。防止图片、外部字体或接口需要网络，演示表单收集真实账号，错用线上数据，入口无法关闭，个人资料误显示好友管理，下载等待远端或视口溢出。界面使用应用的公共组件，账号、房间、社交与下载均为本地示例。

## 平台配色

- 先验证商店主区、侧栏、下载栏、推荐卡、选中的导航、分类、输入框、头像、进度槽及次要文字的灰阶是否和参考图一致。按钮不可出现多种蓝色，蓝底小字须可读。
- 好友面板及侧栏的游戏中、在线、离线状态分别为品牌蓝、白色、灰色。愿望单保留实心与空心区别。积分通过正负号、状态通过文案、图标和网络格数区分。
- 检查访客、登录、玩家资料、好友、房间列表、等待区、聊天、公共玩家栏、结算、设置和管理后台的实际前景、背景、轮廓及边框，包括伪元素。跳过游戏图像、牌面、游戏自有操作区和有玩法含义的席位标记。验证独立 HTML 同样使用新色板且离线无请求。
- 浏览器检查随 `web/tests/joyverse-browser.mjs --rooms` 和 `web/tests/joyverse-static.mjs` 两条入口运行，结果写入各自报告的 palette。颜色字面量检查覆盖公共样式文件，不扫描混合游戏规则与素材的通用旧样式，实际渲染检查覆盖其平台层叠效果。
