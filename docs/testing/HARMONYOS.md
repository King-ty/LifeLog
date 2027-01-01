# HarmonyOS 测试手册

> 计时保留实际时长。短计时可继续、保留或放弃。组件验收见[卡片机制](../zh-CN/WIDGETS.md)。

本手册以 HarmonyOS 7（API 26）为例，介绍签名打包、真机自动化与回归排查。所有测试使用合成数据与专用私有测试仓库，不触碰日用数据，不提交证书、令牌或设备标识。

## 按天存储和跨端回归

按[设备验收计划](ACCEPTANCE.md)生成 D0。使用独立测试包及空白沙箱，分别记录 HAP 构建、签名安装、模拟器和真机结果。

1. **DAY-01 至 03、BAK-01 至 04**　用系统文件选择器恢复 D0，核对跨日各 30 分钟。移动补记起点跨过 UTC 午夜后退出重开。导出、取消保存、损坏包拒绝与重新恢复后，逐项核对 ID、其他记录和删除标记。
2. **ArkWeb 与服务卡片**　离线启动计时并保留一条未同步修改。分别验证渲染进程恢复和清理缓存，检查原 ID、时长和待同步修改，再由卡片结束计时并重开确认只有一条。
3. **SYN-09、AGT-04**　电脑 CLI 写入阅读后经专用测试分支同步到手机，手机改结束时间再回传。核对同一 ID 的两天时长。同日不同 ID 应合并，同一字段并发编辑应保留两个候选。分别记录原生 Git 与回退路径。

## 环境与工具

本机具备 DevEco Studio 26.0.0、HarmonyOS SDK（API 26）、`hdc`（`DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc`）、`hvigorw`、`ohpm`。体检命令：

```bash
npm run mobile:doctor -- --target harmonyos
```

## 签名与安装

1. 手机开启「开发者选项 → USB 调试」并授权本机，`hdc list targets` 确认设备。启动应用前手机须处于解锁状态（开发者模式下无法自动解锁）。
2. 执行 `npm run harmony:prepare` 生成前端与卡片资源，把 `harmonyos/` 复制到 `/tmp` 临时工程（排除 `build/`、`oh_modules/`、`.hvigor/`）。签名配置只留在临时工程。
3. 在 DevEco Studio 中打开临时工程 → 文件 → 项目结构 → 签名配置 → 勾选「自动生成签名文件」并登录华为账号。DevEco 的 Swing 界面不暴露给辅助功能，需截图配合点击；点击前先对目标窗口执行 `AXRaise`，否则点击会落到遮挡窗口上。
4. DevEco 只写入 `signingConfigs`，需在临时工程 `build-profile.json5` 的 `products[0]` 补上 `"signingConfig": "default"`，再命令行构建：

   ```bash
   export DEVECO_SDK_HOME=/Applications/DevEco-Studio.app/Contents/sdk
   export PATH="$DEVECO_SDK_HOME/../tools/hvigor/bin:$DEVECO_SDK_HOME/../tools/ohpm/bin:$DEVECO_SDK_HOME/../tools/node/bin:$PATH"
   hvigorw --mode module -p product=default -p buildMode=debug assembleHap --no-daemon
   ```

5. 同一证书可 `hdc install -r entry/build/default/outputs/default/entry-default-signed.hap` 覆盖安装并保留数据；更换证书须先卸载（会清空数据）。覆盖安装后系统通知权限会被重置，测提醒前需在「提醒中心 → 提醒设置」重新开启。

### 后台代理提醒报 `1700002` 的排查结论

`ohos.permission.PUBLISH_AGENT_REMINDER` 在 SDK `PermissionDefinitions.json` 中为 `availableLevel: normal`、`provisionEnable: true`，**不在受限 ACL 列表**，而是由 Profile 内的 `app-services-capabilities["com.huawei.service.notification.agentreminder"]` 控制。DevEco 自动签名重建调试证书时，旧 Profile 因证书被删而失效，自动新建的 Profile **不含该能力**，导致 `publishReminder` 返回 `1700002`。

修复方式：确认「应用管理 → 开放能力管理 → 代理提醒」已审核通过后，在「开发者管理 → ID、证书和Profile → Profile」手动新建调试 Profile（选当前证书与设备），下载 `.p7b` 替换签名配置中的 `profile` 路径后重签安装。可用以下命令核对 Profile 是否带该能力：

```bash
python3 -c 'import json;b=open("<profile>.p7b","rb").read();s=b.find(b"{\"version-name\"");print(json.loads(b[s:b.find(b"}",b.find(b"issuer"))+1]).get("app-services-capabilities"))'
```

## 真机自动化手册

以下均为实测踩坑后的可靠做法（屏幕分辨率 1256×2760）：

- **读界面**：`uitest dumpLayout -p /data/local/tmp/l.json` 导出 UI 树，按文字或类型取坐标后 `uitest uiInput click x y`。系统弹窗（文件选择器、权限框、控制中心）在应用的 `Web` 子树之外；只读 `Web` 子树可避免把系统剪贴板提示条误判为应用内容。
- **无障碍树会滞后**：ArkWeb 在长页面快速滚动后，UI 树可能返回离屏缓存节点，与画面不一致。定位不准或点击无效时，用 `snapshot_display -f` 截图拉回本地，按原图像素坐标点击（压缩预览图需按 `1256/宽`、`2760/高` 换算）。
- **避开底部导航**：底部导航约在 y 2437–2666。点击滚动页中的条目前确认其中心 `cy < 2350`，否则会点到导航栏跳页。
- **输入文字**：`uitest uiInput inputText x y 文本` 走剪贴板注入。先 `click` 聚焦再注入；**清空已有内容**用 `uitest uiInput keyEvent 2055`（退格）循环，直接 `inputText` 会追加到原文后面。
- **收起键盘**：键盘弹出会顶起布局、改变元素 y 坐标。收起时点页面标题等纯文本区域，不要点靠近日期栏或底部导航的位置，否则会误开日期选择器或跳页。
- **时间／日期滚轮**：**直接点选滚轮上可见的数字**即可跳转，比拖动稳定；若目标不可见，在滚轮范围内（约 y 1650–2380）滑动使其出现再点，滑出该范围会完全无效。点选可能多走一格，需读回选中值并二次校正；以保存后 `hilog` 中的 `nextTriggerTime` 为最终准绳。
- **下拉选择器**：部分下拉第一次点击只获得焦点，再点一次才展开选项。
- **息屏与重启**：手机自动锁屏会阻断 `aa start` 与点击，长测试前把休眠时间调长（设置 → 显示和亮度 → 休眠）。`hdc shell reboot` 重启后 USB 调试不会自动恢复，需拔插数据线并在手机上重新允许。
- **抓日志**：`hilog -x` 导出缓冲区后管道过滤；`-x` 与 `-z` 不能同用（报 `CODE: -31`），不加 `-x` 会阻塞。缓冲区滚动快，跨分钟等待的验证（如提醒到点）应后台持续 `hdc shell hilog > watch.log` 落盘。内存与 CPU 用 `hidumper --mem <pid>`、`top -n 1 -p <pid>`。

## 专项测试方法

- **真离线**：华为手机开飞行模式默认**保持 WLAN**，必须同时关闭 WLAN 与移动数据，并用 `ping -c 1 -W 3 223.5.5.5` 确认 `Network unreachable`。控制中心从右上角下滑（`swipe 1000 30 1000 1200`）打开。
- **真机同步冲突**　在手机的「同步与数据」关闭自动同步。电脑端在独立目录用 CLI 的 `init`、`remote set URL --branch 测试分支` 和 `sync` 连接同一测试分支。先核对共同基线，再各自离线编辑，依次同步并检查双方候选。使用系统凭据助手，勿手改本机状态文件。
- **大数据量压测**　只在独立测试实例中使用合成工作区。先点「导出备份」保存当前状态，再用「恢复备份」载入分块 ZIP。生成样本可参考 [ZIP 往返测试](../../scripts/verify-archive.mjs)。恢复后保持离线。测完可用前面导出的 ZIP 恢复初始状态。

### 在安装包中验证原生 Git

1. 在空白测试实例安装包含 `libs/arm64-v8a/liblifelog_git.so` 的 HAP，启动一次计时。强制结束应用进程后重开，确认仍是同一条计时。
2. 在「更多 → 同步与数据 → 本地存储」检查「可清缓存」。未同步时也应显示数字，例如 `0 B`。若一直显示「暂时无法读取」，先检查 ArkTS 动态导入的默认导出能否调用 `execute`。独立的 Rust 测试覆盖不到这个入口。
3. 用隔离测试包从 ArkWeb 调用同一套 `invokeHarmony` 和 `createNativeGit`，保留原始 ArkTS 宿主和原生库。对公开测试仓库做匿名 HTTPS 浅拉取，核对提交、目录和正文。验证无效命令能及时收到脱敏错误，随后还能读取缓存大小。测试包不要包含账号凭据或发布配置。
4. 在同一个测试实例换回正常界面的 HAP，保留应用数据。核对非零缓存，点击「清理缓存」，确认变为 `0 B`，重开后核对原有记录的 ID、起止时间和条数。另行记录应用、模拟器和真机的覆盖情况。

### ArkWeb 恢复验证

仅在隔离的调试包和合成数据上注入故障。每次都保留一条已结束记录和一条进行中的计时，在恢复后核对两条记录的 ID 和全部字段。

1. 让渲染线程短暂阻塞，向页面发出一次输入。确认收到 `onRenderProcessNotResponding` 时显示原生提示。等待页面恢复，确认提示自行消失，原页面仍可操作，没有重新加载。
2. 在测试包中使渲染进程退出。用进程状态和 `onRenderExited` 确认实际退出，仅调用终止接口不足以证明成功。确认应用进程还在，未点击前不会自动重载。
3. 点击「重新加载页面」，核对新渲染进程和本地首页，确认秒表继续走，计时没有重复。换回无故障注入的 HAP，结束计时后重启应用，再核对记录。

### 分块 ZIP 与应用中断

1. 在独立工作区生成每个 UTC 日 30 条记录的 ZIP。分别用 5 万和 33 万条，包含删除标记和非 ASCII 文字。预览前、确认后、强停重开后都按 ID 比对字段与日期归属。记录 ZIP 字节数、预览和确认耗时、主进程与渲染进程各自的内存。使用文件选择器替身时单独标明。
2. 在生成预览和写入新日期文件期间分别强停，核对原工作区仍完整。再次启动后检查暂存页是否回收。用小组件在确认后、切换工作区前写入一条数据，旧确认应失效。新记录必须保留。
3. 在故障日志中检查 ArkTS 共享堆内存不足和主线程阻塞。批量响应必须通过受信任页面的消息端口传输，替换页面须关闭旧端口。准备日期文件时应让界面继续处理事件，持有工作区锁时不得等待异步任务。

本轮在 HarmonyOS 7 API 26 模拟器中用隔离调试包替代文件选择结果，保留原生 ZIP 读写、页面预览、确认与存储。已有 5 万条时恢复 33 万条，预览约 38 秒，确认约 86 秒。重启后 11,000 个日期文件、330,000 条记录和 330 个删除标记均与源数据相符。旧版单个 JSON 在约 29 MB 时失败的记录只适用于当时的格式和环境。上述规模为本次测试样本，实际容量受文件内容、内存和剩余磁盘空间影响。

另一次在同时构建应用的情况下，从 33 万条恢复到 5 万条再恢复至 33 万条。最后一轮预览约 69 秒、确认约 103 秒。强停重开后从界面补记一条，只调用一次 `workspace_select` 和一次 `workspace_record`，再次重开核对补记和全部原始字段。预览中途强停的测试还核对了遗留暂存页和未写完的临时文件均在下次打开时清理。

## 未覆盖项

- **未覆盖**：省电／勿扰等系统干预下的提醒表现（NTF-05）、从旧版本覆盖升级（UPG-01，回归时需先确认上一正式版有可用的同签名安装包）。
