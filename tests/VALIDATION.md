# 验证记录

## 2026-12-10：取消选图竞争修复候选

基线 main：`cc6bc56663bd50f3af8309bfffc19a065b35f02e`。动作中止或页面 Cancel 会先移除页面对话框，但原生 `showOpenFilePicker()` 可能尚未返回，旧实现因此允许第二个图片动作进入，迟到结果仍会调用 `getFile()`。本候选在原生请求结束前保留独占状态，取消后忽略迟到选择。

`node --test tests/picker-cancellation.test.mjs` 在最小 DOM 和延迟选图响应中运行实际实现：原基线 2 通过、2 失败；候选 4 通过、0 失败。覆盖 AbortSignal、页面 Cancel、选择前取消、原生取消/失败、重试，以及取消后不再读取文件、不调用写接口。该结果属于模拟边界回归，不代表真实 GTK、Chief 或原生崩溃验收。

Bun 1.4.5、acdev/SDK 1.2.3-ces.7 下，冻结依赖安装、Linux 配置检查与干净构建通过。开发运行时的 TiddlyWiki E2E 通过（1 项、32 个断言），覆盖条目和图片的保存、同步、搜索和删除。完整 OS 重开、自主总管验收及历史 `acdes` SIGSEGV 根因另行验证。

## 历史原生转储补查（2026-12-09）

在原公开镜像派生测试盘的持久 core 中，12-08 14:23:05 UTC 的 acdes SIGSEGV，其 ELF NT_PRPSINFO 启动参数指向 TiddlyWiki，SIG=11。解析先用已知 Memos core 的故障线程与RIP校准；不能将其他线程的同一信号字段误作故障线程。该历史转储未由其元数据绑定应用源码SHA，根因仍未知，不声称当前 main 新复现或已修复。[风险记录](NATIVE-CRASH-RISK-20261209.json)。

原测试期间系统日志为volatile；本轮持久文件没有新增acdes core不证明稳定性通过。收尾为专用测试VM配置128MiB上限的持久日志用于未来定位，这发生于应用验收任务之后，未修改应用安装包或数据。完整core、启动参数和内存不公开，过去的成功与失败各自保留。

## 可见导入按钮兼容修复（2026-12-09，CES.7）

上游将透明文件输入覆盖在 Tools 的 **import** 按钮上，原生具名点击返回 `covered by another element: <button "Browse">`，真实总管旧任务也未能打开选图器。适配层隐藏这层覆盖，让可见按钮点击原有文件输入；保留其类型限制、多选、change 事件及上游导入流程。

同一开发回归修复前失败，修复后通过，验证从可见按钮选择 PNG、正常 Import、256×160 解码、同步完成及服务端字节相等。当前四项 headless E2E 全过，独立桌面多窗口 E2E 通过，配置检查与构建通过。参见 [基线日志](evidence/file-input-before-ces7.log)、[修复日志](evidence/file-input-after-ces7.log)和[证据摘要](evidence/file-input-ces7.json)。

公开 12/05 镜像的 CES.7 CLI/SDK、TCG 环境中，真实 TokenRhythm/DeepSeek 总管已从可见 import 打开原生选图器，通过上游 Import 导入一张 PNG；磁盘图片与选择的原文件 SHA-256 相同，两轮正文及隔离的27个原文件均保留。首次导入任务未完成标签保存；随后独立续验以8次工具调用、9次DeepSeek响应完成标签保存。模型不支持图像输入；[独立窗口截图](evidence/file-input-native-ces7.png)及只读检查确认图片正常显示、180×180解码完成、同步无待写入。原失败与后续补验分别保留。随后真实界面将 Palette 从 Vanilla 改为 Blue，全窗口关闭并重开后，两轮正文、图片标签与 Blue 均读回；实际45次工具调用、46次DeepSeek响应。冷启动期间首次打开未及时出现窗口，第二次 open_app 返回 already running，另有两次工具错误；不判一次冷启动或稳定性通过。未执行真实拖拽；完整界面和正式稳定性验收仍未通过。

2026-12-05（北京时间）。本机使用 acdev 1.2.3 和 Bun 1.4.5，完整系统使用发布镜像派生的 Dopame 开发虚拟机。虚拟机采用 QEMU TCG 软件模拟，本轮实际后端使用系统内置 Bun 1.4.4；此记录是本地实测，正式验收由主办方另行执行。

## 本轮存储补测

| 检查 | 结果与证据 |
| --- | --- |
| 16 项独立存储回归 | 全部通过。[结果 JSON](evidence/deep-storage-results.json)、[运行日志](evidence/deep-storage.log) |
| 旧 JSON 容器修改、40 次双后端并发修改、删除一条及最后一条 | 同文件的其他条目保留，重启后逐项读回 |
| 四个后端同时首次打开同一知识库 | 配置文件完整，四个后端读取同一条保存数据 |
| 磁盘改标题、读取 EIO、暂时损坏的 JSON | 旧标题移除；读取故障为 503，修复后恢复为 200，真实删除为 404 |
| 11 种特殊标题、60 次文本与图片类型并发转换 | 已确认的数据在重启后保留 |
| 120 次并发图片保存与同时读取 | 图片字节和元数据属于同一版本；读取次数见结果 JSON |
| 图片元数据替换阶段注入 ENOSPC | 返回 507，图片和元数据字节保持原样，重启后仍可读取 |
| 七个定点强杀场景 | 图片替换、元数据替换、暂存同步、创建、删除、恢复再中断及提交点检查均通过 |
| 六轮已确认写入后的强杀重启、真实 8 MiB tmpfs 写满与恢复 | 通过。[后端日志](evidence/deep-backend.log) |
| 开发运行时编辑、慢同步输入、搜索、标签、删除、图片 | 1 项测试通过。[日志](evidence/deep-development-ui.log) |
| 构建最终安装包 | 通过。[日志](evidence/deep-build.log) |
| 完整系统中两个沙箱后端的文件锁及实际运行代码 | 相同设备号和 inode，相同代码 SHA-256；私有 socket 返回 200。[证明 JSON](evidence/deep-sandbox-proof.json) |
| 实际沙箱后端的 Bun 版本 | 从运行进程的可执行文件读取，确认为 1.4.4；安装包由本机 1.4.5 构建。[版本证明](evidence/deep-runtime-proof.json) |
| 沙箱中创建、改写、读回并删除已有图片 | 创建、更新和删除均为 204，PNG 字节逐一核对一致。[证明 JSON](evidence/deep-sandbox-proof.json) |
| 当前安装包的完整桌面流程 | 双窗口同步、真实 PNG 拖入、已有图片标签变更、完全关闭重开、设置保留及删除落盘均通过。[日志](evidence/deep-desktop.log)、[截图](evidence/deep-desktop.png)、[磁盘摘要](evidence/deep-disk-proof.json) |

原补测复现了旧 JSON 容器中的兄弟条目丢失及磁盘改标题后的旧缓存残留，[原始日志](evidence/deep-original-probes.log) 保留了 404 和错误的 200。新增定点强杀还复现了新图片配旧元数据和暂存文件遗留；损坏的 JSON 被上游静默忽略，导致现存条目错误返回 404。[强杀基线](evidence/deep-crash-baseline.json)、[JSON 基线](evidence/deep-json-baseline.json)。基线中尚不存在的提交及恢复注入点会超时，这些超时不单独计为已复现的应用故障。

实现保留 JSON 容器并在锁内合并修改，目录扫描完成后再更新缓存。图片与元数据事务使用已同步的暂存文件、旧版本硬链接和恢复记录；成功响应在事务提交和目录同步之后返回。未确认写入在强杀后允许恢复为旧版或完整新版，拒绝新旧混合；已确认写入另有六轮逐项读回检查。

沙箱中实际运行的 `backend/server.js` SHA-256 为 `f99114be90663c8630cf4dbf461891d0f35dbe263556be1a436d19f5e9f25386`，与安装包一致。两个后端的共享锁设备号为 `65026`、inode 为 `120462`。这些是本次开发虚拟机中的实测值。

桌面补测曾因 60 秒启动等待、启动时变化的页面编号和列表文字选择而失败，[失败记录](evidence/deep-desktop-retries.log) 已保留。最终驱动按 NAME 列读取完整页面名，并在页面就绪前重新读取；仅启动阶段允许 120 秒等待，使用图标中心开始拖动。本次完整成功运行的首窗口就绪耗时为 42.5 秒，另一次启动检查曾耗时 77.5 秒。[拖放事件诊断](evidence/deep-drag-events.json) 捕获真实 `dragstart` 和携带单个 File 的 `drop`。

完全关闭重开后，本次 PNG 的 SHA-256 为 `5cf559498a0aebce05946cf167495a9cf6cbf1595239b62e3f8e958eb74c599f`，与输入文件相同，新增的图片标签也仍存在。GitHub Actions 沿用配置检查和打包流程；深度回归由本轮本地与开发虚拟机实测日志记录。

## 首次提交的验收（6d453ce）

| 检查 | 结果与证据 |
| --- | --- |
| 仅用待提交源码重新安装依赖、检查配置并构建 | 通过。[构建日志](evidence/clean-build.log) |
| 开发运行时的编辑、延迟同步、搜索、标签、删除和图片导入 | 1 项测试通过，包含删除后过期读取的检查。[日志](evidence/development-ui.log) |
| 63 次并发创建、24 次双后端同时保存碰撞标题、长 Unicode 标题、旧文件保留 | 通过，重启后逐项读回。[后端日志](evidence/backend.log) |
| 60 轮创建、删除与同时读取 | 186 次读取，未出现错误的存储故障响应。[后端日志](evidence/backend.log) |
| 六轮后端强杀重启、真实 ENOSPC、图片元数据暂存失败及释放空间后重试 | 通过。[后端日志](evidence/backend.log) |
| 完整桌面连续两轮核心功能检查 | 均通过。[第一轮](evidence/desktop-round1.log)、[第二轮](evidence/desktop-round2.log) |
| 实际拖入的 256×160 PNG、图片与元数据落盘、所有窗口关闭重开、设置保留、删除落盘 | 均通过，磁盘图片 SHA-256 与输入文件一致。[磁盘记录](evidence/disk-proof.json)、[桌面截图](evidence/desktop.png) |

补测曾复现两个并发问题：不同标题中的 `:`、`?` 被转换成相同文件名，24 次已确认保存中重启后丢失 12 条；另一后端在目录扫描期间删除文件，会产生偶发 503。最终实现使用完整标题摘要生成新文件名，保留既有文件路径和其他条目的文件，并跳过扫描过程中已被删除的文件。另修复了删除后过期读取的正常 404 被显示为同步错误的问题。上述情况已加入回归检查。

桌面安装包从待提交源码单独重新构建，安装时替换完整包目录。安装后后端文件的 SHA-256 与构建结果一致；具体摘要见磁盘记录。以上日志覆盖所列场景，未将进程强杀测试表述为整机突然断电测试。


## 2026-12-07：赛事运行时与调用覆盖补验

使用 acdev 1.2.3-ces.2、同版本 SDK 和 Bun 1.4.5。`acdev doctor` 无错误；无显示器、CPU 软件渲染和未全局安装 agent skill 为环境警告。[Doctor](evidence/recovery-doctor.log)、[配置检查](evidence/recovery-check.log)、[构建](evidence/recovery-build.log) 均完成。

[开发测试](evidence/recovery-tests.log) 为 3 通过、0 失败：原核心流程、正文词与标签组合查询、元数据保留、附件保护，以及真实选图、取消、持久化字节与重载后图片解码。[独立窗口测试](evidence/recovery-multiwindow.log) 另为 1 通过、0 失败，点击 New window 后检查第二后端与服务器同步。该用例显式使用 `--desktop tests/desktop`；单应用测试会话中的 `apps.open` 不受支持。

复验时保留了两项原始失败：页面重载超过默认 5 秒，后改为允许 30 秒并保留读回断言；多窗口在默认单应用会话不受支持，改用具备桌面服务的测试夹具。增强图片可见性检查还发现新动作把导航事件送到根 widget，图片保存后未打开；现跟随原生 hash 链接，导入后及重载后均验证实际解码尺寸。

本段结果属于开发运行时；本轮候选包的完整 OS、全窗口退出重开和原生图片证据见下节。系统总管自然语言审批及正式验收仍未证明。前文完整 OS 历史证据保留其原有版本和范围。

当前托管 CI 保留基线 acdev 1.2.3 的配置检查和构建，未运行上述 E2E。GitHub 因当前 OAuth 凭据缺少 workflow scope 拒绝了同批工作流更新的发布；CES2、固定 Bun 与 E2E/多窗步骤已另存 `tiddlywiki-ces2-ci.patch`，待具备工作流发布权限后单独应用提交。本地通过不等于托管 CES2/E2E 已通过。


## 2026-12-07：标题和搜索字段的语义名称修复

完整 OS 的语义树复核发现标题输入与侧栏搜索输入缺少可读名字；正文与标签输入原有名字可用。适配层仅为这两个字段添加 `Tiddler title` 和 `Search tiddlers`，不改编辑器或搜索逻辑。核心回归改为按 textbox/searchbox 的名称定位。

相同修复此前已在本地 Feature 候选分支上使用 CES2、Bun 1.4.5 和最小测试桌面通过多窗口核心回归（[日志](evidence/recovery-a11y-tests.log)）；该结果不是仅含本修复的 main 分支独立运行，也不将 Feature 功能视为已合入 main。本修复与 Feature 无代码依赖，后续完整系统记录仍须与实际安装版本对应。

## 2026-12-07：最终候选的完整系统语义复验

最终候选在官方公开 `20261205T020004Z` 镜像派生的开发虚拟机运行，使用软件模拟；构建机为 CES2/Bun 1.4.5，系统后端为镜像内置 Bun 1.4.4。该公开镜像与主办方按 12 月 4 日冻结的正式验收环境未获等价确认。安装后后端 SHA-256 为 `e370bf7b0bb82eb8bbe76d060ca793a05e279b7e49b810d75003cc790e4e9edb`，语义命名修复已包含在候选前端。

标记 `3f6e6581` 的[操作记录](evidence/semantic-recovery-tiddlywiki-3f6e6581.jsonl)、[短日志](evidence/os-tw-semantic-recovery-attempt4.log)和[审查摘要](evidence/os-semantic-summary-3f6e6581.json)包含 9 项通过检查：服务器版 **Server status** 控件可见；新建带标签条目后保存；同一条目两轮修改正文，每轮从窗口 B 搜索正文关键词并点击读回；全窗口退出重开后正文保留；已有轮询设置值仍为 `3500`；最后通过具名删除确认对话框删除，界面无条目且服务器 GET 返回 404。标签与正文随每轮保存核对。

写操作由可读角色和名称驱动，只读 DOM/GET 核对保存结果。复验保留第一轮数据继续第二轮，没有将已有轮询值保留说成新增一次设置变更。该语义脚本未包含图片拖放、图片文件与元数据落盘，记录中的 `LIMIT` 明确保留；下列图片专项补充该范围。

标记 `12f53cab` 的[完整核心及真实拖放日志](evidence/os-tiddlywiki-candidate-native-drag-recovery.log)全程通过：服务器版、实际 `.tid` 增改删与标签/正文搜索、第二窗口同步；通过真实文件管理器和 QMP 鼠标拖入 PNG；独立图片与 `.meta` 落盘、已有图片元数据更新；所有窗口退出重开后图片解码及既有轮询设置保留。该次首窗口就绪耗时 31.2 秒，未掩盖软件模拟的启动延迟。

图片动作也使用真实 GTK 选择器选择 PNG，返回[独立图片条目](evidence/os-tiddlywiki-import_image-e1af8978.log)。原驱动已完成导入后解码、全退出重开、GET 字节/类型/标签相等断言，随后因假定图片链接仍在侧栏而[停止](evidence/os-tw-native-image-recovery.log)；前置断言由执行代理核查，不伪称整份脚本通过。同一图片随后通过具名 **Search tiddlers** 搜索并点击，[重开后解码检查通过](evidence/semantic-recovery-tiddlywiki-native-reopen.jsonl)，未重新导入重复数据。[核对说明](evidence/os-tw-native-image-recovery-reconciliation.json)保留原始失败、成功断言与补齐范围。

上述完整系统结果仍不证明系统总管独立根据自然语言规划、选择控件或动作并完成审批；正式冻结环境验收、优秀等级及加分尚无官方结果。

## Real system Chief acceptance (2026-12-08)

Current results supersede the earlier unverified natural-language items above. 真实总管已通过自然语言选择并调用 save_tiddler、search_tiddlers、import_image，覆盖三条不同核心，返回与磁盘/数据库逐项匹配；见 [CURRENT-ACCEPTANCE-20261208.json](CURRENT-ACCEPTANCE-20261208.json)。完整自主界面核心验收仍未完成；当前只使用已配置的 DeepSeek；完整自主界面任务仍待补齐。

The runtime source SHA, exact actual model calls and outputs, persistence evidence and remaining limits are in [CURRENT-ACCEPTANCE-20261208.json](CURRENT-ACCEPTANCE-20261208.json). This was the public 2026-12-05 OS under TCG with SDK 1.2.3-ces.2, guest Bun 1.4.4 and the user-selected 已退役服务 已退役的历史模型 via a local Responses adapter. User file selection is recorded separately. No official grade or score is claimed.

## Current model service cleanup (2026-12-08)

Current real Chief tests use TokenRhythm / deepseek-v4.1-flash-1017. The retired service and local transport have been removed. Original provider-specific records are retained privately; historical descriptions here use neutral names and are not relabelled as current-model tests.

## Automated developer E2E in CES.7 CI (2026-12-09)

The workflow now pins Bun1.4.5 and runs the existing headless developer E2E before rebuilding the package. Failure diagnostics are uploaded separately and excluded from the installable artifact. TiddlyWiki additionally runs its desktop multi-window scenario. Each result is bound to the GitHub run for its exact commit. This does not substitute for real Chief operations or complete-OS persistence/stability checks.
