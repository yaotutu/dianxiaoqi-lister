# 采集问题反馈

适用范围：页面快照、商品预览里的反馈入口及服务端反馈协议。

页面采集与链接采集共享商品保存入口。后台在采集标签页仍打开时调用 Chrome pageCapture，生成含已加载资源的 MHTML。生成前后检查商品身份，按商品 ID 保存最近一次快照，并用采集时间匹配商品记录。缓存保存在 IndexedDB，单页上限 50 MiB，总预算 256 MiB，超出时按采集时间淘汰。快照不可用时商品照常保存。

商品预览中的「报告采集问题」要求选择类型并填写说明。报错必须附上对应采集时间的页面快照。提交请求走现有加密通道，反馈元数据及诊断数据写入 PostgreSQL，附件写入私有 S3。后台「采集报错」可以查看诊断数据和下载附件。

采集诊断的 `imageAndSkuReplay.model` 保留实际读取的商品主图、头图和 SKU 模型白名单字段，可直接作为 `buildTaobaoProductSnapshotFromPageModel` 的 `pageModel` 输入。用 `selectedImages.main` 和 `imageAndSkuReplay.collectedSkuMatrix` 对照最终采集结果，DOM 补充数据仍从页面附件核查。超出诊断预算时会标记 `overSizeLimit`，并尽量保留主图输入。
