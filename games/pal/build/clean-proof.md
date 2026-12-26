# 仙剑原始资源验收

上游资源可能撤回。验收以登记过的 104 个原始文件为输入，只在具备这些文件的环境运行。普通平台构建和镜像仍在 GitHub Actions 完成。

## 失败场景

- 源文件缺失、符号链接越界、Git 对象或 SHA-256 不一致、错误工具链、旧核心混入、复用其他提交的验收目录。
- 重新生成的权威包、核心、历史存档能力或原版资源身份不匹配，必测项缺失、未运行、失败、重复、超时或缺少回放日志。
- 使用其他提交的证明、同名伪造证明、替换签名公钥、篡改记录、超出 30 分钟或丢失签名。任一情况不得通过。
- 公开记录只保留验证所需的摘要、用例清单和构建身份。原始资源、用户目录、完整日志和私钥不得进入公开记录。

## 复跑步骤

在已准备完整原始数据、工具链、前端依赖和游戏缓存的工作区提交待验收的变更。专用签名环境在 `.local/pal/signing/ci-ed25519.pem` 保存独立的 Ed25519 私钥。公钥由 `clean-proof.mjs` 固定。以下步骤先在干净的提交快照中构建、核验，再发布不含原始文件的签名记录。已有远程笔记时先正常拉取，不能强制覆盖。

```sh
. scripts/env.sh
python3 -B games/pal/build/local-ci.py
sha=$(git rev-parse HEAD)
git notes --ref=pal-clean add -F ".local/pal/verification/clean/$sha/proof.json" "$sha"
node games/pal/build/clean-proof.mjs verify
git push origin refs/notes/pal-clean
git push origin main
```

GitHub 对实际检出的提交读取 `refs/notes/pal-clean`。核对签名、完整用例名称、耗时上限、原始清单、规则包、发布版本和运行器身份。一旦缺少记录或不匹配，构建即失败。重试时若本轮仍需要仙剑原始资源验收，必须核验当前提交的签名，不能直接沿用祖先提交的签名。只涉及前端的改动仍可按输入复用。原始数据缺失时先从授权的本地资源库恢复，不自动下载。完整日志仅保存在本机 `.local/pal/verification/clean/<提交>/ci`。
