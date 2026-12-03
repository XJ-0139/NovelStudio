# Novel Studio 小说工作台

**v0.2.0 · 本地优先的长篇写作与 AI 审阅工具**

把卷章、正文、人物关系、伏笔和时间线放在同一个工作台里。可以用提示词改写选区或整章，先并排查看差异，再决定是否采纳。分析结论带有可定位的原文引用，由作者确认后写入知识库。

[桌面版](#桌面版) · [Web 版](#快速开始) · [配置模型](#配置模型) · [基本用法](#基本用法) · [导入技能与 Agent 指南](#导入技能与-agent-指南) · [数据与备份](#数据与备份)

![Novel Studio 正文工作台，左侧为卷章目录，中间为正文，右侧为 AI 编辑助手](docs/images/workbench.png)

截图使用内置虚构示例《潮汐来信》。

## 桌面版

桌面版自带 Python 和浏览器内核，打开应用即可进入工作台。安装包可在 GitHub Actions 的 **Desktop packages** 构建结果中下载。

| 系统 | 安装方式 |
| --- | --- |
| Windows 64 位 | 运行 `.exe` 安装程序，在开始菜单打开 **Novel Studio**。 |
| macOS（Apple 芯片或 Intel） | 下载对应芯片的 `.dmg`，打开后将 **Novel Studio** 拖入「应用程序」。 |

默认数据位于 Windows 的 `%APPDATA%\Novel Studio\workspace` 或 macOS 的 `~/Library/Application Support/Novel Studio/workspace`。通过 **文件 → 打开数据目录** 可以定位当前工作区。Windows 安装包和 macOS 本地签名包可能触发系统的发布者验证，macOS 分发包可在构建时配置开发者签名与公证。

要继续使用 Web 版的项目、设置和任务历史，先关闭 Web 服务，再启动桌面版并用 `--data` 指向原 `.novel-studio` 目录。将示例路径替换为你的实际路径。

```powershell
& 'C:\path\to\Novel Studio.exe' --data 'D:\path\to\.novel-studio'
```

```bash
open -a "Novel Studio" --args --data "/path/to/.novel-studio"
```

从终端启动桌面版时，应用会继承当前终端配置的模型服务环境变量。macOS 可直接运行 `/Applications/Novel Studio.app/Contents/MacOS/Novel Studio` 来继承终端环境。

## 快速开始

### 1. 准备环境

| 项目 | 什么时候需要 |
| --- | --- |
| [Python](https://www.python.org/downloads/) | 启动工作台。建议安装 Python 3.12 或更新版本。 |
| 浏览器 | 打开本机工作台。建议使用较新的 Edge、Chrome、Firefox 或 Safari。Windows 浏览器流程已验证，macOS 尚待实机验收。 |
| [Git](https://git-scm.com/downloads) | 通过命令克隆或更新源码。也可以在 GitHub 的 **Code → Download ZIP** 下载并解压。 |
| 模型服务 | 使用真实 AI 改写和分析时，任选 Codex CLI、OpenAI API、OpenAI 兼容 API 或 Ollama。手工写作和内置改写示例可直接使用。 |

工作台使用 Python 标准库。下载源码后即可启动，无需运行 `pip install` 或安装 Node.js。

### 2. 下载并启动

在 GitHub 下载或克隆仓库，打开终端并切换到包含 `README.md` 和 `studio/` 的目录。

**Windows PowerShell**

```powershell
python --version
python -m studio.server
```

如果 Python 安装器提供的是 `py` 启动器，把上述 `python` 换成 `py -3`。

**macOS 终端**

```bash
python3 --version
python3 -m studio.server
```

打开终端打印的地址，通常是 [http://127.0.0.1:8765](http://127.0.0.1:8765)。默认端口被占用时，程序会选择空闲端口。终端保持运行，按 `Ctrl+C` 停止服务。

### 3. 体验一次差异审阅

1. 首次启动会打开示例项目 **《潮汐来信》**。在左侧点开第一章「雾港来信」。
2. 在右侧 AI 编辑助手点击 **查看示例对比**。此入口使用预编的示例改稿，可以直接切换「并排」和「行内」。
3. 点击「采纳改写」保存示例稿，或「舍弃改写」退出。采纳后可在 **历史版本** 对比并恢复。

![改写审阅窗口，并排展示修改前后并高亮新增和删除](docs/images/revision-diff.png)

常用启动参数如下。macOS 将命令中的 `python` 换成 `python3`。

```text
python -m studio.server --version
python -m studio.server --port 9876
python -m studio.server --data ./.novel-studio/my-writing-data --no-sample
```

`--no-sample` 适合创建空工作区。`--data` 用于指定或切换数据目录。

## 配置模型

在页面左下角打开 **模型设置**，选择服务，填入对应参数。点 **保存** 后重新打开设置，再点 **测试连接**。勾选 **设为默认模型服务** 后，正文编辑助手会使用该服务，分析中心还可以为每次任务单独选择。

点击 **读取模型列表**，可以从当前服务返回的目录中选择模型。兼容 API 或 Ollama 使用设置里当前填写的基础地址。模型名称也可直接输入，适用于目录读取失败或服务未列出目标模型的情况。

| 服务 | 准备内容 | 模型名称 |
| --- | --- | --- |
| Codex CLI | 安装 CLI 并用终端登录 | 留空使用 CLI 默认模型 |
| OpenAI API | `OPENAI_API_KEY` | 账户可用且支持 Responses API 结构化输出的模型 ID |
| OpenAI 兼容 API | 接口基础地址，以及服务要求的 `NOVEL_STUDIO_API_KEY` | 服务商或本地网关给出的模型 ID |
| Ollama | 本机 Ollama 服务和已下载的模型 | `ollama list` 显示的名称，包含标签 |

### Codex CLI

1. 从官方入口安装 CLI。Windows 建议用官方独立安装方式，也可从 Releases 下载对应架构的原生程序。macOS 可使用官方独立安装方式，或使用 Homebrew 安装 cask。[Codex CLI 安装说明](https://learn.chatgpt.com/docs/codex/cli) · [官方二进制下载](https://github.com/openai/codex/releases)

   **Windows PowerShell**

   ```powershell
   powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"
   ```

   **macOS 终端**

   ```bash
   curl -fsSL https://chatgpt.com/codex/install.sh | sh
   ```

2. 重新打开终端，验证安装并登录。浏览器打开后用你的 ChatGPT 账号授权，返回终端确认状态。[Codex 登录说明](https://learn.chatgpt.com/docs/auth#codex-cli)

   ```text
   codex --version
   codex login
   codex login status
   ```

   Windows 的工作台会在 `PATH` 上查找原生 `codex.exe`，可用 `Get-Command codex.exe` 验证。如果只有 `codex.cmd`，使用官方 Windows 安装方式补充原生程序。CLI 应支持 `codex exec` 的 `--ephemeral`、`--ignore-user-config`、`--ignore-rules` 和 `--output-schema` 参数，可通过 `codex exec --help` 检查。

3. 用能运行该 CLI 的终端启动工作台，在 **模型设置 → Codex CLI** 保存并测试。工作台使用临时目录和只读模式调用 CLI。如果网页登录回调失败，可按官方认证文档启用设备码登录，再执行 `codex login --device-auth`。也可以用 API Key 通过标准输入执行 `codex login --with-api-key`，此时用量计入 OpenAI API 账户。[Codex 认证方式](https://learn.chatgpt.com/docs/auth)

### OpenAI API

1. 在 OpenAI Platform 创建 API Key，确认项目有可用的 API 额度。用密钥所在的终端启动 Novel Studio。[OpenAI API 快速入门](https://developers.openai.com/api/docs/quickstart)
2. 在启动前设置 `OPENAI_API_KEY`。下面的输入方式会隐藏终端里的密钥。

   **Windows PowerShell**

   ```powershell
   $secureKey = Read-Host 'OpenAI API Key' -AsSecureString
   $env:OPENAI_API_KEY = ([pscredential]::new('api', $secureKey)).GetNetworkCredential().Password
   python -m studio.server
   ```

   **macOS 默认终端（zsh）**

   ```zsh
   read -rs 'OPENAI_API_KEY?OpenAI API Key: '
   printf '\n'
   export OPENAI_API_KEY
   python3 -m studio.server
   ```

3. 在模型设置选择 **OpenAI API**，填入账户可用的模型 ID。预填示例为 `gpt-5-mini`，可换成其他支持 Responses API 和 JSON Schema 结构化输出的模型。[结构化输出文档](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses)

### OpenAI 兼容 API

适用于提供 OpenAI 风格 Chat Completions 接口的模型服务或 Agent 网关。生成使用 `POST /chat/completions`，连接测试使用 `GET /models`。工作台会在你填写的基础地址后拼接路径。返回的 `choices[0].message.content` 应能解析为任务要求的 JSON。

以 DeepSeek 为例，在 **模型设置 → OpenAI 兼容 API** 填入：

| 字段 | 示例 |
| --- | --- |
| 接口基础地址 | `https://api.deepseek.com` |
| 模型名称 | `deepseek-flash` |
| 环境变量 | `NOVEL_STUDIO_API_KEY`，值为该服务的 API Key |

设置密钥时复用 OpenAI API 章节对应平台的命令，把变量名换成 `NOVEL_STUDIO_API_KEY`，再从同一终端启动工作台。替换为其他服务时，地址和模型名均以服务商文档为准。非本机地址使用 HTTPS。[DeepSeek 接入示例](https://api-docs.deepseek.com/quick_start/agent_integrations/)

### Ollama

1. 安装并打开 Ollama，下载适合设备的本地模型。如需手动启动服务，可在另一个终端运行 `ollama serve`。[Ollama 快速入门](https://docs.ollama.com/quickstart)

   ```text
   ollama pull gemma4:e2b
   ollama list
   ```

2. 在模型设置选择 **Ollama**，基础地址填 `http://127.0.0.1:11434`，模型名称填 `ollama list` 输出的名称，例如 `gemma4:e2b`。保存后测试连接。工作台使用原生 `/api/chat` 结构化输出，并通过 `/api/tags` 检查可连接的服务。[Ollama 结构化输出](https://docs.ollama.com/capabilities/structured-outputs)

### 常见问题

| 现象 | 排查 |
| --- | --- |
| 命令找不到 `python` 或 `codex.exe` | 重新打开终端，确认可执行文件和 `PATH`，然后从这个终端启动工作台。 |
| 提示密钥缺失 | 在运行工作台的同一个终端设置对应的环境变量，再重启工作台。 |
| 接口地址或模型不存在 | 核对基础地址和精确的模型 ID。对于兼容服务，填写基础地址，然后由工作台拼接 `/chat/completions`。 |
| 连接测试通过，任务仍失败 | 连接测试只检查 CLI 登录状态或模型目录。先用示例短段落测试真实生成，再检查模型权限、额度、上下文容量或 JSON 输出。 |
| 无法打开页面 | 检查服务终端是否仍在运行，并使用它打印的地址。也可以用 `--port` 指定另一个端口。 |

## 基本用法

| 想做什么 | 从哪里开始 |
| --- | --- |
| 导入或编排正文 | 从左上角新建项目，在「导入文稿」选择 TXT、Markdown 文件或文件夹。确认拆章与分卷结果后导入。卷章目录和章节信息可调整顺序。 |
| 查找和编辑 | 正文页自动保存。`Ctrl+S` 或 `⌘S` 立即保存，`Ctrl+K` 或 `⌘K` 搜索并定位正文。二级及以下 Markdown 标题可作为场景。 |
| AI 改写 | 拖选文字，或把光标放在段落内点击「按段落选择」。填写提示词，确认发送范围后查看「并排」或「行内」差异。 |
| 修订改稿 | 在对比窗口切到「手动编辑」。左侧用红色标出删除，右侧在输入时用绿色标出新增或替换。可展开「用提示词继续改写」，以当前改稿作为下一轮输入。每轮沿用最初的正文范围，采纳后才写入正文。 |
| 长篇分析 | 在「AI 分析中心」选择大纲、情节、人物关系、信息差、伏笔或时间线等任务。预览范围和批次后运行。失败或取消后，原正文、模型和技能版本仍匹配时可继续未完成批次。 |
| 审核故事事实 | 从候选结论点回原文，编辑说明后确认或驳回。人物档案支持别名、定向关系和按章节查看知情状态。相关证据或任务范围更新后会显示过期。 |
| 导出 | 正文页导出当前章，顶栏导出全书。格式有 Markdown 和 UTF-8 TXT，也可下载项目 ZIP。 |

TXT 导入支持 UTF-8、带 BOM 的 UTF-16 和 GB18030/GBK。单次最多导入 150 章，HTTP 请求上限为 16 MB。单文件也可从终端直接导入。

```powershell
python -m studio.importing "path/to/manuscript.md" --data ./.novel-studio/my-writing-data --title "我的小说"
```

## 导入技能与 Agent 指南

![技能库列出长篇大纲、章节与场景设计、正文修订等内置指南](docs/images/skills-library.png)

1. 打开 **技能库 → 导入文档**。可以选择单个文件、技能文件夹或粘贴文本。支持 `SKILL.md`、`AGENTS.md`、Markdown、TXT、YAML 和 JSON。
2. 选择主文档和参考资料。文件夹导入可以保留相对路径。内置范例涵盖长篇大纲、正文修订、章节与场景、人物关系、世界观、伏笔与连续性及编辑规约，可先复制再编辑。
3. 在正文编辑助手或分析中心展开 **技能与 Agent 指南**，勾选本次任务需要的文档，确认主文档和参考资料的发送范围。

导入的 Agent 指南以文本形式参与当前模型请求。工作台提供 Codex CLI 执行入口，也可通过 OpenAI 兼容 API 连接自行管理的 Agent 网关。技能页负责提供文档上下文，其中的命令、工具声明、路径和脚本作为文本处理。

## 数据与备份

- 服务仅监听 `127.0.0.1`。默认工作区是 `.novel-studio/`，其中存放 Markdown 正文、JSON 知识库与技能，以及 SQLite 任务数据库。
- 项目 ZIP 包含正文、知识库、定位锚点和历史版本。完整迁移时先停止服务，再复制整个数据目录。用 `--data` 在目标机器打开副本，即可带上任务历史和技能库。
- 调用云端模型会发送你确认的选区或章节，以及所勾选的技能文档。密钥从启动环境读取。请将实际稿件和模型密钥留在本地数据目录或系统凭据环境，GitHub 仓库用于源码和虚构示例。

## 开发与版本

```text
python -m unittest discover -s tests -v
```

测试覆盖改写采纳和恢复、跨批归并和续跑、证据校验、全文定位、导入导出和技能版本。自动测试使用内置示例和模拟模型。

桌面版使用 Node.js 22.12 或更新版本构建。Windows x64 生成安装程序，macOS 分别在 Apple 芯片和 Intel 环境构建对应的磁盘映像。

```text
cd desktop
npm ci
npm start
npm run dist
```

安装包输出到 `dist/` 下的平台目录。后端位于 [`studio/`](studio/)，浏览器界面位于 [`web/`](web/)，桌面入口位于 [`desktop/`](desktop/)。设计背景见 [本地开发参考文档](Novel_Studio_Local_Development_Reference.md)。
