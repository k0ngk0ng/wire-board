# DotA 命令与物品提示契约

迁移旧用例时保留原始购买、快捷键、位置、图标、冷却及操作校验。命令与有物品的背包按钮使用 `data-tooltip-title` 保存旧标题和换行说明，第一行与 `aria-label` 相同。不能保留浏览器原生 `title`，包括空属性。背包空位只承担放置操作。iframe 名称、房间设置、英雄属性和计分板数据的 title 不在本次调整范围内。

## 受影响场景

- `shop_prices_e2e.mjs` 使用真实商店报价和操作编码，金钱充足、不足、死亡和禁用按钮均检查名称、价格及无原生提示。内存按钮应能检测 DOM 属性和属性赋值两种路径。
- `command_slots_browser.py` 与 `controller_room_browser.py` 检查学习、普通技能和替代技能、物品默认快捷键、改键、替代键、清空及恢复。第一行保留快捷键，说明文本不参与按键等值检查。
- `inventory_room_browser.py`、`equipment_browser.py` 与 `equipment_browser_scene.mjs` 检查换格后按当前格位显示的快捷键，动力鞋和黑皇杖变档时同步名称与图标。默认六格按 7、8、4、5、1、2 的数字小键盘键位。
- `hover_cleanup_scene.mjs` 的商店出售按钮使用“出售”及物品名，售出后不能残留按钮或旧名。
- `circle_browser_scene.mjs`、`ancient_apparition_browser.py`、`riki_scene.mjs` 与 `bristleback_browser_scene.mjs` 保留原版说明、充能数、技能可用性检查，防止迁移时只留下标题。
- `roster_browser.py` 检查酒馆按钮名称、槽位和可选性，不能回退到浏览器原生提示。

## 复验

运行 `node games/dota/tests/shop_prices_e2e.mjs --tooltip-contract`。新旧 HUD 的命令契约检查输出放在本仓库 `.local/dota/validation/command-tips/contract/`。真实浏览器和平台用例由主流程在新版资源接入后统一运行。

复查平台音频和动态按钮时，先检查真实点击触发的平台 GameAudio.unlock 返回成功、音轨已准备且没有解锁错误。DotaSound 已由平台音频通道驱动。自动施法开启时改变原生技能等级，新按钮要显示该等级，粒子实例和已播放时间不应重置。英雄学习和施法键不可出现相互覆盖的旧标识。按 A 后在渲染帧检查悬停对象和准星，必须维持原指针与相同敌方目标。随后失去、恢复视野都应同步改变准星。战吼状态说明的标题应用原引擎的状态类别颜色。
