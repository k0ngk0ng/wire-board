# 资源写缓存故障验证

使用真实 DotaAssets、openBodyCache、preparePacked、SHA-256、gzip 解码、Blob URL 和本地 HTTP 服务器。Node 测试只替代 IndexedDB 的请求与事务事件，以便稳定注入故障，不启动浏览器。先覆盖下列失败情形。

- 配额尚足，IndexedDB 事务以 UnknownError 和 Failed to write blobs (InvalidBlob) 中断。散文件写入与整包成员批次都应保留已通过校验的内存正文，当前加载中停止新写入，仍可继续读取后面的缓存。
- 旧文件名键已命中，向摘要键迁移时写入失败。应复用旧正文，补齐缺少的包，已完全命中的包不得重下。
- 同步写入异常、没有错误对象的事务取消与 QuotaExceededError。已开始的并发写入可以结束，不能逐个资源重试或重新下载。缓存恢复正常后，下一次加载可重新写入并热启动。
- 已读缓存摘要不符、散装下载摘要不符、整包压缩正文或成员摘要不符、缓存读取故障、HTTP 错误。以上都必须拒绝就绪，不得将损坏的资源安装成可用 URL，也不得回源重试。
- 用户取消与写入失败相遇，销毁应生效。进度、去重容量、复用字节、下载字节必须一致。已安装的别名共享正文与 URL。
- 真实 112 英雄资源目录做全量验收，确认每个正文的 SHA-256、字节数与 URL，复用一整个预热包。记录场景、请求次数、字节和散列。原生浏览器 IndexedDB 的磁盘故障与本测试注入的事件分开说明。

运行 node --expose-gc games/dota/tests/asset_cache_e2e.mjs --full。可通过 --pack=production-roster112 指定 .local/dota 下的生产包子目录。不带 --full 只执行小型正反例。产物位于 .local/dota/validation/protection-items/asset-cache/。
