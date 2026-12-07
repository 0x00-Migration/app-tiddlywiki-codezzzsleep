# TiddlyWiki for Dopame OS

TiddlyWiki 的服务器版可以编辑、搜索和同步个人知识库。Dopame OS 版带有完整的本地服务和编辑界面。

## 原项目

使用 [TiddlyWiki 5.4.1](https://github.com/TiddlyWiki/TiddlyWiki5/releases/tag/v5.4.1)，上游提交为 `d391595836e2aead565480763f9bf9eb52e29e75`。上游和本迁移遵循 [BSD-3-Clause 许可证](LICENSE)。依赖版本和完整性校验值由 `bun.lock` 固定。

## 安装与开发

更新已有安装前先保存修改，关闭全部 TiddlyWiki 窗口，再替换安装目录。

把解包后的构建目录放进 Dopame OS 的 `~/.local/share/acde/packages/tiddlywiki/`，确保 `package.json`、`web/` 和 `backend/` 直接位于该目录下。如果系统设置了 `XDG_DATA_HOME`，安装到其中的 `acde/packages/tiddlywiki/`。从应用列表打开 **TiddlyWiki**，首次启动会初始化本地知识库。

用 acdev 1.2.3 和 Bun 1.4.5 构建。

```sh
bun install --frozen-lockfile
acdev check --platform linux
acdev build
```

产物位于 `.acde/`。可使用 `acdev dev` 启动开发运行时。

## 迁移改动

- 启动时使用上游 `editions/server` 的配置，载入同版本的核心代码、vanilla / snowwhite 主题及 tiddlyweb、filesystem、highlight 插件。前端由这套服务生成，运行时无需外部服务。
- 后端由 Dopame 的 Bun 运行。TiddlyWiki 的 HTTP 监听通过 Dopame 运行时进入应用专属的 Unix socket。完整系统为每个窗口启动独立后端，各后端在处理请求前读取共享的持久知识库，保证窗口间的创建、修改和删除能被同步获取。条目版本使用内容哈希。
- 将维基存入 `ACDE_APP_DATA/wiki/`。Dopame OS 旧镜像如把应用数据目录放在临时文件系统，优先用已挂载的应用私有持久化目录 `storage/app-tiddlywiki/tiddlywiki-backend/wiki/`。实际条目和图片位于所选知识库的 `tiddlers/` 下。
- 用上游同页文本编辑器替代 iframe 编辑器，并保留工具栏的文本修改操作。删除条目和放弃编辑均使用页面内的确认对话框。
- 将服务端轮询的默认间隔设为 3 秒。知识库可以通过 `$:/config/SyncPollingInterval` 调整这个值。
- 保存采用临时文件、同步磁盘和原子替换，HTTP 成功响应在文件落盘后返回。磁盘写满会返回错误并保留旧条目，释放空间后可以重试。
- 编辑和删除旧 JSON 容器中的条目时保留同文件的其他条目。多窗口通过文件锁读取和修改共享知识库；暂时损坏的 JSON 返回读取错误，避免被同步客户端当作条目删除。
- 图片和元数据作为一个事务保存或删除。意外退出后先恢复到完整版本，再接受请求；恢复过程再次中断也可以重试。备份知识库时关闭全部窗口，复制整个 `wiki/` 目录。
- 新文件名包含完整标题的 SHA-256 摘要，避免不同窗口同时保存的标题因标点替换而共用同一个文件。已有知识库文件在同类型更新时沿用原路径。
- 已删除条目的过期读取返回空结果，避免正常删除被显示为同步错误。

## 服务与使用范围

随包带有 TiddlyWiki 5.4.1 的服务器与页面资源，使用 Dopame 提供的 Bun 后端运行时；前后端通过应用的同源 HTTP 路径和 Unix socket 通信。没有需要现场安装的数据库或外部服务。

本版用于本地个人知识库，不提供远程账号管理。多窗口通过轮询同步，未实现同时编辑同一条目时的自动内容合并。界面保留上游默认的英文按钮。

## 验收

1. **服务器版。** 打开应用，侧栏应显示 **Server status**。展开后可查看服务端状态。
2. **创建、编辑和删除。** 点击 **new tiddler**，输入标题 `Roadmap`、正文 `发布清单中的测试内容`，添加标签 `release`，再点 **Confirm changes to this tiddler**。同步完成后应在数据目录的 `tiddlers/` 看到对应 `.tid` 文件，文件名含标题摘要，文件头为 `title: Roadmap`。修改正文并保存，文件应更新。进入编辑状态点击 **Delete this tiddler** 并确认，条目与文件应移除。
3. **两个窗口同步。** 点击侧栏的 **New window** 打开第二个 TiddlyWiki 窗口。在第一个窗口新建并保存一条新条目。在第二个窗口用搜索框查询它，等待下一次同步轮询后应能打开该条目。
4. **图片文件。** 将本地 PNG 拖入窗口，检查导入列表，然后点击 **Import**。图片应能在条目中打开。数据目录里会保存图片及其 `.meta` 文件，元数据的 `title` 对应图片条目标题。全部退出并重开后，图片仍应能够显示。
5. **标签和搜索。** 保存带 `release` 标签的条目，在条目上点击标签查看同标签条目。在侧栏搜索独特的正文词，结果中应找到该条目。

## AI 工具

使用 OpenAI Codex 辅助编写兼容补丁、验证构建与迁移功能。

## 总管界面操作

应用同时声明了三个结构化总管动作。可以让总管按“保存知识条目 → 按标题关键词或标签查找 → 读取正文”的顺序调用，不需要代填表单。

| 动作 | 用途 |
| --- | --- |
| `save_tiddler` | 用指定标题保存文本条目。已有文本条目会更新正文；省略标签时保留原标签和其他字段。系统条目和图片附件不能用此动作修改。 |
| `search_tiddlers` | 按标题关键词、精确标签或两者查找，返回最多 20 个标题和打开链接。 |
| `read_tiddler` | 按精确标题读取已保存正文、标签和打开链接。 |

例如，让总管保存标题为“Dopame 学习笔记”、标签为“学习”的条目，再按“Dopame”与“学习”查找并读取正文。正文中的 TiddlyWiki 链接沿用原有格式。文本限 65536 字符；保存操作使用原有持久存储，页面会同步收到更改。

`acdev test tests/actions.e2e.ts` 验证真实动作调用、更新后标签及自定义字段保留、重载后的读回，以及系统条目和附件保护。

创建、编辑、保存、删除和搜索沿用上游的按钮名称、输入框和 `aria-label`；新增的 **New window** 是标准按钮。总管可以通过这些界面元素操作本地知识库。

开发测试入口和测试范围见 [测试说明](tests/README.md)，实测结果与证据见 [验证记录](tests/VALIDATION.md)。
