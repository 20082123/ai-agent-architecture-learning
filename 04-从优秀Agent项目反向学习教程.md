# 从优秀 Agent 项目反向学习教程

> 模仿 `learn-claude-code` 的读法：不要先追所有细节。先找到一个机制，把它拆成最小循环，仿写一版，再回到源码验证。

---

## 先给结论

Claude Code、Hermes Agent、OpenClaw 不是三个“框架名字”。

它们分别代表三种 Agent Harness 能力：

| 项目 | 最值得学的能力 | 你要仿写什么 |
|---|---|---|
| Claude Code | 单会话 Agent Loop、工具权限、任务系统、上下文管理 | 一个能流式执行工具、能管任务、能审权限的本地 coding agent |
| Hermes Agent | 多模型适配、工具注册、技能系统、CLI/Gateway 双入口、故障恢复 | 一个可换模型、可插技能、可从 CLI 和消息渠道调用的通用 agent |
| OpenClaw | 插件化控制平面、多通道接入、会话键、内存插件、子代理绑定 | 一个“核心瘦、能力靠插件、消息渠道可扩展”的个人助理底座 |

学习目标不是“复制它们”。

学习目标是抽出这些模式：

```
Agent Product = Model + Harness

Harness = Loop + Tools + State + Permissions + Memory + Channels + Plugins
```

模型负责推理。

Harness 负责让推理变成可靠动作。

---

## 这篇教程怎么读

每个单元都按同一个格式：

1. 看源码入口
2. 问一个架构问题
3. 抄一个最小骨架
4. 做一个练习
5. 形成一段面试话术

不要一上来读 10 万行。

每次只读一个机制。

---

## 0. 源码地图

### Claude Code

优先读这些路径：

| 机制 | 路径 |
|---|---|
| 权限系统 | `claude-code-2.1.87/claude-code-2.1.87/src/utils/permissions/permissions.ts` |
| 任务状态 | `claude-code-2.1.87/claude-code-2.1.87/src/utils/task/framework.ts` |
| 上下文窗口 | `claude-code-2.1.87/claude-code-2.1.87/src/utils/context.ts` |
| 多 Agent 协作提示 | `claude-code-2.1.87/claude-code-2.1.87/src/coordinator/coordinatorMode.ts` |
| 后台/远程会话 | `claude-code-2.1.87/claude-code-2.1.87/src/bridge/bridgeMain.ts` |

Claude Code 的读法：看它如何把模型动作限制在一个可控工作区里。

### Hermes Agent

优先读这些路径：

| 机制 | 路径 |
|---|---|
| 总体导览 | `hermes-agent/AGENTS.md` |
| 主循环 | `hermes-agent/run_agent.py` |
| 工具编排 | `hermes-agent/model_tools.py` |
| 工具集合 | `hermes-agent/toolsets.py` |
| CLI 编排 | `hermes-agent/cli.py` |
| 会话存储 | `hermes-agent/hermes_state.py` |
| 网关入口 | `hermes-agent/gateway/run.py` |
| 平台适配 | `hermes-agent/gateway/platforms/` |
| ACP 集成 | `hermes-agent/acp_adapter/` |

Hermes 的读法：看它如何把一个 agent 从“本地 CLI”扩展到“消息网关、定时任务、TUI、ACP”。

### OpenClaw

优先读这些路径：

| 机制 | 路径 |
|---|---|
| 项目愿景 | `openclaw/VISION.md` |
| 开发边界 | `openclaw/AGENTS.md` |
| Agent 核心 | `openclaw/src/agents/` |
| 渠道回合内核 | `openclaw/src/channels/turn/kernel.ts` |
| 插件 SDK | `openclaw/src/plugin-sdk/` |
| 插件加载 | `openclaw/src/plugins/` |
| 主动记忆插件 | `openclaw/extensions/active-memory/index.ts` |
| Discord 线程绑定 | `openclaw/extensions/discord/src/monitor/thread-bindings.ts` |

OpenClaw 的读法：看它如何保持核心瘦，把能力放到插件、渠道、运行时 seam 里。

---

## 1. 学 Claude Code：先写最小 Agent Loop

### 架构问题

为什么 Agent 不是一次 API 调用？

因为工具调用会把一次回答变成一个循环：

```
messages[] -> model -> tool_use -> execute -> tool_result -> messages[] -> model
```

停止条件不是你写死的。

停止条件是模型不再请求工具。

### 最小骨架

```python
class AgentLoop:
    def __init__(self, model, tools):
        self.model = model
        self.tools = {tool.name: tool for tool in tools}
        self.messages = []

    def run(self, user_input):
        self.messages.append({"role": "user", "content": user_input})

        for _ in range(25):
            response = self.model.chat(self.messages, tools=list(self.tools.values()))
            self.messages.append(response.message)

            if not response.tool_calls:
                return response.text

            for call in response.tool_calls:
                result = self.tools[call.name].execute(call.arguments)
                self.messages.append({
                    "role": "tool",
                    "tool_call_id": call.id,
                    "content": result,
                })

        return "已达到最大轮次，停止执行。"
```

### 仿写练习

在 `AI-Agent架构学习资料/agents/` 下写一个 `h07_agent_loop.py`：

- 支持 `read_file`
- 支持 `list_files`
- 支持 `write_file`
- 最大 20 轮
- 每轮打印当前轮次、工具名、工具耗时

### 面试话术

> 我理解 Agent 的核心不是链式 prompt，而是模型驱动的工具循环。代码层只负责维护 messages、暴露工具、执行工具和追加 tool result。是否继续调用工具应该由模型根据观察结果决定，而不是把所有分支写死在代码里。

---

## 2. 学 Claude Code：权限不是按钮，是 Harness 的信任边界

### 架构问题

为什么工具不能直接执行？

因为 Agent 的能力越强，错误动作的损失越大。

权限系统要解决三个问题：

1. 这个工具能不能用
2. 这次参数是否危险
3. 是否需要用户审批或记录审计

Claude Code 的权限相关代码可以从 `src/utils/permissions/permissions.ts` 和 `src/hooks/toolPermission/` 读起。

### 最小骨架

```python
class PermissionDecision:
    def __init__(self, behavior, reason):
        self.behavior = behavior  # allow | ask | deny
        self.reason = reason


class PermissionPolicy:
    def check(self, tool_name, args):
        if tool_name == "shell" and "rm -rf" in args.get("command", ""):
            return PermissionDecision("deny", "destructive command")

        if tool_name == "write_file":
            return PermissionDecision("ask", "file write needs approval")

        return PermissionDecision("allow", "safe by default")
```

### 仿写练习

给 `h07_agent_loop.py` 加一个 `PermissionPolicy`：

- 读文件默认允许
- 写文件需要确认
- shell 默认拒绝
- 所有拒绝写入 `permission_denials.log`

### 面试话术

> 我会把权限做成工具执行前的横切层，而不是散落在每个工具里。这样新增工具时只需要声明能力和风险，统一由 policy 决定 allow、ask 或 deny，也方便后续做审计和远程审批。

---

## 3. 学 Hermes：工具系统要能自动发现

### 架构问题

为什么工具不应该全部硬编码进主循环？

因为 Agent 产品会越长越大。

文件、浏览器、数据库、消息平台、图像、语音、日历，每个工具都有自己的依赖和配置。硬塞进主循环，会让主循环变成垃圾场。

Hermes 的路径是：

```
tools/registry.py
    ↑
tools/*.py register()
    ↑
model_tools.py discover_builtin_tools()
    ↑
run_agent.py
```

### 最小骨架

```python
TOOL_REGISTRY = {}


def register_tool(tool):
    TOOL_REGISTRY[tool.name] = tool
    return tool


def get_tool_schemas():
    return [tool.schema for tool in TOOL_REGISTRY.values()]


def execute_tool(name, args):
    if name not in TOOL_REGISTRY:
        return f"unknown tool: {name}"
    return TOOL_REGISTRY[name].execute(args)
```

### 仿写练习

把 `h07_agent_loop.py` 拆成：

```
agents/h07_agent_loop.py
agents/h07_tools.py
agents/h07_permissions.py
```

要求：

- 工具通过注册表注册
- 主循环不 import 具体工具实现
- 新增工具只改 `h07_tools.py`

### 面试话术

> 工具系统的关键是注册和发现，而不是把所有工具 if-else 写在主循环里。主循环只依赖统一 schema 和 execute 接口，工具实现可以独立演进，也更容易做 MCP 或插件化。

---

## 4. 学 Hermes：多模型适配器不是简单换 base_url

### 架构问题

为什么多模型适配复杂？

因为每家模型的差异不只在 URL：

- message 格式不同
- tool call 格式不同
- streaming delta 不同
- token 计数不同
- 错误码不同
- reasoning 字段不同
- 上下文窗口不同

Hermes 的 `agent/auxiliary_client.py` 和配置文件体现了这个问题：模型适配是一层翻译器。

### 最小骨架

```python
class ModelClient:
    def chat(self, messages, tools):
        raise NotImplementedError


class OpenAIClient(ModelClient):
    def chat(self, messages, tools):
        return self._normalize(openai_chat(messages, tools))


class AnthropicClient(ModelClient):
    def chat(self, messages, tools):
        return self._normalize(anthropic_messages(messages, tools))
```

### 仿写练习

实现 `h08_model_adapter.py`：

- 定义统一 `ModelResponse`
- 支持 `text`
- 支持 `tool_calls`
- 模拟两个 provider，不需要真实 API
- 给 AgentLoop 注入 `ModelClient`

### 面试话术

> 我不会让业务层直接依赖某一家模型 SDK。实际系统里要抽象出 ModelClient，把 messages、tools、stream、error、usage 都归一化。这样才能做 fallback、灰度、成本路由和模型替换。

---

## 5. 学 Hermes：CLI、Gateway、Cron 只是不同入口

### 架构问题

为什么同一个 Agent 可以从 CLI、Telegram、Discord、API Server、Cron 调用？

因为入口不等于 Agent。

入口只负责：

1. 接收外部消息
2. 解析用户和会话
3. 调用同一个 agent.run
4. 把结果送回原渠道

Hermes 的 `cli.py`、`gateway/run.py`、`cron/scheduler.py` 都在围绕同一个 `run_conversation()` 做不同入口编排。

### 最小骨架

```python
class AgentService:
    def run(self, session_id, text):
        agent = self.session_pool.get_or_create(session_id)
        return agent.run(text)


class CliEntry:
    def handle(self, text):
        return service.run("local-cli", text)


class WebhookEntry:
    def handle(self, user_id, text):
        return service.run(f"webhook:{user_id}", text)
```

### 仿写练习

给你的 Agent 加两个入口：

- `python h09_cli_entry.py`
- `python h09_webhook_entry.py`

两者共用同一个 `AgentService`。

不要复制两份 AgentLoop。

### 面试话术

> 我会把渠道接入和 Agent 主循环分开。CLI、Webhook、消息平台只是入口适配器，核心是会话解析和 AgentService 调用。这样后续接企业微信、飞书或定时任务，不需要重写 Agent 逻辑。

---

## 6. 学 OpenClaw：核心要瘦，能力放到插件

### 架构问题

为什么 OpenClaw 强调 core extension-agnostic？

因为一旦核心知道太多具体插件，系统就会腐烂。

核心应该只定义：

- 插件 manifest
- 生命周期
- runtime API
- 权限边界
- session store
- channel turn kernel

具体能力留给插件：

- memory 插件
- channel 插件
- provider 插件
- skill bundle
- MCP server bundle

### 最小骨架

```python
class Plugin:
    id: str

    def register(self, runtime):
        pass


class Runtime:
    def __init__(self):
        self.tools = {}
        self.hooks = {}

    def register_tool(self, name, fn):
        self.tools[name] = fn


class MemoryPlugin(Plugin):
    id = "memory"

    def register(self, runtime):
        runtime.register_tool("memory_search", self.search)
```

### 仿写练习

实现 `h10_plugin_runtime.py`：

- 插件可以注册工具
- 插件可以注册 hook
- 主循环只依赖 runtime.tools
- 写一个 `MemoryPlugin`
- 写一个 `LoggerPlugin`

### 面试话术

> 我理解插件化不是简单的动态 import，而是要定义稳定 runtime API。核心不应该知道具体插件是谁，只应该提供工具注册、hook、session、权限等通用 seam。这样能力能扩展，核心不会被业务细节污染。

---

## 7. 学 OpenClaw：多通道系统的核心是 Session Key

### 架构问题

同一个用户在 Telegram、Discord、Web、企业微信里发消息，怎么不串会话？

答案不是“存一个 user_id”。

答案是设计可解释的 session key：

```
agent:<agentId>:<channel>:direct:<peerId>
agent:<agentId>:<channel>:group:<roomId>
agent:<agentId>:<channel>:channel:<channelId>
```

OpenClaw 的 `src/channels/turn/kernel.ts` 和各渠道插件都围绕这个问题工作。

### 最小骨架

```python
def build_session_key(agent_id, channel, chat_type, peer_id):
    return f"agent:{agent_id}:{channel}:{chat_type}:{peer_id}"


class SessionStore:
    def __init__(self):
        self.sessions = {}

    def get(self, key):
        self.sessions.setdefault(key, [])
        return self.sessions[key]
```

### 仿写练习

给 `h09_webhook_entry.py` 加 session key：

- `channel=webhook`
- `chat_type=direct`
- `peer_id` 从请求参数来
- 不同 peer 的 messages 不能混在一起

### 面试话术

> 多通道 Agent 的关键是会话作用域。不能只用用户 ID，也不能只用平台 ID，而要把 agent、channel、chat type、peer id 组合成稳定 session key。这样才能同时支持私聊、群聊、频道和子代理线程。

---

## 8. 学 OpenClaw：主动记忆不是把历史全塞进 Prompt

### 架构问题

为什么 memory 要做成插件，而不是主循环的一部分？

因为记忆不是一种固定实现。

它可能是：

- JSONL
- SQLite
- 向量数据库
- LanceDB
- 远程记忆服务
- 子代理检索

OpenClaw 的 `extensions/active-memory/index.ts` 展示了一个关键思路：记忆检索可以作为运行时增强，而不是污染主循环。

### 最小骨架

```python
class MemoryRuntime:
    def recall(self, query, session_key):
        return []


class AgentLoop:
    def run(self, user_input, session_key):
        memories = self.memory.recall(user_input, session_key)
        messages = self.build_messages(user_input, memories)
        return self.loop(messages)
```

### 仿写练习

写 `h11_active_memory.py`：

- 每次最终回答后保存一条摘要
- 下一次用户输入时按关键词召回 3 条
- 把召回结果放进 system 或 developer context
- 打印“召回了哪些记忆”

### 面试话术

> 我不会把全部历史都塞进 prompt。长期记忆应该先检索、再注入，而且要和会话作用域绑定。更进一步，记忆可以做成插件，让不同项目切换 JSON、SQLite、向量库或远程记忆服务。

---

## 9. 最终作业：做一个 Mini OpenClaw

不要做大。

只做一个能讲清楚的版本。

目录建议：

```
mini-agent-harness/
├── agent_loop.py
├── model_client.py
├── tools.py
├── permissions.py
├── plugin_runtime.py
├── session_store.py
├── memory_plugin.py
├── cli_entry.py
└── webhook_entry.py
```

最低功能：

1. 一个 AgentLoop
2. 三个工具：read、write、list
3. 一个权限层：write ask、shell deny
4. 一个模型适配层：Mock + OpenAI/Anthropic 任选一个真实实现
5. 一个 session key
6. 一个 memory plugin
7. 两个入口：CLI + Webhook

验收方式：

```text
输入：帮我读取 README，总结项目结构，再写入 notes.md

系统应该：
1. 调用 list/read 工具
2. 请求 write 权限
3. 写入 notes.md
4. 保存本次摘要到 memory
5. 第二次提问时能召回上一次项目结构摘要
```

---

## 10. 对应简历怎么写

如果你完成最终作业，可以把项目写成：

> 参考 Claude Code、Hermes Agent、OpenClaw 的 Agent Harness 设计，实现一个支持工具循环、权限拦截、多模型适配、插件注册、会话隔离和主动记忆的本地 Agent 原型；将 CLI 与 Webhook 作为不同入口复用同一 AgentService，并通过 session key 隔离多用户上下文。

可拆成三条：

- 设计模型驱动的工具调用循环，维护 messages、tool result、最大轮次和异常停止逻辑，避免把任务流程硬编码为固定 prompt chain。
- 实现工具注册表、权限策略和插件 runtime，支持工具按需注册、写操作审批、拒绝记录审计和 memory 插件扩展。
- 设计多入口会话层，CLI 与 Webhook 复用同一 AgentService，通过 `agent:<agentId>:<channel>:<type>:<peerId>` 隔离不同渠道上下文。

这比“学习过 Claude Code / OpenClaw”有用。

因为它证明你不是看过项目，而是把模式做出来了。

---

## 11. 阅读顺序

推荐顺序：

1. `learn-claude-code` s01、s02、s06、s09
2. 本目录 `docs/zh/h01-query-engine.md`
3. 本目录 `docs/zh/h02-budget-control.md`
4. 本篇教程第 1-3 节
5. Hermes `AGENTS.md`
6. 本篇教程第 4-5 节
7. OpenClaw `VISION.md` 和 `AGENTS.md`
8. 本篇教程第 6-8 节
9. 最终作业 Mini OpenClaw

不要只读。

每读一个机制，就写一个 50-150 行的最小实现。

---

## 12. 最重要的判断

好的 Agent 项目都有一个共同点：

它们不试图把智能写进代码。

它们把代码写成一个清晰、可控、可扩展的世界，让模型在里面行动。

这就是 Harness 工程。

