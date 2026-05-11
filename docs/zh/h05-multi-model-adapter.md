# h05: Multi-Model Adapter (多模型适配器)

`h01 > h02 > h03 > h04 > [ h05 ] h06`

> *"所有抽象都是泄漏的。但好的抽象漏得慢。"* -- 统一的 LLM 接口，屏蔽底层差异。
>
> **Harness 层**: 可移植性 -- 换模型不用改业务代码。

## 问题

你写了 5000 行 Agent 代码，全部调用 Anthropic SDK。

然后有一天：
-   Anthropic 宕机了，你想切到 OpenAI 做降级
-   某个客户要求用 Gemini
-   你想试试新出的开源模型

发现每个模型的 API 都不一样。全量重写要花几周。

## 解决方案

```
你的代码 --> ModelClient 接口
                 |
        +--------+--------+------- ...
        |        |        |
    Anthropic  OpenAI   Gemini
    Adapter   Adapter   Adapter
        |        |        |
        v        v        v
    真实 SDK  真实 SDK  真实 SDK
```

所有模型适配器实现同一个接口。你的代码只调用这个接口。换模型 = 换适配器。不用改业务逻辑。

## 工作原理

1.  先定义一个干净的、不绑定任何厂商的接口。

```python
from dataclasses import dataclass
from typing import AsyncGenerator

@dataclass
class TextChunk:
    type = "text"
    text: str

@dataclass
class ToolCall:
    type = "tool_call"
    id: str
    name: str
    input: dict

@dataclass
class StopEvent:
    type = "stop"
    input_tokens: int
    output_tokens: int
    stop_reason: str

class ModelClient:
    async def stream(
        self,
        messages: List[dict],
        tools: List[dict],
        system_prompt: str,
    ) -> AsyncGenerator[TextChunk | ToolCall | StopEvent, None]:
        """流式调用模型。统一的输出格式。"""
        raise NotImplementedError

    def count_tokens(self, text: str) -> int:
        """统计 Token 数量。"""
        raise NotImplementedError

    def estimate_cost(self, input_tokens: int, output_tokens: int) -> float:
        """估算费用（美元）。"""
        raise NotImplementedError
```

2.  为每个模型实现适配器。以 Anthropic 为例：

```python
class AnthropicClient(ModelClient):
    def __init__(self, api_key: str, model: str):
        # 懒加载，只有真正实例化的时候才导入
        from anthropic import AsyncAnthropic
        self.client = AsyncAnthropic(api_key=api_key)
        self.model = model

    async def stream(self, messages, tools, system_prompt):
        stream = await self.client.messages.create(
            model=self.model,
            system=system_prompt,
            messages=messages,
            tools=tools,
            max_tokens=8192,
            stream=True,
        )

        # 把 Anthropic 的流式格式转成统一格式
        async for event in stream:
            if event.type == "content_block_delta":
                if event.delta.type == "text_delta":
                    yield TextChunk(text=event.delta.text)

            elif event.type == "message_delta":
                yield StopEvent(
                    input_tokens=event.usage.input_tokens,
                    output_tokens=event.usage.output_tokens,
                    stop_reason=event.delta.stop_reason,
                )
```

3.  QueryEngine 只依赖接口，不依赖具体实现。

```python
class QueryEngine:
    def __init__(self, model_client: ModelClient, ...):
        # 注入依赖，不关心具体是哪个模型
        self.model = model_client
```

4.  启动时根据配置选择具体适配器。

```python
def make_model_client(config: dict) -> ModelClient:
    if config["provider"] == "anthropic":
        return AnthropicClient(config["api_key"], config["model"])
    elif config["provider"] == "openai":
        return OpenAIClient(config["api_key"], config["model"])
    elif config["provider"] == "gemini":
        return GeminiClient(config["api_key"], config["model"])
    else:
        raise ValueError(f"Unknown provider: {config['provider']}")
```

关键洞察：适配器层也是放重试和降级逻辑的好地方。一个模型挂了，静默切到备用模型。

## 相对 h04 的变更

| 组件           | 之前 (h04)         | 之后 (h05)                     |
|----------------|--------------------|--------------------------------|
| 模型调用       | 直接调用 Anthropic | 通过统一接口                   |
| 可移植性       | 绑定一个厂商       | 任意模型，一行配置切换         |
| 重试逻辑       | 无                 | 适配器层统一处理               |
| 新增类         | 0                  | ModelClient 抽象 + N 个实现    |
| 新增代码       | 0                  | 每个适配器 ~100 行             |
| Agent loop     | 不变               | 不变                           |

## 试一试

```sh
cd AI-Agent架构学习资料
python agents/h05_multi_model_adapter.py
```

测试：

1.  设置 `MODEL_PROVIDER=anthropic`，运行
2.  设置 `MODEL_PROVIDER=openai`，同样运行
3.  同样的 Agent 代码，换模型，不用改一行
4.  观察两个模型的输出格式差异被适配器抹平

这就是抽象的力量。你的 Agent 逻辑应该关心思考，不应该关心厂商 API 的细节。
