# h06: Context Compactor (上下文压缩器)

`h01 > h02 > h03 > h04 > h05 > [ h06 ]`

> *"历史很重要，但不是所有历史都同样重要。"* -- 智能压缩，保留关键信息，丢掉噪音。
>
> **Harness 层**: 记忆管理 -- 让 Agent 记住重要的，忘记不重要的。

## 问题

Agent 工作了 50 轮。读了 20 个文件。跑了 10 个命令。

`messages` 数组有 120 个元素，800,000 Token。

下一轮调用模型：
-   花了 30 秒才返回
-   花了 $0.24
-   模型注意力被稀释，忘了之前的关键发现
-   最后说 "我没找到足够的信息"

所有信息都在上下文里，但太多了，模型没法有效利用。

## 解决方案

```
messages[] (800k tokens)
    |
    v
Context Compactor
    |
    +---- 早期回合合并摘要
    |
    +---- 工具输出截断（只保留开头+结尾）
    |
    +---- 基于关键词打分，优先保留相关内容
    |
    v
messages[] (80k tokens)  -- 10x 压缩，信息损失 <10%
```

不是简单截断。智能压缩。

## 工作原理

压缩是分层的，一层层应用策略，直到 Token 数降到目标以下。

**策略 1：工具输出截断（最简单，最高收益）**

工具输出通常很长，但大部分是噪音。比如 `ls -la` 的完整输出，或者 `npm install` 的日志。

```python
def truncate_tool_output(content: str, max_len: int = 2000) -> str:
    if len(content) <= max_len:
        return content

    head = content[:max_len//2]
    tail = content[-max_len//2:]

    return (
        f"{head}\n\n"
        f"... [truncated, original length: {len(content)} chars] ...\n\n"
        f"{tail}"
    )
```

这一个策略通常就能减少 50% 的 Token。

---

**策略 2：早期回合合并摘要**

越新的消息越重要。越老的消息越不重要。

```python
def compact_early_turns(
    messages: List[dict],
    keep_last_n: int = 10,
    priority_keywords: List[str] = None,
) -> List[dict]:
    """合并早期回合，只保留最近 N 轮的完整内容"""

    if len(messages) <= keep_last_n:
        return messages

    # 分离早期回合和近期回合
    early = messages[:-keep_last_n]
    recent = messages[-keep_last_n:]

    # 早期回合中包含关键词的保留
    important = [
        m for m in early
        if priority_keywords and any(
            kw in str(m.get("content", ""))
            for kw in priority_keywords
        )
    ]

    # 剩下的生成摘要（调用模型自己总结）
    to_summarize = [m for m in early if m not in important]

    if to_summarize:
        summary = summarize_with_llm(to_summarize)
        return [
            {"role": "system", "content": f"[Earlier conversation summary]\n{summary}"},
            *important,
            *recent,
        ]

    return [*important, *recent]
```

老的对话不是丢掉，而是压缩成摘要。10 轮对话可以压缩成 100 个 Token。

---

**策略 3：评分 + 保留 Top N**

给每条消息打分，只保留分数最高的。

```python
def score_message(msg: dict, current_task: str) -> float:
    score = 0.0

    # 越新分数越高
    score += msg.get("turn", 0) * 0.1

    # 包含当前任务关键词分数高
    content = str(msg.get("content", ""))
    for word in current_task.split():
        if word in content:
            score += 1.0

    # 工具结果包含 error / failed / success 等关键词分数高
    keywords = ["error", "fail", "success", "found", "not found"]
    for kw in keywords:
        if kw in content.lower():
            score += 0.5

    return score


def compact_by_score(
    messages: List[dict],
    current_task: str,
    keep_top_n: int = 30,
) -> List[dict]:
    scored = [(score_message(m, current_task), m) for m in messages]
    scored.sort(reverse=True, key=lambda x: x[0])

    kept = [m for _, m in scored[:keep_top_n]]
    kept.sort(key=lambda m: m.get("turn", 0))  # 恢复时间顺序

    return kept
```

---

**集成到 QueryEngine**

在每轮循环开始时自动压缩：

```python
def query(self, user_input: str):
    self.messages.append({"role": "user", "content": user_input})

    while True:
        # 每轮开始前检查 Token 数量
        token_count = self.model.count_tokens(str(self.messages))

        if token_count > self.config["compact_threshold"]:
            self.messages = self.compactor.compact(
                self.messages,
                current_task=user_input,
            )
            logger.info(f"Context compacted to {len(self.messages)} messages")

        # 继续正常执行...
```

关键洞察：宁可少压缩，不要过度压缩。压缩太狠，关键信息丢了，还不如不压缩。

## 压缩效果对比

| 方法 | 压缩率 | 信息损失 | 适用场景 |
|------|--------|---------|---------|
| 简单截断 | 90% | 90% | 垃圾 |
| 工具输出截断 | 50% | <5% | 所有场景 |
| 早期回合摘要 | 80% | ~10% | 长对话 |
| 评分 + Top N | 70% | ~15% | 超长对话 |
| 组合策略 | 90% | <15% | 生产环境 |

## 相对 h05 的变更

| 组件           | 之前 (h05)         | 之后 (h06)                     |
|----------------|--------------------|--------------------------------|
| 上下文处理     | 永远增长           | 超过阈值自动压缩               |
| 最大对话轮次   | ~50 轮             | 理论无限                       |
| 每轮成本       | 线性增长           | 增长到阈值后平缓               |
| 新增类         | 无                 | ContextCompactor               |
| 新增策略       | 0                  | 3 层压缩策略                   |
| Agent loop     | 不变               | 不变                           |

## 试一试

```sh
cd AI-Agent架构学习资料
python agents/h06_context_compactor.py
```

测试场景：

1.  让 Agent 做一个需要很多轮的任务（比如 "explore this codebase and tell me how it works"）
2.  观察 Token 计数增长
3.  超过阈值时观察压缩日志
4.  压缩后 Agent 应该还能记得关键发现

Context Compactor 是长对话 Agent 的秘密武器。没有它，你的 Agent 工作一小时就失忆了。有了它，它能工作一整天。

---

## 总结

h01-h06，你已经掌握了生产级 Agent Harness 的 6 个核心模式：

1.  **QueryEngine** -- 状态封装，所有扩展的基础
2.  **Budget Control** -- 四维安全网，防止失控
3.  **Permission Hooks** -- 信任边界，拦截检查
4.  **Lazy Proxy** -- 性能优化，20x 冷启动加速
5.  **Multi-Model Adapter** -- 可移植性，换模型不用改代码
6.  **Context Compactor** -- 智能记忆，长对话不丢失重点

这 6 个模式，加上 learn-claude-code s01-s12，就是 Claude Code 架构的全部秘密。

现在你可以去写真正的生产级 Agent 了。

**Go build something awesome. And don't forget the harness.**
