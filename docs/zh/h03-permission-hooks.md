# h03: Permission Hooks (权限钩子)

`h01 > h02 > [ h03 ] h04 > h05 > h06`

> *"Agent 会做你让它做的，不一定是你想让它做的。"* -- 权限是你和 Agent 之间的信任边界。
>
> **Harness 层**: 横切关注点 -- 在工具执行之前拦截检查。

## 问题

模型决定执行 `rm -rf /`。你的 harness 直接执行。

然后你丢了所有文件。

这不是模型的错。模型是按照你的指令去做的。这是你的 harness 的错。你没有刹车。

## 解决方案

```
  模型决定调用工具
        |
        v
+-------------------+
|  Permission Hook  |  <-- 这里介入检查
+-------------------+
        |
   +----+----+
   |         |
 allow      deny ----> 向模型解释为什么被拒绝
   |
   v
执行工具
```

每个工具调用在执行之前，先过一遍你定义的钩子函数。你可以允许、拒绝、或者要求用户确认。

## 工作原理

1.  三种结果，没有其他可能。

```python
PermissionResult = Union[
    {"behavior": "allow"},
    {"behavior": "deny", "reason": str},
    {"behavior": "ask", "prompt": str},
]
```

2.  钩子签名简单、统一。

```python
CanUseToolFn = Callable[
    [str, dict, dict],  # tool_name, tool_input, context
    PermissionResult,
]
```

3.  在执行工具之前调用。集成到 QueryEngine。

```python
def _execute_tool(self, tool_name: str, tool_input: dict) -> str:
    # 先过权限钩子
    permission = self.config["can_use_tool"](
        tool_name,
        tool_input,
        {"session_id": self.session_id},
    )

    if permission["behavior"] == "deny":
        return f"[Permission denied: {permission['reason']}]"

    if permission["behavior"] == "ask":
        # 在 CLI 环境下可以询问用户
        # 在 UI 环境下会弹出对话框
        user_confirm = input(f"{permission['prompt']} (Y/n) ")
        if user_confirm.strip().lower() not in ("y", ""):
            return "[User denied permission]"

    # 权限通过，真正执行
    return self._tool_handlers[tool_name](**tool_input)
```

4.  钩子可以组合。写多个小钩子，串起来用。

```python
def dangerous_command_hook(tool_name, tool_input, context):
    if tool_name != "bash":
        return {"behavior": "allow"}

    dangerous = ["rm -rf", "sudo", "shutdown"]
    if any(d in tool_input["command"] for d in dangerous):
        return {
            "behavior": "ask",
            "prompt": f"Are you sure you want to run: {tool_input['command']}?",
        }

    return {"behavior": "allow"}


def rate_limit_hook(tool_name, tool_input, context):
    history = get_recent_calls(context["session_id"], tool_name)
    if len(history) > 10:  # 10 次/分钟
        return {"behavior": "deny", "reason": "Rate limited"}

    return {"behavior": "allow"}
```

关键洞察：钩子是纯函数。只做决定，不执行动作。容易测试，容易组合。

## 相对 h02 的变更

| 组件           | 之前 (h02)         | 之后 (h03)                     |
|----------------|--------------------|--------------------------------|
| 工具执行       | 直接调用           | 先过权限钩子                   |
| 安全模型       | 几乎没有           | allow/deny/ask 三态            |
| 可组合性       | 无                 | 钩子可组合                     |
| 拦截点         | 无                 | 工具执行之前                   |
| 新增代码       | 0                  | ~50 行钩子框架                 |
| Agent loop     | 不变               | 不变                           |

## 试一试

```sh
cd AI-Agent架构学习资料
python agents/h03_permission_hooks.py
```

测试场景：

1.  `Try to run 'rm -rf /tmp/test'` -- 会触发 ask
2.  `Try to run 'sudo apt update'` -- 会触发 deny
3.  `Run 'ls -la'` -- 直接 allow
4.  观察模型被拒绝后如何反应 -- 它通常会解释，然后提出替代方案

权限钩子是你和 Agent 之间最重要的接口。花时间把它做好。
