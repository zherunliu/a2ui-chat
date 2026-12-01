# A2UI Chat

一个本地运行的简洁聊天页面。DeepSeek 负责生成文字和 A2UI v0.9 JSON，React 将界面描述渲染为 shadcn 组件。表单提交可以交给模型继续处理，也可以触发已注册的业务动作来更新原界面。

## 启动

需要 Node.js 22.12+（或 24）和 pnpm。请在已导出 `DEEPSEEK_API_KEY` 的终端运行：

```sh
cd /Users/worker/work/business/a2ui-chat
pnpm install
pnpm dev
```

打开 http://127.0.0.1:4317 。如果变量已在 `.zshrc` 中通过 `export` 设置，打开新的终端即可继承；普通 shell 局部变量不能传给服务。也可复制 `.env.example` 为 `.env` 后填写。密钥只由 Node 服务读取，不进入浏览器或构建产物。

可选环境变量：`DEEPSEEK_MODEL`（默认 `deepseek-flash`）、`PORT`（默认 `4317`）。请求发送到 DeepSeek 官方 Chat Completions 接口。应用仅监听本机。

```sh
pnpm check      # lint、格式、测试、类型和生产构建
pnpm format     # 统一格式
pnpm test       # 协议、联网上下文、会话恢复和动作回滚测试
pnpm build      # TypeScript 检查和生产构建
pnpm start      # 运行已构建的页面，仍需 API Key
```

## 能做什么

- Markdown 流式回复、停止生成、失败重试、回复/代码复制，外部链接在新标签页打开。
- 多会话历史、新建/切换/删除、JSON 导出。普通消息可编辑重发，普通回复可重新生成；编辑会替换后续对话并回滚受影响的 A2UI 更新。
- 模型默认可按需搜索和读取公开网页，显示执行进度、来源和读取失败提示。读取的网页上下文随会话保存，刷新后可继续追问。
- 本机工具默认可用；需要访问未授权的 localhost 或内网地址时，A2UI 弹窗展示准确地址并申请权限。允许后继续原请求，结果可用于分析和 A2UI。
- 65 个注册组件：18 个基础 A2UI 组件，以及 47 个 shadcn 扩展；包括输入、选择、日期、布局、表格、弹层、导航、反馈和图表。
- 柱状图、折线图、面积图、饼图，支持数据绑定、多数值系列、提示与图例（饼图使用第一系列）。
- 顶部「组件」可查看全部名称，并试用四种图表、表单和天气查询预览，无需调用模型。
- 界面 JSON 经协议、组件属性和父子引用校验后显示；每个失败块最多纠正一次，每轮最多纠正 3 个块；有效块仍正常显示。

文字实时显示；A2UI 块收齐并通过校验后才渲染。普通新回复创建自己的界面，只有按钮动作能更新原界面。模型输出仍具有不确定性，结构校验不验证事实、计算或业务含义。完整目录会随提示发送，复杂界面可能等待更久；纠正请求也会消耗 API 用量。A2UI 渲染器和组件预览按需加载；纯文本聊天初始 JS 约 587 KB（gzip 约 183 KB）。完整 A2UI 目录的异步包仍约 1.54 MB，构建有包体积提示。

历史保存在当前浏览器的 localStorage，最多 50 个会话、每个 2000 条消息。请求使用最近 100 条以内的非空消息，发生截取时明确提示。旧版单会话记录自动迁移；读取异常时恢复可用的消息和会话，保留原始数据后再保存；中途刷新会把未完成回复标为可重新生成。存储配额不足时提示导出或删除记录。动作提交时会将整个当前数据模型保存进界面历史，因此已提交的输入在原地更新和刷新后保留。未提交的表单草稿不保证刷新后保留。聊天页面不执行模型生成的 HTML/JS。需要本机工具时仍由服务端检查权限。

## 业务 API 示例

打开「组件 → 天气查询」，选北京、上海或深圳，再点「查询天气」。组件预览无需 DeepSeek API Key。配置好 DeepSeek 后，也可以在聊天里发送「生成一张可以选择城市并查询当前天气的卡片」。

下拉框将选中的城市 ID 写入 `/cityId`，按钮通过 `context.cityId` 触发 `lookup_weather`。应用向 `POST /api/ui-actions` 发送动作和参数。后端将城市 ID 映射到固定坐标，查询 [Open-Meteo](https://open-meteo.com/en/docs)，再返回写入原界面 `/weatherResult` 的 A2UI 更新。点击后的查询和结果渲染直接由应用完成。天气数据由 Open-Meteo 提供。

## Yukino harness 与只读工具

执行循环、模型流、工具调用配对、重试和上下文管理由 `@yukino.js/yukino` 0.0.23 接管。每次请求新建 Agent 和 ConversationManager，不加载 Yukino CLI 配置、项目 MCP、Hooks、Skills、自动记忆或默认工具注册表。

工具注册表只有以下工具：

| 工具        | 实现与范围                                                                             |
| ----------- | -------------------------------------------------------------------------------------- |
| WebFetch    | Yukino 内置 WebFetchTool；HTTP(S) 网页转 Markdown，支持重定向、缓存和取消              |
| WebSearch   | Yukino Tool 适配器，独立调用 DeepSeek 官方搜索；只发送 query，不附带本机读取和历史正文 |
| LocalRead   | 本机 HTTP GET 读取，逐地址授权、DNS 固定、重定向重新检查、响应大小限制                 |
| BrowserRead | 隔离 Chromium 读取 SPA/hash 路由；逐 origin 授权，GET/HEAD，不提供点击、填表或模型脚本 |

不注册 Shell、文件写入、Agent、Workflow、Team、MCP 分发或其他委派工具。旧自建规划器、终端执行器和分阶段公网收集已删除。WebSearch 仅在模型支持 DeepSeek 官方搜索时注册；WebFetch 不依赖此能力。

WebFetch 使用 Yukino 原生网络行为，自动跟随重定向；不具备 LocalRead 的逐跳授权和 DNS 固定约束。本机/内网读取应使用 LocalRead，禁止将内部资料发送至公网搜索。LocalRead 和 BrowserRead 的内容会发给模型，并保存在浏览器历史；不是仅在本机处理。

`LOCAL_READ_ALLOWLIST` 默认 `[]`，未命中时通过 A2UI 请求授权。精确匹配协议、主机、端口、查询；末尾 `/*` 表示路径子树。浏览器权限独立、仅覆盖当前请求及批准 origin；拒绝、停止或超时不授予权限。

```dotenv
LOCAL_READ_ALLOWLIST='["http://localhost:3000/api/status","https://intranet.example.com/help/*"]'
```

默认每请求最多 24 次模型迭代、64 次工具执行、30 分钟（含授权等待），分别由 `AGENT_MAX_ROUNDS`、`AGENT_MAX_CALLS`、`AGENT_TIMEOUT_MINUTES` 设置。A2UI 校验失败后，每轮最多另有 3 次无工具修正请求。停止请求会中断模型及正在执行的读取，注册表在请求结束时释放。

首次使用浏览器运行 `pnpm browser:install`；也可设置 `BROWSER_EXECUTABLE_PATH`。浏览器不继承登录，限制跨源资源与非 GET/HEAD 请求；需要登录或交互的页面可能无法完整读取。

A2UI 仍由本项目负责提取、协议/组件/结构校验、一次纠正、同 surface 动作更新和 React 渲染。Yukino 不替代这些展示能力。历史编辑后重建渲染状态，多会话、导出和来源展示保留。

## 验证

```sh
pnpm check
pnpm test:browser
pnpm test:e2e
```

测试使用模拟模型、真实 Yukino 执行循环和本机 HTTP/浏览器；不消费 API Key。真实公网搜索需要配置密钥后单独验证。

## 代码约定

- TypeScript strict、禁止未使用变量与显式 `any`；网络和本地存储边界用 Zod 校验，事件采用可区分联合类型。
- ESLint 检查代码和 React Hooks，Prettier 与 EditorConfig 统一格式。不要通过关闭规则绕过问题。
- UI 组件负责展示，聊天状态放在 hook，协议与流处理放在 `shared/`；浏览器不导入 `server/` 模块，不使用 `VITE_` 环境变量保存密钥。
- 修改涉及协议、历史、工具事件或更新逻辑时补充回归用例，提交前执行 `pnpm check`。GitHub Actions 已配置同一检查，但尚未在远端运行。
- 保持本地单用户范围；新增业务动作、登录、多用户或附件处理时需单独设计数据与权限边界。

## 代码位置

- `server/index.ts`：启动、静态文件服务和关闭清理。
- `server/app.ts` / `chat-route.ts`：HTTP 边界、流转发、A2UI 纠正。
- `server/deepseek.ts`：官方请求和联网事件解析。
- `server/harness.ts`：Yukino Agent 生命周期和流式事件适配。
- `server/read-tools.ts`：只读工具注册与 WebSearch 适配。
- `server/local-tools/`：授权、地址校验、受限 HTTP/浏览器读取。
- `shared/`：前后端共同的数据契约和流处理。
- `server/prompt.ts`：协议、组件目录和生成约束。
- `src/App.tsx` / `src/components/`：页面、消息、会话和预览组件。
- `src/hooks/use-chat.ts` / `src/lib/chat.ts`：会话状态、请求、持久化和编辑回滚。
- `src/components/a2ui-view.tsx`：每条回复独立的 A2UI 消息处理器。
- `src/catalog/`：A2UI 到 React/shadcn 的组件映射。
- `src/components/ui/`：组件实际使用的 shadcn UI 实现。
- `src/lib/a2ui/`：协议 schema、提取和结构校验。

## 来源

参考 [hangtiancheng/yukino-dev-agent](https://github.com/hangtiancheng/yukino-dev-agent)，本轮同步版本 `e36d16bacb9ba400d904ece0542c4467f8ef049d`。复用其 A2UI catalog、必要的 UI 依赖、协议 schema 和流式块提取器，调整目录标识及当前 A2UI React API。聊天壳、DeepSeek 服务、校验、预览和样式在本项目实现。

原项目的全栈框架、认证、数据库、工具执行、工作区、RAG 和多 agent 等功能未迁入。上游 README 标注 MIT，但该检视版本没有独立 LICENSE 文件；本项目保留来源说明，不对上游代码另行声明许可。依赖各自遵循其许可证。

## A2UI 同步与升级（2026-11-17）

先检查本地 `.ref/yukino-dev-agent` 的提示词、协议、Catalog、渲染器、动作接口和测试，再同步兼容实现。参考目录不参与本项目 lint 和格式化。本次保留已有工作区改动，并将共享 Row 换行与 DateTimeInput 无效日期修复同步到参考目录。

| 来源                                               | 本项目落点与处理                                                                                                                                             |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `catalog/`（18 基础 + 47 扩展）                    | 同步到 `src/catalog/`。格式归一化比较后，功能原本基本一致；保留本项目的 catalogId、0.14 Catalog 构造参数、按钮无障碍和动作调用适配。                         |
| `components/ui/`                                   | 保留聊天界面和 Catalog 使用的基础组件，以及授权弹窗的 showOverlay 支持。                                                                                     |
| `lib/a2ui/prompt/`                                 | 同步四种提示词生成器、schema helper、裁剪和 modifier。schema 统一引用本项目现有 JSON，避免维护两个目录。                                                     |
| `lib/ai/a2ui/extract.ts`                           | 已有实现与参考逻辑一致，保留 web_core 协议校验和跨 chunk 标签过滤。                                                                                          |
| `lib/ai/a2ui/prompt.ts`、`action.ts`、`correct.ts` | 复用生成、专用动作提示词和一次无工具纠正的设计，适配 Yukino/Express 对话流程；采用通用图表、表单、列表、表格及原地更新示例，不引入 OnCall 的业务操作与工具。 |
| `components/a2ui-view.tsx`                         | 保留本项目的历史替换重建、错误边界和消息隔离；增加动作时的数据模型快照，以及处理器释放。                                                                     |

运行时仍使用 A2UI **v0.9** 与已有的 `@a2ui/react` / `web_core` **0.14.0**。参考项目声明的 0.10 系列更旧，因此保留当前兼容版本。四种提示词生成器均可作为代码 API 使用；聊天只启用 direct-json，其余推理格式未接入运行时解码。

聊天与纠正请求使用 Yukino OpenAICompatClient；DeepSeek 原生搜索只在 WebSearch 适配器内通过官方 SDK 调用。前后端 NDJSON 事件协议和 A2UI 标签过滤保留。
动作提示词裁剪掉 createSurface/deleteSurface 的 schema，只允许同一 surface 的更新；动作未返回界面块也触发一次纠正。列表模板及相对路径动作、表格、表单和四种图表可在组件预览中查看。

验证：`pnpm check` 覆盖 lint、格式、单元/接口测试、类型及生产构建；`pnpm test:e2e` 覆盖浏览器表单编辑、提交、原地更新、刷新恢复、移动端列表/表格和已有授权流程。浏览器测试只替换模型/授权传输，使用真实 Catalog 和渲染器；服务端接口测试使用真实 OpenAI SDK、替换远端 HTTP 响应。本轮没有调用真实付费模型，不能据此保证所有自然语言需求都能生成正确界面。完整 Catalog 的异步包仍有体积提示。

本机若尚未安装当前 Playwright 的浏览器，可执行 `pnpm browser:install`，或使用已有 Chrome：

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' pnpm test:e2e
```

本次再次核对并复制参考 Catalog 和提示词基础模块；这些模块多数已与参考版本一致，没有为制造差异重复改写。复用动作 payload/完整状态提示和单次纠正流程，适配到 `shared/a2ui-action.ts` 与 `server/a2ui/correct.ts`。保留本项目的严格组件/引用校验、当前数据快照和历史重建；不复制 OnCall 工具、数据库、MCP、外部写入动作或放宽 CORS 的接口。

补充修复：动作请求校验目标与快照一致，多 surface 操作及回滚只替换目标 surface；纠正保留真实工具结果且不提供工具；JSON 字符串中的结束标签不截断界面；create/delete 正确重置界面结构；无效日期不导致渲染崩溃。界面说明文案精简，并移除品牌名称。

复杂界面回归：修复扩展组件 schema 以普通字符串表示的 child/trigger 引用被漏识别（如 Accordion.items[].child），避免误报已挂载节点为孤立组件。所有有效 A2UI 块都会输出；同一回复后续块可更新本回复内已经创建的 surface，失败块单独纠正。回归样本包含 63 个组件及四类图表，来自复杂 mock 展示需求的真实模型输出。

Schema 与布局核对：65 个组件定义、公共类型和服务端消息 schema 与参考仓库逐项一致，仅保留本项目 catalogId。基础组件与 Base UI 包装组件需要 `shadcn/tailwind.css` 中的方向、激活、展开等自定义变体；现已补齐同版本构建依赖和样式导入，修复横向 Tabs 被挤成侧栏及 Slider 轨道不可见。Row 默认允许换行，避免窄屏卡片被压成细条；该修改和日期输入防崩溃处理均同步至 `.ref/yukino-dev-agent/catalog/components/`。`tests/catalog-alignment.test.ts` 在本地参考目录可用时进行 schema 对比；浏览器回归验证方向样式、窄屏溢出和控件尺寸。
