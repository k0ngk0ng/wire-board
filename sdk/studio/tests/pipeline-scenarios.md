工作流 normal-only 诊断的失败场景先于实现登记，使用 `node sdk/studio/tests/pipeline.mjs` 复验。该检查实际执行工作流内的 Python guard、metadata writer 和以假 Go 函数记录参数的固定分支，不运行 Go、Chrome 或网络任务；临时目录限定在 `.local/kakutou/latency/tmp/` 并在结束时删除。

| 输入或改动 | 必须观察的结果 |
| --- | --- |
| 两个输入缺省或 false | 原定时领取队列行为和准备门槛保留 |
| 仅 exercise=true | 原六 fixture、五因果负例、契约与 Pipeline 固定入口保留 |
| 仅 normal_diagnostic=true | 只执行原 normal fixture；内部 normal/delayed/mixed 三条件、六行、每行30次原生输入和3个相位 guard 不减少；不执行其余五 fixture 或 Pipeline |
| 两者 true | 首步 guard 失败；尚未轮询生产队列、安装依赖或构建；不上传验收物或运行清理 |
| 非法布尔文本、任意 selector 或未知条件表达式 | 拒绝；不猜测模式或接受动态正则 |
| diagnostic metadata | mode=normal-diagnostic、eligible=false、expectedFixtures=[normal]，并绑定 source/runID/attempt |
| exercise metadata | mode=exercise、eligible=true 仅表示可供完整六门核验，不代表任何检查通过 |
| 非法 source/runID/attempt 或 metadata 模式 | writer 失败且没有半份 metadata |
| 缩减 fixed selector、阶段、样本、负例或把 diagnostic 标为可审核 | policy 反例必须拦截 |
| 新并行 job（含大写、下划线开头、短横线、单引号或双引号包装的合法键）、拆分预算、放大15m/30m或增设 CDN 回源 | 拒绝，保持同 job、原预算和零 CDN GET 门禁 |
| diagnostic 与 exercise 并发组分开 | 拒绝；两者共享 test 组 |

诊断 artifact 只能用于定位原 normal fixture 的错误。发布与原生完整审核驱动必须拒绝诊断入口及 eligible=false 的材料；正式 exercise 仍需要实际完整六门和五个精确因果负例凭据。
