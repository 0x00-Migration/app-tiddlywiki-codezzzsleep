# Repository agent instructions

本仓库的 Dopame OS 移植和 Star Hunter 参赛维护，开始或接续工作时必须先读：

1. [完整参赛指南](docs/Star-Hunter-Participation-Guide-2026-12-07.md)。
2. [本项目验收清单与证据边界](docs/CONTEST-CHECKLIST.md)。
3. [README](README.md) 和 [验证记录](tests/VALIDATION.md)。

## How to apply the guide

- 完整指南是用户要求保留的 2026-12-07 历史评估与建议。原文不改写；其中旧 SHA、PR 状态、候选功能和条件分数不代表当前进度、已实现功能或官方结论。
- 本轮实际结果写入验收清单和验证记录。启动新一轮时核对当前源码、PR、CI、包哈希及官方[指南](https://0x00.community/zh-CN/events/star-hunter/guide/)、[项目清单](https://0x00.community/zh-CN/events/star-hunter/projects/)、[赛事主页](https://0x00.community/zh-CN/events/star-hunter/)。抓取失败须报告，不能把缓存当最新。
- 先理解完整核心流程，登记疑点并集中区分 Bug / Feature、评级及确认依赖，再逐项修复。一个独立缺陷一份 PR，不能把独立问题打包或为数量拆同一根因。
- 优先保住核心两轮、全退出的数据和设置、干净重建及 README 真实性，再考虑少量原创功能。不要只增加动作数量；至少三条动作应对应三条不同核心。
- 脚本按角色/名称驱动、结构化动作调试、Chief 自主自然语言任务和官方验收分别记录。CSS/evaluate 驱动不能写成 Chief 语义操作；准备好的脚本不能写成通过；未知官方分数不能预记。
- 使用当前确认的赛事工具版本。托管基线 CI 绿灯不等于本地 CES2 / E2E；公开镜像实测不等于冻结正式环境验收。
- 从准确源码提交干净构建，核对依赖、许可、包内文件、执行位和数据目录；真实取消、失败及后续补验均保留。收口只认 main，禁止 main 强推或删除。
- 用户当前指令优先；本文件和历史指南不新增外部消息、付费生成、领奖表填写等授权。定稿后避免无必要推送。
