# 测试说明

早期开发记录使用 acdev 1.2.3-ces.2；当前主线/CI 固定 acdev/SDK 1.2.3-ces.7 和 Bun 1.4.5，存储辅助回归使用 Python 3。下列完整系统历史记录的实际后端使用 Dopame 内置的 Bun 1.4.4；新功能在完整系统中的覆盖须按验证记录逐项核对。完整系统实测使用从发布镜像启动的 Dopame 开发虚拟机；它与主办方的正式验收环境分别运行。

## 开发运行时

```sh
acdev doctor
acdev test tests/tiddlywiki.e2e.ts
acdev test tests/actions.e2e.ts
acdev test tests/browse.e2e.ts
TIDDLYWIKI_MULTI_WINDOW=1 acdev test tests/tiddlywiki.e2e.ts --desktop tests/desktop --workers 1 --timeout 90000
```

覆盖编辑、慢同步请求期间保留输入、搜索、标签、删除确认和图片导入。结构化动作测试包含正文关键词与标签组合、重载读回、元数据保留、附件保护，以及真实文件选择器导入 PNG、取消、重载后的完整字节与图片解码。

`browse.e2e.ts` 从 Tools 的可见 **import** 按钮打开正常选择器，通过上游 Import 面板提交 PNG，并核对图片解码、同步完成和服务端图片字节。修复前同一测试在点击 import 时因透明 Browse 输入遮挡而失败。

多窗口用例使用最小测试桌面，以提供 `acde:open` 所需的桌面服务；默认单应用开发会话不支持 `apps.open`。测试仍点击应用的 **New window** 按钮，等待第二个独立后端加载，并检查窗口 A 保存的正文出现在窗口 B。CPU 软件渲染时页面重载允许 30 秒，未省略重载或同步断言。

## 后端恢复与磁盘故障

```sh
python3 tests/backend.py
python3 tests/backend.py --full-disk
```

覆盖已有知识库文件的更新、63 次并发创建、独立后端读取、长 Unicode 标题和文件名冲突，再用两个独立后端同时保存 24 条包含 `:`、`?` 的不同标题，重启后逐项读回正文。还检查 60 轮并发创建、删除期间的读取、修改版本、删除传播、图片与元数据文件，以及六轮强杀后重启。`--full-disk` 需要能挂载独立的 8 MiB tmpfs，测试真实 ENOSPC；特别检查图片已暂存、元数据暂存失败时保留旧文件。

## 存储边界与定点强杀

```sh
python3 tests/storage-regressions.py --evidence-dir /tmp/tiddlywiki-storage-results
```

16 个场景覆盖旧 JSON 容器、40 次同容器并发修改、四个后端同时首次启动、磁盘改标题、读取 EIO、暂时损坏的 JSON、11 种特殊标题、120 次并发图片保存、元数据替换失败，以及 60 次文本和图片类型的并发转换。故障注入只在测试后端中替换真实文件系统调用，生产代码没有测试开关。

强杀点包括图片替换、元数据替换、暂存文件同步、新图片创建、图片删除、恢复时的文件替换，以及提交记录删除。检查其他仍在运行的后端和重启后的数据，允许未确认请求保留旧版或完整新版，拒绝图片与元数据混合。恢复后还检查整个知识库目录没有遗留事务或暂存文件。

可用 `--scenario <名称>` 只运行一个场景；结果与每个后端的日志保存在指定目录。本轮本地回归使用 Bun 1.4.5，GitHub Actions 沿用配置检查和打包工作流。

## 完整 Dopame 桌面

在开发虚拟机中安装构建产物并登录测试账号，然后运行：

```sh
python3 tests/guest.py --native-drag --tiddlers-dir <实际知识库的tiddlers目录>
```

`ACDEV_VM_DIR` 应指向对应虚拟机目录；QMP socket 默认使用其中的 `run/qmp.sock`，也可以用 `--qmp-socket` 指定。

脚本验证两个独立窗口同步、实际 `.tid` 文件变化、搜索和标签，再用文件管理器与虚拟鼠标拖入随测试交付的 256×160 PNG。只检查本次导入条目的图片，验证图片和 `.meta` 分别落盘、所有窗口关闭后同一图片重新解码、同步设置保留，以及删除条目后文件消失。

还会编辑已有图片的标签，再核对元数据落盘和重开后的保留结果，使沙箱后端实际执行已有图片的事务更新。启动阶段按 `acdev webs` 的 NAME 列选择完整页面名，并在页面就绪前反复读取，避免把临时进程编号固定成窗口名。软件仿真的启动检查最多等待 120 秒；功能检查仍为 60 秒。

虚拟鼠标从文件图标中心开始，按软件模拟器的输入处理速度分步移动，避免从文件名文字开始时进入文本选择；输入事件和目标窗口的导入结果都必须成功。脚本保留知识库中的测试图片和设置，可再次运行以检查已有数据上的使用过程。

## 完整系统中的后端与文件锁

```sh
acdev vm push tests/guest-backend-proof.py /tmp/tiddlywiki-backend-proof.py
acdev vm run 'python3 /tmp/tiddlywiki-backend-proof.py --write-probe'
```

探针在开发虚拟机内以 root 读取测试应用进程的信息，核对实际运行代码的摘要、锁文件的设备号和 inode，以及私有 socket 的响应。`--write-probe` 额外创建、修改、读回并删除一个唯一名称的图片条目，验证沙箱中已有图片更新和删除所需的文件操作。只输出必要的环境路径，不输出完整进程环境。
