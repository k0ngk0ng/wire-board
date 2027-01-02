# 乐境工作室

## 第一次做游戏

1. 首页选「新建游戏」或「修改游戏」。新建时写一个名字，修改时从「我的游戏」打开现有文件夹，也可以从「平台游戏」选一款创建自己的副本。第一次创建时选择保存位置，工作室会新建文件夹。
2. 用一句话描述想法。例如「两个人轮流点亮星星，谁先连成五颗就赢」。选好本机的 AI 后点「用 AI 打开」。工作室会把需求、工程位置和开发要求整理成提示词，复制到剪贴板并打开工程。也可以只复制提示词，自行选择工具。
3. 在 AI 里核对打开的文件夹和提示词，确认后再发送。工作室只尝试填入能确认属于当前工程的空白对话框。输入框仍为空时，Mac 按 ⌘V，Windows 按 Ctrl+V。命令行工具请在 AI 已启动后手动粘贴。不要把提示词粘贴到命令行解释器。没有可用工具时，可以打开游戏文件夹，交给自己安装的 AI 编辑器。
4. 等 AI 修改并保存文件后，点「AI 已改完，检查游戏」。通过后可以试玩并提交审核。检查未通过时，点「请 AI 修复」生成包含诊断的任务，等 AI 保存后再检查。
5. 在提交页核对作品与封面，点「登录乐境账号」。确认提交前不会上传。审核通过后即可上架。
6. 提交后，当前作品进入「等待审核通过」页。点「做其他游戏」可以继续创作，也可以直接退出工作室。从首页「审核进度」登录提交时的账号，随时查看各款游戏的进展，无需打开原文件夹、重新检查或上传。

从工程菜单进入「我的游戏与工程文件」可以看代码、配置版本、管理素材和导出 ZIP。用「返回创作向导」继续同一工程。作品列表仍保留入门向导和回合制等模板。

## 随工程保留的开发规范

所有新建模板与源码副本都包含固定的 `SKILL.md`。工作室将平台里适用于独立创作的规范带入工程：测试先行与可重复 E2E、整数和定点边界、电脑与托管、PC 与手机平板交互、布局与无障碍、权限与工作区、素材来源、按需加载、平台音频、原版证据、原包审核和版本保持。即时模板在同一文件附加完整规则预测、权威同步与流畅度专题。

即时输入在同局同席位保持已发序号，恢复、临时失能或清队列不得退号。新输入不得用旧编号配不同载荷，同编号重试须同载荷且幂等；旧连接或旧恢复代次的回调不能清除或取消新输入。接收确认／ACK 与规则已应用／Applied 分开核对。

`AGENTS.md`、`CLAUDE.md` 和开发、修复、补测试的 AI 提示词都会引导读取该 skill。规范使用工程相对路径，不包含平台内部部署路径、业务域名或凭据。旧工程升级固定接口与指导时先展示明确差异，保留作者任务书、规则和游戏代码，并提供撤销；不能为适配新模板强行套入无关示范玩法。

规则文字、自动检查和实际验收各有范围，不能以文件存在代替通过：

| 范围 | 验证方式 |
| --- | --- |
| 测试先行、玩法与原版核对、界面表达 | AI 开发流程、可复跑记录与人工审核 |
| 目录、接口、受限依赖、固定契约和源码检查 | 工作室检查与隔离重建；按实际检查范围报告 |
| 规则、权限、电脑、边界与重演 | 可执行游戏测试与宿主契约 |
| 键鼠、触屏、横竖屏与完整操作 | 实际宿主的设备与交互验收 |
| 即时流畅度、容量与时钟 | 可信宿主经鉴权、版本校验、输入排队、规则执行和投影路径的单房及多房实测；包含原生输入、实际画面、连续推进、延迟抖动及快慢端 |
| 原包与发布身份 | 原包、构建、工具链和证据摘要绑定，审核与上架分别确认 |

示范测试可以随新玩法更新，受保护的 `server/module_test.go` 通用宿主契约仍须保留。流畅度缺证据或超标会退回，工程自行填写通过没有效力。裸规则算力或输入 ACK 不能代替真实路径的容量与时钟验收。性能优化须明确等价边界，保持输入接受与拒绝、幂等、版本绑定、房间与席位隔离、状态和可见投影的语义。本机检查、正式复验、审核通过和已上架是不同状态。

## 自动更新

工作室 0.9.0 起，启动时和运行期间每 30 分钟自动检查更新。Mac 在「工作室」菜单、Windows 在「帮助」菜单选择「检查更新」可查看当前版本及下载进度。准备好后可以在首页重启使用新版，也可以正常退出，下次启动时自动启用。工作室不会为更新强制关闭工程。旧版 0.8.2 及以前需先安装一次新版。

工作室独立访问 `/studio/stable/{platform}/latest.json`，仅下载由发布环境配置的 CDN 上与签名摘要对应的 ZIP。更新清单由独立的 Ed25519 密钥签名，包含产品、平台、渠道、版本、包长度、摘要、包和入口程序签名。启动前逐个验证应用文件，macOS 同时检查应用签名。首次启动失败时退回上次可启动版本。安装入口与更新缓存分开，Mac 缓存在 `~/Library/Application Support/JoyverseStudio/Updates`，Windows 缓存在 `%LOCALAPPDATA%\JoyverseStudio\Updates`。官网使用项目签名，系统可能提示未验证开发者。

## 在电脑上开发游戏

在「工作室」选择「下载工作室」。macOS 13 及以上的 Apple 芯片电脑打开 DMG，将 `Joyverse Studio.app` 拖入「应用程序」。Windows x64 请完整解压 ZIP，保持文件夹结构，双击 `Studio.exe`。工作室使用项目独立签名，系统可能提示未验证的开发者。游戏预览使用系统 WebKit 或 WebView2。

1. 从工程菜单进入「我的游戏与工程文件」，选「空白工程」、回合制、即时游戏或已有游戏，再选保存位置。空白工程自带最小动作、受保护的测试骨架、平台类型、协作说明和许可，双方确认即可验证运行环境。回合制工程提供双人取石示例。本地开发版的即时模板提供双人竞速示例，支持检查和试运行。以前在网页或旧工具中保存的草稿，先在原处导出 ZIP，再用「导入 ZIP」打开。
2. 点「项目设置」进入项目中心，设置标题、作品 ID、版本、人数、已登记的封面、介绍、速查和给 AI 的任务书。保存到 `studio.json`，人数范围需要与 Go 及 React 入口一致。修改已有作品时保留作品 ID，提交过的版本需要递增版本号。原游戏的 source 和模块标识保留。
3. 左侧按组显示工程文件，可折叠分组、查找文件或只看「改动」。编辑区显示相对路径、行号、光标位置和保存状态。需要时再展开「AI 协作」或底部输出。直接编辑源码，或点「打开方式」从当前工程启动设备上安装的 Codex、Claude Code、DeepSeek Harness、编辑器、Finder、文件资源管理器或终端。Mac 可手动添加命令行工具。启动前先保存当前文件，打开应用不发送任务。内置编辑器支持新建文件和添加图片。AI 可以直接读写同一文件夹。切回工作室或点「重新载入」查看外部修改。保存发生冲突时，先把自己的修改复制出来，再重新载入并合并。
4. 在「AI 协作」中写下目标，选实现需求、解决问题或补充测试，点「复制 AI 任务」。把任务粘贴给你自己的 AI。工作室不会自动发送源码或读取模型密钥。任务包含本机路径、改动和诊断，请先核对。三个新建模板的固定 `AGENTS.md`、`CLAUDE.md`、规则约束和 `server/module_test.go` 随 ZIP 保留。新增测试可写入 `server/rules_test.go`。现有游戏副本沿用本地生成的辅助文件。任务书随包交给构建服务和审核人，不出现在商店。不要填入密钥。
5. 可运行工程点「试运行」打开独立的游戏窗口。回合制工程可轮流操作各席位，也可以点「电脑走一步」。即时工程按最大人数试运行，玩家控制第一个席位，其余席位由电脑控制。提供准备区的作品可在开赛前选人和设置规则，再点「开始对局」。声音默认关闭，点击扬声器或「开启声音」可试听。修改并保存后再次点击试运行即可重建。点「检查」会核验原工程、许可、目录和来源，编译 Go 规则、打包 React 界面，运行受限的 WebAssembly 规则和整局电脑对战。底部显示当前步骤、耗时与对局进度，可取消后重试。
6. 在编辑器顶部或「项目中心」点「提交审核」，登录乐境账号。平台根据作品 ID 和作者账号显示「发布新作」或「更新作品」。只有作者可以提交原作品的新版本。若 ID 已属于他人，可在分发许可允许时选择「另存为新作」，新文件夹的独立 ID 和 1.0.0 版本不会改写原项目。核对封面来源、作品名称、版本、素材登记和原包大小，再点「确认并提交审核」。工作室自动检查并上传当前原包。原包包含源码、素材和 AI 任务书，请提前移除敏感信息。提交不需要先导出 ZIP。
7. 本机检查和上传时可以点「后台运行」切换游戏。平台收到原包后，已提交的作品进入只读等待页。排队、平台复验和人工审核期间暂停修改该作品。其他游戏不受影响。等待页和审核进度窗口每 20 秒刷新，也可以手动刷新。重启后请从首页「审核进度」登录原账号。使用旧版工作室提交的作品也能从这里查到。
8. 复验失败时按记录修正，重新确认原包。人工退回后，保留作品 ID，在「项目中心」提高版本号再提交。批准后平台直接启用核验过的版本，玩家可从商店获取。作者无需合并代码或另建安装包。

「工程」菜单与项目中心保留 ZIP 导出，适合备份和迁移。本机检查通过后可在项目中心保存快照。快照在工程内的现有目录 `.studio-versions` 中保存，同版本不可覆盖，恢复会创建独立目录，快照目录不随原包上传。登录只在当前工作室进程中有效。

## 封面、素材与项目管理

使用作者提供的第三方图像时，可以在 `artwork` 中使用 `LicenseRef-User-Provided`，并填写 `source` 和 `notice`，记录原始来源、摘要和原权利声明。素材仍需经过格式、字节数和 SHA-256 校验，并随原包接受平台审核。该登记不改变原始素材的权利归属，也不将图像纳入项目代码许可证。缺少来源、权利说明或不识别的登记类型会阻止提交。

桌面开发版允许在工程清单的 `artwork` 中以 `LicenseRef-Local-Only` 标记仅限本机使用的图片。仍要登记路径、字节数和 SHA-256，图片仍须通过类型和内容校验。此类工程可在本机检查、试运行、导出和重新导入。ZIP 包含这些图片，备份请留在本机。桌面端在请求平台复验和送审前拦截这类工程，服务端独立拒收。图片导入按钮仍只接受已确认具备分发授权的素材。

作者更新已上架作品时可沿用原封面。改编已有游戏时，工作室识别并核对未被修改的模板封面。看到「沿用已上架封面」或「沿用模板封面」即可继续，无需重复选图。全新工程首次发布时需提供有权分发的封面。需要添加或更换时，可在提交窗口点击「选择封面」，或者从编辑器「工程」菜单选择「添加图片」，再在项目中心选择已登记的图片。添加图片时须确认分发权限。可选择按 MITNC-1.0 分发，也可选择「保留原权利声明」，填写来源和原权利声明。后者在 `studio.json` 中使用 `LicenseRef-User-Provided`，登记来源不会变更图片的权利归属。支持 PNG、JPEG 和 WebP，每张最多 8 MiB，整个 ZIP 最多 24 MiB。工作室把图片复制进工程并登记相对路径、字节数、SHA-256 和授权，提交时与代码一同上传。未登记的外部文件不自动上传，模板自带的受保护素材须保留原样。

左侧「我的游戏」每行的「…」菜单中，「从列表移除」只清掉最近记录。移到系统废纸篓或回收站会移动整个工程目录和快照，操作前请核对完整路径。删除不会撤回已提交版本或删除线上作品。

允许在游戏 web 目录添加 .test.ts、.test.tsx、.spec.ts 和 .spec.tsx 文件，使用 node:test、node:assert 和 node:assert/strict。编辑器可查看和修改这些文件，平台在隔离容器中检查类型并运行测试，游戏运行入口不得引用测试文件。测试失败后可在提交窗口的审核记录中查看诊断。

## GitHub 隔离复验

正式服务使用独立的 `STUDIO_TOKEN` 签署平台凭据，另用至少 32 字节的随机 `STUDIO_ACTIONS_TOKEN` 认证临时运行器。后者单独配置到同名仓库密钥。`STUDIO_CATALOG` 指向已核对发布摘要的只读模板目录，不配置 `STUDIO_URL`。正式机不运行构建容器，不持有 Docker 套接字。队列保存在平台数据库。可选的 `STUDIO_DISPATCH_TOKEN` 只用于触发本仓库的 `studio-verify.yml`。未配置或触发失败时由 GitHub 定时领取。计划每五分钟检查一次，实际启动时间由 GitHub 决定。

运行器从仓库变量 `PUBLIC_ORIGIN` 获取平台地址。空队列跳过准备环境。只有受信任的 main 工作流领取任务，领取票据限时、单次使用，并绑定原包。两个独立构建分别验证测试、设备、回放和真实房间，构建结果相同才回传。平台核对摘要和票据，在同一事务中保存产物、签发验收凭据和转交审核。管理员从网页工作室「提交与审核」查看依据并批准或退回，普通管理员只能审核别人的作品，永久管理员可审核自己的待审版本。服务启动只加载正式版和现有房间锁定版本，回滚时才加载其他历史版本。

更新已上架作品时用原作者账号打开原工程，保留作品 ID 并递增版本号。重新从模板创建的工程会获得新 ID，须改用独立名称。受托接续内置游戏的工程沿用原版入口和封面。平台会拦截同名副本，审核不会按标题猜测更新目标。

部署方首次接续已上架的永久管理员作品时，在私有配置中将 `STUDIO_ORIGINALS` 设为 `原游戏编号=已批准原包的完整SHA256`，多个条目以逗号分隔。先在隔离环境验证新旧局。服务验证当前版本并持久登记后，后续同工程版本走正常审核，无需调整配置。首次接续仅支持接口、人数和计时等能力兼容的独立模块。

私有兼容验收使用临时目录中的 `original.zip`、`compiled.json` 和 `identity`，分别为封存原包、已复验产物及其身份摘要。构建隔离站点前设置 `STUDIO_PUBLICATION_FIXTURE` 指向该目录以准备旧局资源，配置隔离的 `STUDIO_CATALOG`、`JOYVERSE_CHROME` 和 `JOYVERSE_PLAYWRIGHT`。先运行 `node sdk/studio/tests/site.mjs`，再运行 `go test ./internal/server -run '^TestStudioPublication$' -count=1 -v`。仅使用本机临时数据库，报告位于 `.local/_common/studio/results/publication/`。

复跑验收时，在 GitHub Actions 选择 Studio isolated verification，手动运行时选中 exercise。该模式使用临时数据库和内置示例。桌面端测试构建可把 `STUDIO_TEST_ORIGIN` 指向指定的 IPv4 回环测试端口。使用 `node sdk/studio/tests/submission.mjs <核心> <记录目录> <隔离平台地址>` 验证直连及故障处理。测试构建的 `STUDIO_WELCOME_CASE=review` 使用专用测试目录、隔离测试作者和密码。两端分别运行 `review-ui.mjs <记录目录> macos|windows queued`。退出工作室后使用隔离运行器处理队列，按两个摘要记录 `closed-studio.json`，再用 `approval.mjs <记录目录>` 验证审核工作台和商店。

`exercise=true` 保留完整六个 Fluency fixture：`normal`、`broken-input`、`idle-phase`、`unstable-response`、`trial-disabled`、`trial-recovery`，以及原契约和隔离队列 Pipeline。五个负例必须留下各自精确因果拒绝的实际凭据；泛化的 ready 错误、超时、空报告或单纯 job 成功不能替代。

每次输入使用服务端建立的独立克隆对照，回执分别读取并绑定两路实际初始规则帧与完整规则正文摘要，报告保留 `initialFrame` 和 `controlInitialFrame`。克隆初帧必须相等；两条连接稍后收到的投影帧分别保留真实值，不能要求独立网络的接收相位相同。画面与因果规则帧在同次 RAF 采集，各自须覆盖原生输入前25毫秒内至后300毫秒，并通过原有推进、可用性和恢复检查。正常网络、延迟抖动与快慢端的六行、每行30次输入和3个guard、所有响应、画面、时钟和执行预算保持不变。原生输入后的失败不得回填或重试。

两席的暂停克隆在原生观察前并行准备，随后按席位依次释放一对 actual/control 世界，全部工作共享原 2 核预算。最多四个 actual/control 浏览器 context 固定绑定席位与角色，每次新建页面、sandbox iframe、WASM 实例、会话和克隆。旧页面关闭后清理 cookie 和权限；下一次全新空白页面先完成可信来源存储清理，再出租、安装会话及加载作者代码，不额外创建清理页面。清理或关闭失败保留失败，退役回调不得进入下一次试验。来源初始化 context 先关闭，再使用测量 context，数量不叠加。准备项绑定房间、席位、网络条件、输入索引和相位，不能跨范围使用，准备失败和未使用项均清理。每个完整网络条件结束保存一次原始报告检查点；超时或只有部分行的报告仍然失败，不能用于审核。

定位正常样本错误时，可选择 `normal_diagnostic=true` 并保持 `exercise=false`。两者默认都是 false，同时选中会在队列轮询、安装和构建前失败。诊断只执行原 `normal` fixture 的编译与测量，内部仍完整覆盖 normal/delayed/mixed 三条件、六行、每行30次原生输入与3个相位 guard，不执行其余五个 fixture 或 Pipeline，也不领取生产队列。诊断与完整 exercise 共用 test 并发组、同一个30分钟 job和15分钟命令总预算；不接受自定义 Go 正则或单网络条件筛选。

诊断 artifact 名为 `studio-sdk-normal-diagnostic-v<runID><attempt>`，其中 `verification-mode.json` 的 `mode` 为 `normal-diagnostic`、`eligible=false`、`expectedFixtures=["normal"]`，并绑定 `source`、`runID` 和 `attempt`。它只用于诊断，不能作为审核或原生完整验收依据。完整 exercise 的 artifact 名继续使用 `studio-sdk-acceptance-v<runID><attempt>`，metadata 的 `mode=exercise`、`eligible=true` 只表示可以继续核验完整六门，不代表通过。审核驱动须同时核对工作流入口、实际完整六门与五个因果负例、原始报告及构建绑定，不能只信 metadata 自报；必须拒绝诊断入口及 `eligible=false` 材料。

规则服务器、浏览器与克隆合计保持2核，仍使用原内存、进程和时限。normal-only诊断另保存只读的 `cpu.jsonl`，记录同一受限容器的cgroup CPU限流、内存及按进程角色分类的CPU ticks/RSS；不读取环境或请求正文，不向容器注入进程，不在外部执行规则或渲染。缺失指标记为不可用，不能补零；该文件只辅助定位，不能作为通过证明。

## 网页工程与审核

即时工程规划预测余量时，需要区分最后确认帧在消息到达时的年龄，以及新输入到权威端仍需的时间；最后确认帧尚未外推到当前权威时间时，不能只用半个RTT覆盖这两段。规则预测与显示缓冲分别设定上限，以真实规则回包核对支持范围和已经执行的帧。修改同步算法或协商范围后，保留旧失败证据并按原设备、网络和流畅度预算重新验收。

「我的游戏」管理本机草稿和已登录账号的线上记录。网页「版本管理」可保存本机快照，恢复时生成独立草稿。网页快照不代表通过检查。「发布清单」区分本机配置、平台验证、原包复验与人工审核。

连接可用构建节点后，作者可从已通过验证的作品「邀请内测」。其他玩家登录后从「加入内测」输入邀请码，满员后分别操作自己的席位。重新输入邀请码可恢复原席位。测试不计分，不分发源码，作者结束、退回、原包被替换或 10 分钟没有有效操作后关闭。作者在「提交与审核」可切换已批准的同一作品历史正式版，新房间使用所选版本，已有对局保持原包。

在平台的「工作室」里选一款工程，点「创建副本」。要交给自己的 AI 或外部编辑器，可以下载工程。完整工程保留游戏的 Go、React、测试、素材和许可，附有只读的宿主类型定义。作品名称、作品 ID、版本、人数和默认选项都保存在 `studio.json`。修改同一作品时保留作品 ID，并在上次提交后提高版本号。

「AI 提示词」提供实现需求、修复错误和补充测试三种任务。输入本次目标后，工作室会加入当前工程的接口、改动路径和最近一次验证诊断，供你复制到自己的 AI。工作室不会替你发送内容或索取模型密钥。复制前请检查自己的输入，自动脱敏只能识别常见凭据格式。

以下是使用独立构建节点的网页兼容流程。未开放时可以继续下载、编辑和导出。服务可用时，在平台工作室里导入 ZIP，登录后点「验证工程」。验证会把原包传给隔离构建服务。失败时可下载报告，修复后重验。通过后可以试运行，轮流操作各席位或让电脑走一步。点击「提交审核」后，平台使用同一 ZIP 独立复验。审核员可查看验收依据、下载原包、试运行、退回或批准。批准后的作品可直接创建房间。修改代码或素材会撤销当前编辑器中的通过状态。

## 玩家云存储

需要在下次开局读取个人最高分、装备或关卡进度时，在工程的 `games/<source>/server/module.go` 中接入玩家云存储。平台根据作品 ID、正式房间中的真人账号和槽名定位记录。同一账号换设备、换座位或更新作品后仍能读取。另存为新作品会使用独立记录。

[取石示例](starters/turnbased/server/module.go.in) 在每局结束时累计个人完成局数。接口定义见 [player_data.go](../../internal/gameapi/player_data.go)。

1. 在 `gameapi.Module` 中声明 `PlayerSlots: map[string]int{"played": 1}`。`played` 是槽名，`1` 是记录格式版本。
2. 在 `Start` 中逐席读取记录。把本局需要的数值放进 `Match.Data`，供之后的规则回调使用。首次读取返回版本 `0` 且不改变目标变量。读取旧格式时按返回的版本校验或转换，失败时返回错误。
3. 在 `Apply` 或 `OnTimer` 中根据服务端规则计算新值，调用 `m.SavePlayerData`，返回更新后的 `m`。需要清除时调用 `m.DeletePlayerData(seat, "played")`。同一动作对每个席位的每个槽最多提交一次变更。
4. 在 `View` 中按席位返回本人可见数据。旁观席位为 `-1`。不要把私有记录放入 `Match.Log`、`Result.Details` 或公共视图。前端只通过 `act` 提交操作，不指定账号或直接覆盖记录。

```go
func loadPlayed(c gameapi.Context, seat int) (int, error) {
    var played int
    _, err := c.PlayerData.Load(seat, "played", &played)
    return played, err
}

func savePlayed(m *gameapi.Match, seat, played int) error {
    return m.SavePlayerData(seat, "played", played)
}
```

| 项目 | 约束 |
| --- | --- |
| 存档槽 | 每个作品的每位玩家最多保留 8 个槽，未清除的旧槽也计入。槽名匹配 `^[a-z][a-z0-9_]{0,31}$` |
| 格式版本 | 1～65535 的整数。写入时使用本局开局时声明的版本。记录格式高于声明版本时拒绝开局并保留原记录 |
| 数据 | 每槽最多 16 KiB 的 UTF-8 JSON，不能用 `null` 清除记录 |
| 账号 | 忽略对电脑及已离席玩家的写入。真人托管沿用原账号 |
| 生效时间 | 平台提交房间动作时一并写入。重试同一动作不会重复累计。修订冲突返回 HTTP 409，重新开局读取最新进度 |

桌面工作室在同一进程内连续试运行同一目录和作品 ID 时，按模拟席位在内存中保留记录。试运行其他工程或退出工作室后清空。网页预览和邀请内测每局从空记录开始。所有试运行和复验均与正式数据隔离。

正式服在服务器的 SQLite 表 `studio_player_data` 保存已提交的记录。关闭房间不会清除这些记录。要保留本局完整局面、时钟和原玩家名册，需要单独的整局续玩能力。当前 Studio 不开放 `SupportsSave` 和 `SupportsCheckpoint`。

## 工程范围

在「从现有游戏创建」搜索游戏，选择保存位置即可创建独立副本。工作室 0.10.0 收录 40 款游戏，另有空白、回合制和即时游戏 3 个新建模板。网页按平台的游戏可见性过滤。

其中 25 款标为「源码工程」，可修改、保存、导出和重新导入。项目提供可分发的源码、测试、规则与许可。打开 `games/<source>/assets/studio-assets.json` 查看未随包提供的素材和数据，点「查看输出」了解当前限制。这些工程涉及专用引擎、旧房间协议或素材授权等限制，暂不支持直接试运行、检查和送审。

其余 15 款为含可分发素材的完整工程。能否直接通过宿主初验见下表。

| 工程 | 当前宿主验收 |
| --- | --- |
| 五子棋、九球对决、中国象棋、国际象棋、围棋、军棋、斗地主 | 原工程通过平台初验。修改后的每个版本独立验证 |
| 掼蛋、升级 | 同一组操作重演时出现状态差异，需修复后复验 |
| 乒乓球、绿茵足球、俄罗斯方块 | 沿用各自原有的同步和准备接口，尚未通过即时模板验收 |
| 星垒 | 原界面使用浏览器存储，隔离窗口禁止该接口 |
| 征服时代、斯诺克 | 当前原版分别超出构建测试和电脑决策的时间预算 |

当前开发版要求规则支持电脑玩家、交还控制和确定性重演，按非计分场次运行。可使用玩家云存储。即时模板支持服务端计时与自定义准备。主机中继、自定义状态流、整局保存退出、手动读档和自定义计分尚未开放。Go 规则在服务器的受限 WebAssembly 实例中运行。多尺寸验收使用 Chromium 的桌面、手机横竖屏、平板视口和触摸模拟。五子棋另有真实点击、确认和双人房间操作测试。其他工程的画面检查只覆盖页面加载、界面控件和图像，电脑对战覆盖规则和结算。人工审核仍需检查玩法、来源、授权和内容。

新增文件放在本游戏的 `server` 或 `web` 目录。图片放在 `games/<source>/assets/public/<source>/studio/` 下并在工程清单中登记授权、字节数和 SHA-256。图片添加按钮会完成登记。保留已有素材、许可、测试夹具和平台接口。ZIP 上限 24 MiB，解压后合计上限 48 MiB，每个文件上限 8 MiB，源码上限 1 MiB。导出的外层文件夹如需重新压缩，请将 `studio.json` 放在 ZIP 根目录。

## 本机验收

仅平台维护者自测时需要本机验收程序。使用 Mac 上的 `Joyverse Studio Lab.app`，或解压 Windows 验收包后打开 `Studio-Lab.exe`。本机验收需要 OrbStack 或 Docker Desktop，首次准备构建镜像需联网。普通玩家使用已启用工作室服务的平台时，无需安装 Docker、Go、Node.js 或编译器。

1. 点「启动隔离验证」，保持控制页打开。
2. 用作者身份进入工作室，创建副本、编辑并提交。
3. 关闭作者标签页，回控制页用审核员身份进入，打开「提交与审核」。
4. 选择通过或退回。再用作者身份进入查看结果。
5. 导出希望保留的 ZIP，回到控制页点「结束验收」。本机账号、提交和对局为临时数据。平台网站不会收到这些提交。

## 平台接入

使用独立节点时平台配置 `STUDIO_URL` 和 `STUDIO_TOKEN`。构建节点通过 `cmd/studio-builder` 独立启动，读取 `STUDIO_BUILD_ADDR`、`STUDIO_TOKEN`、`STUDIO_CATALOG`、`STUDIO_WORK` 和 `STUDIO_IMAGE`。构建节点需要独立的 Docker 环境，平台主容器不需要 Docker 套接字。节点默认仅绑定回环地址，跨主机须通过受控网络和 HTTPS 接入。使用不可变的 `sha256:…` 镜像 ID，并关闭公开的构建管理端口。历史网页副本通过 `node sdk/studio/package.mjs --release` 构建，平台地址使用发布环境的 `PUBLIC_ORIGIN`。本机预览包没有正式站点地址。签名环境用 `node sdk/studio/sign.mjs` 签署网页副本和全部模板，签名公钥须与桌面安装包一致。`web/src/releases/studio.json` 仅保存签名和元数据，归档由发布流程放入 CDN 的 `_common` 命名空间。`node sdk/studio/tests/distribution.mjs` 会核验原始字节、签名和工程对应关系。设置 `STUDIO_DISTRIBUTION_TEST=1` 运行隔离服务并将其回环地址填入 `STUDIO_SITE`，可复验无构建节点时的下载、下架过滤和损坏文件拒绝流程。

平台保留 ZIP、构建产物及验收凭据。复验绑定原包、产物、作者、宿主、镜像和检查项。审核后加载已验证的版本，旧局保持原版本。凭据中的消息认证码使用服务密钥，已上架的数据需要保留对应密钥。轮换前需先在隔离环境完成迁移和复验，避免旧记录校验失败。GitHub 队列和独立构建节点两种模式不能同时配置。

## 开发者复验

以下是维护者复验入口。运行目录为仓库根目录，需要已恢复的本地素材、项目依赖、Docker、Go、Python 3、Node.js 和本地 Playwright。所有结果都放在 `.local/_common/studio/results`。使用独立测试镜像名的环境执行，保留已有镜像。失败场景见[验收清单](scenarios.md)。

```sh
. scripts/env.sh
export STUDIO_CATALOG="$PWD/.local/_common/studio/catalog"
export LAB="$PWD/.local/_common/studio"
mkdir -p "$LAB/tmp" "$LAB/results"
export TMPDIR="$LAB/tmp/" GOTMPDIR="$LAB/tmp"
python3 -B sdk/studio/catalog.py
node sdk/studio/tests/contract.mjs
node sdk/studio/package.mjs
node sdk/studio/tests/site.mjs
node desktop/scripts/lint.mjs
web/node_modules/.bin/tsc --noEmit -p web
python3 -B sdk/studio/image.py
export STUDIO_TEST_IMAGE="$(docker inspect --format '{{.Id}}' joyverse-studio-compiler:1)"
export STUDIO_HOST_MATRIX=yes
go test -count=1 -timeout=15m -v ./internal/studio ./sdk/studio/tests
go test -race -count=1 -run 'TestReviewBinding|TestStudioConcurrentPublication|TestStudioPlayerData' ./internal/server
go test -count=1 -run '^TestPlayerSlotsContract$' ./internal/gameapi
(cd sdk/studio/native && go test -count=1 -run '^TestPlayerDataPreview$' .)
python3 -B sdk/studio/local.py darwin windows
```

`sdk/studio/tests/browser.mjs` 使用 `STUDIO_SITE` 指向本机的隔离平台。`sdk/studio/demo` 在 `STUDIO_TEST_IMAGE`、随机 `STUDIO_INVITE` 和随机 `STUDIO_REVIEW_PASSWORD` 就绪时启动该平台，输出回环地址。浏览器测试与平台使用相同的临时测试配置。`JOYVERSE_PLAYWRIGHT` 指向本机 Playwright Core 的 `index.mjs`，`JOYVERSE_CHROME` 指向测试用 Chromium 或 Edge。`tests/portable.mjs` 接收两个路径，分别是含历史网页副本、解压文件和 `kit.json` 的目录，以及证据输出目录。

验收程序的自动化模式使用 `STUDIO_LAUNCH_TEST=1`，不设置 `STUDIO_TEST_IMAGE`。将本次生成的临时入口写入 `$LAB/tmp/local-url`，再运行 `node sdk/studio/tests/launcher.mjs`。该入口只供本次本机测试使用，结束后删除。`tests/windows.mjs` 用于验证没有 Docker 的 Windows 环境能阻止验证并正常退出。复验完成后关闭测试服务，清理本次临时文件、容器及临时镜像，保留验收报告。


## 桌面应用构建与验收

发布人员在装有 Xcode 开发工具、Go、Node.js、Windows 资源编译器的 Apple 芯片 Mac 上准备正式工程目录、前端依赖及本地缓存。在仓库根目录加载 `scripts/env.sh` 后执行 `python3 -B sdk/studio/native/package.py --test`，再执行 `python3 -B sdk/studio/native/package.py --prepared` 生成正式包。构建器校验固定工具摘要，所有下载与暂存位于工作区。桌面工具独立模块位于 `sdk/studio/native`。使用 `node desktop/scripts/lint.mjs` 核验命名、路径和禁止操作。

两台机器分别用测试构建启动应用，环境变量 `STUDIO_CHECK_DIR` 指向专属的空测试目录。用 `node sdk/studio/tests/desktop-ui.mjs <记录目录> macos` 或末尾参数 `windows` 核对结果。正式包解压后，分别运行 `node sdk/studio/tests/desktop.mjs <studio-core 路径> <结果目录>`。在具备本地 Chromium 和 Playwright 的环境用相同参数运行 `desktop-stage.mjs` 核对修改后的界面、落子和断网状态，运行 `desktop-matrix.mjs` 核对模板。用相同的核心路径和空记录目录执行 `node sdk/studio/tests/workbench.mjs <studio-core 路径> <结果目录>`，逐一验证 43 个工程的创建、修改、重开，以及源码工程的导出、导入和送审拦截。记录存放在 `.local/_common/studio/native/results`。正式应用不编入界面测试入口。

向导验收用同一个测试构建分五次启动。设置环境变量 `STUDIO_WELCOME_CASE`。第一次为 `new`，在空测试目录创建工程、验证任务书并截取三步界面。第二次为 `afterCreate`，复用第一次目录。第三、四次为 `skip` 和 `afterSkip`，使用另一个预先创建的空目录并复用。第五次为 `upgrade`，另建独立目录模拟已有最近工程的用户。每次用 `STUDIO_CHECK_DIR` 指定对应目录。汇总各目录的顶层 JSON 和 PNG 到当前系统的验收目录，再执行 `desktop-ui.mjs`。两端都用测试偏好记录，验证默认不会启动外部工具。

正式候选复验使用[工作室原生包验证](../../scripts/ci/native-studio.md)。先生成两个平台的正式 ZIP 和以下两版试验 ZIP，将试验包的独立临时私钥分别保存到原生构建目录的 `tmp/packageKey.pem` 与 `tmp/updateKey.pem`，与 `tmp/trial-public.json` 配对。仅在受控签名机执行 `node sdk/studio/native/candidates.mjs <完整提交号>`。产物中仅 `output/candidates/<完整提交号>/delivery/` 内的 13 个文件供候选复验。禁止上传包含密钥的构建目录或作者原包。

`sdk/studio/tests/native-release.mjs` 在目标系统校验签名和摘要，执行正式包核心、工作台、模板检查和试验包原生界面、回收恢复、提交排队、升级与回退。排队测试只启动本地服务和随机测试账号，构建时用 Go overlay 保留内置旧版游戏名录并省去未使用的实际游戏引擎。测试机不需要作者的工程或素材。输入目录仅接收本平台的六个候选文件，结果目录须为空。所有机密和临时工程留在临时目录。

两端验证通过后，将各自结果目录中的 `stable/<系统>/` 和 `<系统>/` 放入原生构建目录的 `results/`，保留原始 `report.json`。执行 `STUDIO_NATIVE_SOURCE=<完整提交号> node sdk/studio/native/sign.mjs` 生成两个应用的独立签名和 `web/src/releases/studio-apps.json`。平台地址和资源域继续使用发布环境变量。签名应用、工程包和网页版本分别管理。执行本仓库的分发验证和发布检查后方可上线。


## 更新流程复验

在本地隔离环境从工作区生成两把临时 Ed25519 密钥，将对应的 SPKI 公钥按 `packageKey` 和 `updateKey` 写入工作室构建目录下的 `native/tmp/trial-public.json`。以 `STUDIO_TEST_ORIGIN=http://127.0.0.1:61347`、`STUDIO_TRIAL_VERSION=0.9.1` 和 `0.10.0` 依次运行 `python3 -B sdk/studio/native/package.py --test`。用 `native/ticket.mjs` 的 `studioTicket` 对新版 ZIP 签名。在两个系统分别以旧版的原生可执行文件、独立验收目录、新版 ZIP、对应的清单文件执行 `node sdk/studio/tests/updates.mjs <旧程序> <验收目录> <新版ZIP> <清单> 0.9.1`。测试使用回环服务器，记录断网、错误包、下载更新、模拟启动失败、启用新版本与再次启动。

另用两个空目录运行原生测试版，将 `STUDIO_CHECK_DIR` 指向对应目录，`STUDIO_WELCOME_CASE` 设为 `login` 及 `simple`。检查登录页的 `login.json`，再以 `node sdk/studio/tests/simple.mjs <向导验收目录> macos|windows` 核对向导。测试只模拟外部启动，不向真实 AI 账号提交数据。正式构建从 `PUBLIC_ORIGIN` 和 `CDN_ORIGIN` 读取服务地址，正式版只信任发布公钥。

## 审核进度复验

隔离平台的 `GET /api/studio/progress` 只读当前账号的最近 100 条记录，优先列出排队、复验和待审核记录。请求不读取原包，不调用构建器。原包接收后，工作室在用户配置区的 `JoyverseStudio/Reviews` 中按作品摘要保存等待标记，不写入游戏工程，不保存密码、会话或审核意见。登录原账号并读取平台结果后，已通过、退回或复验失败的作品恢复为可编辑状态。外部编辑器仍可以访问本机文件，已提交的原包不会被修改。

按前面的隔离验证步骤配置 `STUDIO_TEST_IMAGE` 和 `STUDIO_CATALOG`，执行 `go test -v -count=1 -run '^TestStudioPipeline$' ./internal/server`。使用原生测试包的 `review` 场景，再执行 `node sdk/studio/tests/review-ui.mjs <验收目录> macos|windows queued`。测试覆盖切换工程、等待页、首页重开、账号退出和阻止重复提交。使用直连隔离平台运行 `submission.mjs` 可核对同作品其他版本的拦截、其他作品可写、跨账号保护、退回和批准后解锁。

## 即时工程验收

使用新构建的桌面核心和模板运行 `tests/desktop.mjs`、`tests/desktop-stage.mjs` 和 `tests/desktop-matrix.mjs`，按前文记录离线试运行、计时、输入和模板兼容结果。桌面工程提交还需平台开放相同摘要的模板。验收重点如下。

- 即时模板被误标为仅供编辑，或空白、回合制、源码工程绕过各自既有的验证。
- 试运行在准备阶段提前开战，使用最小人数创建错误席位，允许无效设置、越权设置、过期或重复操作改变游戏。
- 真人输入误交给电脑，清空电脑席位，静止时游戏不推进，窗口加载或卡顿后积压定时请求，提交过期输入或漏掉按键释放。
- 活动对局结束后继续推进，非即时工程可以触发即时计时器，审核期间仍能操作原包，或试运行污染正式玩家数据。
- 桌面试运行与平台检查使用不同工程、旧模板或无效签名。规则出错、测试失败、封面缺失或服务不可用时错误提交。
