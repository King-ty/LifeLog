# 离线记录基准

在项目根目录运行。只测合成记录，Playwright 使用全新上下文，所有页面请求由本地构建产物响应，禁用服务工作线程与仓库网络。两次测试均使用同一版测量脚本。保留原始 JSONL，每行对应一档。

```sh
node --experimental-strip-types scripts/benchmark-mixed.mjs 1000,10000,50000 7
mkdir -p work/lifelog-goal/baseline
git archive c9dd341 app components hooks lib locales scripts/fixtures scripts/performance-browser package.json tsconfig.json | tar -x -C work/lifelog-goal/baseline
cp scripts/performance-browser/main.tsx work/lifelog-goal/baseline/scripts/performance-browser/main.tsx
node_modules/.bin/vite build --config work/lifelog-goal/baseline/scripts/performance-browser/vite.config.mjs
node scripts/benchmark-clicks.mjs --original
node_modules/.bin/vite build --config scripts/performance-browser/vite.config.mjs
node scripts/benchmark-clicks.mjs
```

独立函数基准用 mixed-v1 原始样本，额外一条进行中计时。点击基准取前 1,000 条及其关联集合，去掉进行中计时，新增记录只改变历史。固定上海时区，2026-09-02 开始，用户动作间隔由模拟时钟控制，测量用浏览器性能时钟。每档预热一次，然后启停 22 对，其中额外推进两次 16 分钟以触发到期保护。另预热后循环访问三页各 10 次。重载后重新读取完整工作区，核对总数、唯一 ID 和 23 条正时长的停表记录。

- `summary` 每个数组依次为样本数、中位数和 P95（毫秒，向上取整选序）。普通组排除实测有快照写入的操作，Due 列出快照组，Mixed 保留全部样本。Commit 从调用 DOM 点击至收到本机提交通知，其余从点击至提交后两帧，导航从点击至两帧。冷启动 cold 从模块就绪至首次检测到计时界面。导航不代表异步数据已全部载入。
- `rows` 按次列出 IndexedDB API 读写次数及直接承载的计时正文数。备份字符串、日志、基线等分别按键计次，不重复计入正文数。heapMiB 采自每次测量结束后的 Chromium JS 堆，最大采样值不代表进程峰值。时间测量不含堆查询。所有比较均须同时检查路径是否仍有隐含扫描。
