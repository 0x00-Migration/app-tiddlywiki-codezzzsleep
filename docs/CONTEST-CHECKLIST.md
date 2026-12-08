# tiddlywiki：Star Hunter 验收清单

更新：2026-12-08，北京时间。文档加入前的主线基准为 `ed0050f5e924469f2fd8f09c654d15fe689b1bb5`。后续文档提交不改变运行实现；最终包必须再绑定准确 main SHA。

## 完整资料与来源

用户要求将[完整参赛指南](Star-Hunter-Participation-Guide-2026-12-07.md)落实到仓库，供后续 Agent 读取。此文件逐字保存 2026-12-07 原文，SHA-256：`ceffee92af9d02ecda0abd3b7380f6b9ad8137c0cd9318d349b5bffb9829df6d`。其中“当前状态”和建议日程属于历史快照；不要将旧的待办或条件分数覆盖本清单。

官方当前来源：[选手指南](https://0x00.community/zh-CN/events/star-hunter/guide/)、[项目清单](https://0x00.community/zh-CN/events/star-hunter/projects/)、[赛事主页](https://0x00.community/zh-CN/events/star-hunter/)。截至本轮，指南指定 `acdev/SDK 1.2.3-ces.2`，提交只认 `main`，作品截止北京时间 2026-12-10 23:59:59；新一轮必须重新核对。

## 按实际使用顺序验收

- 打开 server edition 并查看 Server status。
- 同条目两轮新增、编辑、删除含标签正文，核对真实 .tid 新增/更新/删除。
- 两个窗口检查服务端同步；第二轮沿用第一轮数据。
- 从文件管理器真实拖入图片，核对独立图片和 .meta、标签、解码；完全退出后核对图片、正文和修改的设置。
- 按标签查看，并以标题不含有的独特正文词搜索。

结构化动作映射：`save_tiddler` → 核心 2；`search_tiddlers` → 核心 5；`import_image` → 核心 4。`read_tiddler` 是读回辅助，不能另算一条独立核心。

## 当前证据

- 已通过：开发三组 E2E 及带桌面服务的 35 断言多窗口回归通过。含可访问名称修复的公开镜像候选通过同条目两轮、跨窗正文搜索/同步、标签、全退设置/正文保留、删除读回、真实 GTK 导图、真实文件管理器拖图、独立图片/.meta 落盘与重开解码。
- 可复核记录：[tests/VALIDATION.md](../tests/VALIDATION.md)。保留其环境、候选 SHA、标记和限制，不重复宣称旧版结果为新版。
- 三应用均已从固定源码进行冻结依赖安装和干净 check/build；公开镜像候选与发布代码的运行文件已比对。文档更新后最终 main 与包的绑定在最终重建记录中刷新。
- 托管 CI 仍用原有 `acdev 1.2.3` check/build；本地 CES2 / E2E 独立通过。GitHub 因当前 OAuth 缺少 `workflow` scope 拒绝 CES2 / E2E 工作流更新；该补丁独立保存，没有用托管基线成功冒充 CES2 / E2E。

## 尚未通过或未知

- 保留 reload 五秒超时、缺少桌面开窗服务和原生图片脚本定位中断的失败及后续恢复证据。TCG 关闭应用后调用曾在运行时十秒注册截止返回 `no_handler`，页面就绪后同一查询成功。
- 真实总管已通过自然语言选择并调用 save_tiddler、search_tiddlers、import_image，覆盖三条不同核心，返回与磁盘/数据库逐项匹配；见 [CURRENT-ACCEPTANCE-20261208.json](../tests/CURRENT-ACCEPTANCE-20261208.json)。完整自主界面核心验收仍未完成；当前只使用已配置的 DeepSeek；完整自主界面任务仍待补齐。
- 公开 12/05 镜像与官方 12/04 冻结环境等价关系未知；TCG 启动等待不能直接判为源码 Bug，也不能声称目标机冷唤起稳定通过。
- 官方优秀等级、+10 语义操作、+15 调用、原创功能分和排名均待官方判断。B 档基础 20 分同样以优秀为前提，当前没有已确认得分。

## 下一轮必要检查

1. 读取上述三份资料，核对当前 main / PR / CI；复用有准确提交和环境的证据，不盲目重跑。
2. 确认依赖或运行代码是否变化。若变化，再跑相关核心、动作、同数据两轮及全退出持久化；只改文档无需重复整轮 E2E。
3. 从准确 main 干净重建、保存文件树/执行位/包 SHA；逐项核对 README 与实际。
4. 目标环境可用时补齐 Chief 自然语言及冷唤起验收，保存失败和成功；官方公告未确认前保持待验。
5. 代码截止前收口；攻略投稿、申诉和领奖表属于独立后续事项，按完整指南检查日期和授权。

本地回归入口（工具版本先核对）：

```sh
bun install --frozen-lockfile
acdev check --platform linux
acdev build
acdev test tests/tiddlywiki.e2e.ts
acdev test tests/actions.e2e.ts
TIDDLYWIKI_MULTI_WINDOW=1 acdev test tests/tiddlywiki.e2e.ts --desktop tests/desktop
```

## 2026-12-08 真实总管验收更新

真实总管已通过自然语言选择并调用 save_tiddler、search_tiddlers、import_image，覆盖三条不同核心，返回与磁盘/数据库逐项匹配；见 [CURRENT-ACCEPTANCE-20261208.json](../tests/CURRENT-ACCEPTANCE-20261208.json)。完整自主界面核心验收仍未完成；当前只使用已配置的 DeepSeek；完整自主界面任务仍待补齐。

使用公开 12/05 镜像、TCG、acdev/SDK 1.2.3-ces.2、客机 Bun 1.4.4；指定 已退役服务 的 已退役的历史模型，经本地 Responses 协议转换实际请求。图片是模型发起功能后，用户经正常文件选择器提供，未注入文件。Bridge 本身不重试 POST；OS SDK 的独立重试有单独记录。模型请求成功、应用调用成功、界面核心全通过和官方计分分别记录。官方优秀、分数及排名仍未知。
