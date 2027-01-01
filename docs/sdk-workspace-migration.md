# 既有工程的固定 SDK 文件升级

固定 SDK 文件升级先给出可审阅计划，再应用。它只处理可信目录中的平台接口、协作指导、根 `SKILL.md` 和通用 `server/module_test.go`。作者任务书、作品编号和版本、作者规则、游戏代码、美术声音、其他测试和许可均保留原字节；不会把模板演示玩法或竞速测试复制进已有作品。

已有固定文件只有与当前可信模板完全一致，或其 SHA-256 属于已登记的旧 SDK 基线时，才能自动升级。作者自行改写固定接口、指导或通用检查时，工具报告具体冲突路径，要求先合并；不能用版本号、文件名或相似内容认定其可信。缺少的可信固定文件可以补齐。

## 数据接口

`internal/studio` 提供三个不写文件的接口。

```go
PlanWorkspaceMigration(trustedTemplate, authorProject *Project) (*WorkspaceMigrationPlan, error)
ApplyWorkspaceMigration(trustedTemplate, authorProject *Project, plan *WorkspaceMigrationPlan) (*Project, *WorkspaceMigrationPlan, error)
UndoWorkspaceMigration(trustedTemplate, currentProject *Project, undo *WorkspaceMigrationPlan) (*Project, error)
```

计划记录来源、模板内容摘要、作者内容摘要、原包摘要、目标内容摘要，以及按路径排序的变更。每个变更都有明确的 `before`、`after` 文本和 SHA-256；`null` 表示文件不存在。

应用时重新从可信模板计算计划，并核对全工程摘要与每个文件的 Before；源码、模板、文本、摘要、路径或计划本身变化都会拒绝。返回值包含更新后的工程和对应撤销计划。撤销同样核对当前内容和每个 Before，再恢复旧字节或删除本次新增文件。作者在迁移后又修改了工作区时，陈旧撤销会拒绝，不覆盖后续编辑。

返回的新工程没有封存摘要和归档：`Digest` 为空，`Archive` 为 nil。调用方必须经过正常打包、检查与复验，不能继续把旧包摘要用于新内容。原生工作室重新打包后，撤销仍以精确内容摘要和 Before 校验；撤销计划的空原包摘要表示其尚未封存。

## 原生工作室接入

原生入口为 `migration_preview`、`migration_apply`、`migration_undo`。预览必须从当前工作室已核验的目录读取模板，不允许作者指定另一份模板。界面展示真实路径、前后文本和摘要，由作者明确确认应用，并提供对应撤销入口。写文件层使用当前作者目录的受限 Root，暂存、逐项核对和失败回滚；不能把纯数据计划当作任意路径写入权限。

升级固定文件不改变游戏玩法，也不代表通过检查或上架。应用后旧的验证记录失效；游戏继续执行同一套本机检查、真实房间复验与审核。

## 可重复验证

`internal/studio/migration_test.go` 使用 `testdata/migration-v1.json` 中从主分支封存的真实旧接口、指导和通用检查字节，核对升级、撤销、缺失 API、作者内容保持、旧摘要识别、篡改、陈旧计划、非法文本、来源模式及 SourceOnly 引用工程的技能文件补齐。测试先于实现，记录保存在本轮 `evidence/migration/`。

`testdata/migration-prediction-skill.json` 封存首次正式原生迁移使用的中间 SDK 合成技能字节，来源模板的摘要与大小已同本机可信目录核对，技能字节再同原生迁移账本和实际作者工程核对。仅接受这一精确摘要且仅限 `realtime` 来源；改动一个字节或跨来源均拒绝。冻结完整规则准入文案后，使用原有预览、应用和撤销事务更新该指导文件，不能直接覆盖作者工程或强行执行陈旧撤销计划。
