# h01: Query Engine (查询引擎)

`[ h01 ] h02 > h03 > h04 > h05 > h06`

> *"一个类封装所有状态。实例 = 会话。"* -- 所有后续扩展的基础。
>
> **Harness 层**: 状态封装 -- 让每个会话干净、独立、可测试。

## 问题

s01 的循环是个函数。`messages` 是局部变量。
-   你想中断执行怎么办？
-   你想同时跑两个会话怎么办？
-   你想注入 mock 做单元测试怎么办？

状态散落在全局，很快变成意大利面条。

## 解决方案

```
+------------------------+
|   QueryEngine          |
+------------------------+
|  messages = []         |  <-- 所有状态在这里
|  config = {...}        |
|  aborted = False       |
+------------------------+
|  query(user_input)     |  <-- 唯一入口
|  abort()               |  <-- 生命周期方法
|  get_stats()           |
+------------------------+

  每个 new QueryEngine() = 一个独立的会话
  会话之间完全隔离
```

## 工作原理

1.  所有状态封装在类里。构造函数接收配置。

```python
class QueryEngine:
    def __init__(self, config: dict):
        self.config = config
        self.messages = []
        self.aborted = False
        self.client = Anthropic(api_key=config["api_key"])
```

2.  循环变成实例方法。访问所有内部状态。

```python
def query(self, user_input: str) -> str:
    self.messages.append({"role": "user", "content": user_input})

    while not self.aborted:
        response = self.client.messages.create(
            model=self.config["model"],
            system=self.config["system_prompt"],
            messages=self.messages,
            tools=TOOLS,
            max_tokens=8000,
        )
        self.messages.append({"role": "assistant", "content": response.content})

        if response.stop_reason != "tool_use":
            break

        self._execute_tools(response)

    return self._get_final_text(response)
```

3.  生命周期方法自然存在。

```python
def abort(self):
    self.aborted = True

def get_stats(self) -> dict:
    return {
        "message_count": len(self.messages),
        "aborted": self.aborted,
    }
```

s01 的 30 行函数很好用。但超过 500 行的 Agent，你会自己重新发明这个模式。

## 相对 s01 的变更

| 组件          | 之前 (s01 函数)       | 之后 (h01 QueryEngine)        |
|---------------|-----------------------|--------------------------------|
| 状态位置      | 函数局部变量          | 类私有属性                     |
| 生命周期      | 单次调用              | 实例可复用，多轮对话           |
| 控制方法      | 无                    | `abort()`, `get_stats()`       |
| 可测试性      | 低                    | 高 (依赖注入友好)              |
| 代码行数      | ~30 行                | ~100 行                        |
| Agent loop    | 不变                  | 不变                           |

## 试一试

```sh
cd AI-Agent架构学习资料
python agents/h01_query_engine.py
```

试试这些 prompt:

1.  `Read the file README.md in learn-claude-code`
2.  `Count how many Python files are in the agents folder`
3.  按 Ctrl+C 测试 abort 功能

这个模式是 Claude Code 整个架构的基石。后面 5 节都是在这个类上加方法。
