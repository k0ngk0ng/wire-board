# 断连诊断失败场景

先执行轻量 Node 行为测试，再修改可信入口和诊断过滤器。不启动 Go、Chrome、Docker 或 CI。

| 场景 | 必须观察的结果 |
| --- | --- |
| 尚未连接、打开、远端关闭 | getter 分别保留真实打开和关闭次数；旧快照不变，关闭码仅为合法整数 |
| JSON 或已知消息处理异常 | 关闭发生后记录 message 和已知消息类型枚举；不记录原始错误、消息正文、URL 或 close reason 文本 |
| WebSocket onerror | 记录 onerror，后续 close 不误标为 remote-close |
| 重连、旧连接迟到 close、卸载 | 保留原重试参数；旧连接和卸载不冒充当前连接关闭 |
| 连续多次断连 | 元数据固定大小，只保留计数和最近一次关闭；getter 快照不可修改 |
| readiness 各失败来源 | 在失败确定后读取两分支现有 HTTP probe；不重试原生输入，不改变失败码与原始错误 |
| 非法或缺少字段 | 过滤非法整数和非白名单枚举；未知不填默认值 |
| 诊断前后快照 | producer 与 host 都保留实际变化，原先快照不被后来事件覆盖 |
| 最大阶段和失败材料 | 保留 2950 字节诊断及 3200 字节 stderr 硬预算；通过报告不增加字段 |

复跑使用 `node --test sdk/studio/tests/fluency-socket-diagnostics.test.mjs sdk/studio/tests/fluency-pair-readiness.test.mjs sdk/studio/tests/fluency-host-diagnostics.test.mjs`。


## 元数据与结果

可信 getter 的 socket 保存饱和计数 opened／closed，以及最近一次已观察到的 close：整数 atMS、合法整数 code、reason 枚举 message／onerror／remote-close，message 分支额外保留已知 packet 类型。快照逐次冻结，无历史数组。atMS 为该页面 performance.now 的整数毫秒；runner 转为相对本轮 epoch 的整数微秒。

remote-close 仅表示入口没有为这次关闭记录主动 close 原因，不能进一步证明是服务器、代理或网络首先断开。任意异常正文、close reason 文本、URL、Cookie、token 均不进入新字段。host 再次独立过滤枚举和整数；紧凑键只影响失败诊断编码，不改变逻辑字段。

readiness 失败确定后，trial 使用现有 pairProbe 分别读取 actual／control 的当前 HTTP 状态，再生成失败快照；不重新执行输入，不增加准备重试。probe 未知、失败或超时仍沿用原结构。

本轮先记录旧实现的 17 项真实断言失败，再实现；另对新增 socket 叠加六阶段最大材料先记录预算截断失败，再压缩既有键名。最终 129 项 Node 行为测试通过，入口 TypeScript 语义检查和六个源码文件的 SDK lint 通过。最大六阶段含关闭原因材料为 2935 字节诊断／2979 字节 stderr；现有 2950／3200 限额保留。只做轻量 Node 验证，没有执行 Go、Chrome、Docker 或 CI。结果位于仓库任务证据目录 sdk-socket-diagnostics。

## readiness 帧边界补充

新增实现之前登记：WeakMap 只保留可信失败发生时 initialFrame 与 item.world 的非负整数快照；其后 HTTP probe 或世界推进不能改写它。原生失败码、两席来源和原120次／10ms／两RAF过程不变。真实0须保留；缺失、负数、小数、字符串和布尔值不得猜测。失败诊断与 host 仅在可信 failure/fluency.ready/code/side 上透传 readyInitialFrame、readyObservedFrame。六完整阶段最大材料含两个九位帧值，仍须保留全部阶段及2950／3200硬预算。

## 两席因果试验的有界调度

在实现前新增行为验证：每个index按席位0→1串行执行独立因果pair，活跃pair最大值必须为1；pair内部actual/control保持并行。三个条件仍各有两席、每席30个正例与0/5000/10000三个guard，原negative/index/phase完整透传。首席失败仍等待并保留次席outcome，partialCase优先规则及原异常对象保留；成功与原生输入后失败均不新增重试。continuous双真人快慢共存仍维持原并行代码。此项仅为资源调度优化，不宣称解释或解决已有失败。

## 冻结源房清理

先核服务端：base使用cloneBotRoom深复制Room与Module/Checkpoint的可变数据，c.bases保存独立snapshot，clone仅依赖此冻结snapshot，不依赖app.rooms源房存在。base还把原源房置为合法Paused状态并清期限，因此后续关闭是未使用源房清理，不能声称消除一个仍在推进的规则时钟或解释已有停顿。

实现前行为用例：base成功之前不能close源房或pages；成功后严格await base→房主原command close→pages；base失败保留原错误且不提前清理；close失败保留原错误并停止setup；2/3/4席上下文、原case数量、pair内部并行、continuous和所有预算保持。

## 可信运行时最大值诊断

先写统计关闭／nonce／分类／最大值／guest容量及defer清理的功能测试，再实现。仅可信32hex nonce启用独立Runtime统计，常规生产关闭。五类timer/stream/applyInputAtomicV1/sync/other最大wall整数微秒及最大guest容量Bytes组成固定六整数；只在host失败输出独立nonce绑定runtime行，host再次过滤后仅附加已有failure.kernel。伪nonce、版本、长度、负数、小数、字符串、超64MiB容量、作者kernel字段必须拒绝；成功报告不变。最大六阶段携全部六值仍须保持2950/3200，不能删任何阶段或用户状态字段。


该kernel顺序固定为[timerWallUS,streamWallUS,atomicInputWallUS,syncWallUS,otherWallUS,maxGuestCapacityBytes]，wall向上取整微秒，从invoke入口至其最后统计defer，包含module关闭、内存归还和上下文cancel；容量在本次所有权归还之前读取，不能归还后读取重用中的slice。它是整次可信host的最大值，不是某席位／某trial、RSS或累计allocatedBytes，也不覆盖外层平台队列。

失败诊断无损编码将嵌套hidden/left记为hd/lf，既有controlBase、compact、delta编码标志记为cb:1、cm:1、dt:1；逻辑快照逐字段回放保持一致。六阶段最大材料含五个1e15整数与64MiB容量为2935B诊断／2979B stderr，原2950／3200预算不变。

实际先记录4项Runtime接口行为红和2项Node功能红；目标Go5项通过，Node166项通过，7个相关源码文件lint和diff检查通过。Go独占窗9.841秒，finally已释放并清理临时目录。未运行Chrome、CI或完整WASI套，不宣称已解释原生0.8秒停顿。

## 作者规则恢复诊断

`authorSyncCode` 只读自画布的隐藏 `data-studio-sync-code` 非零整数属性，是作者规则自报的辅助原因，不是可信宿主 kernel、平台判断或通过证明。范围为 1–15；缺失、零、字符串伪值、超界和原始错误文本均不透传。1/2/3/4/5/6/7/8 分别表示 epoch、历史 gap、重放 step、frame/revision、digest、applied、finished、确认后 advance；9/10/11/12/13/14 分别表示发送拒绝、输入规则异常、RAF gap、输入队列满、确认规则异常、逐帧规则异常，15 保留。原因在恢复开始前保存，成功恢复不抹除；正常新会话为零且不生成属性。原有规则判据、默认 12 帧、队列、重试、采样、超时和 45/35 门槛不变。

离线回归须保留完整六阶段、双端状态与可信 kernel 的最大 fixture，逻辑字段解码后逐项相等；内部 nested wire 别名仅压缩长度，2950 字节诊断和 3200 字节 stderr 硬预算不变。

## 同次 RAF 的因果权威帧

A16 原始失败保留：最终配对读取为 frame 12/12，约 31ms 后原生输入，试验记录的独立 WebSocket→CDP world 为 12/15。配对与像素使用 iframe 实际收到的 parent room 消息，旧 world 使用另一条异步采样通道；现有失败材料不能区分仅通道错位与原生输入前实际推进分歧。

observer 每次 RAF 保留两条独立原始序列：world 继续记录原 WebSocket→CDP 遥测；sourceWorld 只记录该次像素采样已捕获的 source.frame，与像素共享 atUS，不回退到 worldFrame、不使用 pre-gate 值。stop 返回两条序列；因果 trial 的 world/controlWorld 改为裁剪 sourceWorld，continuous 仍使用原 network world 与 ≥98% 时钟检查。缺失／伪 parent／非法 progress 不得补值，异步 hash 不能重写采样帧。

原生前 25ms 首样本、300ms 尾覆盖、单调时间／帧、双端初始帧相等、失能、恢复、响应预算与原生后禁止重试全部保留。此改动只修复两通道错位；若最终 pre-gate 后的 31ms 窗口确有真实 source 分歧，仍必须失败并保留 partialCase，禁止回填、追认或重试。

## 经确认的克隆初态绑定

上述A17记录保留为历史失败。用户随后确认将初帧相等校验绑定实际服务端克隆时点：后端分别读取两路规则投影，要求帧号非负整数且相同，并逐字节核对完整规则正文；回执分别返回frame/controlFrame，采集报告绑定initialFrame/controlInitialFrame。缺失、null、非整数、不相等及早于绑定初态的观测均拒绝。配对仍检查每个像素样本与本端宿主帧、版本和包时间一致、真实初态与角色一致及两路本席ROI相同；两路独立连接的当前投影帧不再互相比相等。

原生前25ms、后300ms与实际推进分别检查，每个原始帧值保持；时间与帧回退、缺样本、停钟、失能、恢复、控制像素变化、无响应和超预算继续失败。原生后的错误不重试、不回填。测试先记录旧实现错误拒绝正常相位差、错误接受缺失/不一致初态、缺少第二路真实帧的红，再运行实际HTTP克隆生命周期与Go/Node回归；完整原生六fixture另行执行。

## 暂停准备与部分报告

A19完整六fixture保留：normal在135秒host上限后无完整报告，若干负例因原始RAF间隔超标而被拒绝，只有trial-disabled取得所需拒绝证明。后续只重叠两席的暂停准备阶段：每组仍取得独立服务端克隆、全新且互相隔离的浏览器context与会话；两组准备完成后依次release与原生测量，未释放组不推进规则。原trial重试规则、120次就绪轮询、双RAF、35/120/230ms等待、采样和全部预算不变。

准备项一次消费并绑定完整范围，前置重试重新建peer；auth/open/部分准备失败关闭已创建资源，context关闭出错仍关闭专属代理。每个完整条件完成时保存原始报告，hard timeout仍按原限制失败，部分报告不得认证。原生后错误、控制失能或恢复不重试；新优化必须重新通过实际原生六门才能生效。

## 界面合并投影与有界操作冗余

A17 首次真实失败保留：history gap 原因码为 2，响应 31.1ms 后约 117ms 开始恢复；这与 sourceWorld 初始 15/18 分歧是两个独立问题。服务端发送游标前进不代表 React 界面已经消费每份投影。模板 StreamView 因此附带游标之前最多 15 个 60Hz 规则帧的操作冗余，覆盖 250ms 新鲜度窗口；新增 delta 不删帧，无输入帧也保留。冗余在 120 帧保留历史底部夹紧，不把仅冗余不足误判为真实历史缺口。

初始空游标只给最近最多 15 帧；坏 epoch／seat／frame／sequence 游标及真实过期历史只给 Gap 元数据与空 Events，通过现有鉴权检查点恢复，不发送整环兜底或快照。已有游标正常传必要的新 delta，加最多 15 条旧帧，而不是固定发送完整 120 帧历史。客户端仍跳过已确认旧帧、逐帧重演、校验 digest／applied／finished；遗漏 14/15 帧可重演，16 帧仍须恢复。默认 12 预测、队列、历史总量和审核门槛均不变。Go 复现保留 server cursor 连续推进但只交付最后一次 UI 投影的完整输入闭环；这不证明 React 合并就是 A17 唯一原因，也不修 source 配对时序问题。

A29 真实 2 核诊断的线程峰值为 173，创建拒绝为 0；首触屏响应 215100 微秒且控件失能，保留原失败。context 复用后恢复单对活动调度，先以真实调度重放验证同一时刻仅一个 trial，保留两席全部输入、异常对象与清理；另一对只完成暂停准备，不能提前释放。原持续双真人测量和全部原数值门槛不变，必须重新执行原生门禁才能判定是否改善。

A30 和本机完整 trace 复现聚焦阶段的新包/旧画面瞬态：例如 source 为 frame9/version14，当前 host 为 frame12/version15，全部时间戳仍在250ms内。原生事件前允许在原200000微秒总初始化期限内继续等待同源画面；聚焦耗时与等待都计入该同一期限。先覆盖一次/多次瞬态恢复、持续失配、200000与200001微秒边界及原生派发后失败不得重试。匹配条件、40次单段轮询上限、全部数值与原三次初始化重建上限均保留，不能把旧像素直接当成有效初态。

A32 保留原135秒失败，线程创建拒绝为0，Chrome累计CPU大于规则宿主。新增页面调度的先行断言：每次只创建本轮全新作者页面，关闭旧页后立即清cookie/权限，下一张空白页面出租前先经可信CDP清理旧来源存储，再安装会话与作者代码。不能另建清理页面，也不能跳过存储清理；6次租用只准6次newPage，真实Chrome继续验证独立iframe/WASM、旧页面退出及所有旧存储不可读。页面初始化、存储清理、关闭失败均拒绝再出租；最后关闭context后不留旧世界。
