# 八席发布候选

当前发布工作在独立目录 `.local/starcraft/release/worktree/`，不混入其他游戏及公共规范的未提交修改。目标仍为完成复刻并上线；本文件记录候选准备，不代表已经发布。

## 人数与经典地图

正式目录和服务端均登记 2 至 8 个实际参赛席位，支持真人、电脑及托管。Big Game Hunters 和 Hunters KeSPA 1.1 保留八个起点；Lost Temple（iCCup 2.4）与 Python 为四个，Heartbreak Ridge 为两个。等待区按房间容量过滤地图，各席独立选择种族与同盟，并保留原有权限。

八席认证房间已完成两名真人与六名电脑的浏览器操作、第八席采矿生产、同盟视野及桌面和四种触屏模拟视区。约 60 FPS，帧间隔 p95 为 21.7 至 22.6 毫秒，游玩阶段原版素材请求为零。等待区补充了官方封面的真实解码与地图选择器对比度断言。触屏结果来自 Chrome 模拟，尚非物理设备。

协议验收另覆盖八真人操作、第八席换主、托管、控制版本、独立命令重演及结果确认。六项多席分叉回归保留可变状态双向隔离，只允许共享深度冻结的历史记录。

## 完整对局与资源缓存

十九场电脑矩阵包含原有十五场，以及 BGH 八席和 Lost Temple 四席的混战与同盟。首次为 18/19，BGH 混战在原六万帧限制内未结束；第一轮增加后期生产后仍失败，不能作为通过证明。目前按本席已知军事损失和富余经济扩大前线投入，先行回归覆盖六座生产建筑后的继续扩军，仍经普通合法命令付费、建造和生产。完整矩阵必须以最终规则重新通过，原六万帧和三十分钟预算保持不变。

普通 CI 从压缩缓存恢复完整的 39 份矩阵文件，保留全部事件、命令和结束检查点，逐字节核对并执行原有验证器。缓存绑定规则、地图、驱动和验证器的摘要；源码变化、损坏、路径越界、符号链接、失败结果及展开超限都会拒绝。结构夹具的 18 项测试不代表实际十九场对局已通过。

## 构建与发布

已增加正式 `catalog.tsx`／`module.tsx` 入口、Go 注册、固定内容地址的资源构建、服务器元数据边界、独立 CI 调度及对应 lint。运行与验收资源从已登记明文输入恢复，普通 CI 无网络正文回退。前端正式构建已通过；缺失的两份既有构建清单从本地旧产物按当前大小与 SHA-256 恢复，未下载。

后续仍需最终矩阵与完整检查、对应提交的 CI、资源上传与本地 CDN 回读、候选包边界、正式 tag、服务器更新及部署后复核。未完成原版逐帧等价、全部动画和物理设备对照，不应以本候选宣称这些项目完成。

## 可重复执行的入口

| 范围 | 命令 |
| --- | --- |
| 正式入口与 2 至 8 席 | `node games/starcraft/tests/production-entry-e2e.mjs` |
| 认证同步及八席换主 | `node games/starcraft/build/hosting-check.mjs` |
| BGH 八席真实浏览器 | `node games/starcraft/tests/multiplayer-room-e2e.mjs --map=big-game-hunters` |
| 后期经济 | `node games/starcraft/tests/rich-economy-e2e.mjs` |
| 矩阵缓存异常与完整往返 | `node games/starcraft/tests/matrix-cache-e2e.mjs` |
| 十九场完整矩阵 | `node games/starcraft/tests/computer-matrix-e2e.mjs` |
| 当前完整检查 | `node games/starcraft/build/check-ci.mjs` |

结果统一位于候选目录内 `.local/starcraft/validation/`。Mac 的嵌套工作区路径过长时，须通过 `STARCRAFT_BROWSER_SOCKET_DIR` 指向当前仓库内本游戏的较短临时目录；不得在工作区外另建目录绕过限制。
