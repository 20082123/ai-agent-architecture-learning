# h02: Budget Control (预算控制)

`h01 > [ h02 ] h03 > h04 > h05 > h06`

> *"Trust, but verify. With a budget."* -- Agent 越智能，越需要明确的边界。
>
> **Harness 层**: 安全网 -- 在模型失控之前温柔地停下来。

## 问题

你去睡觉，让 Agent "重构整个代码库"。早上起来发现：
-   Agent 陷入了无限循环
-   跑了 500 轮
-   烧掉了 $127
-   还没做完

模型没有成本意识。你有。

## 解决方案

```
+-------------------+
|  BudgetTracker    |
+-------------------+
|  max_turns = 25   |  <-- 防止循环
|  max_cost  = 5.0  |  <-- 保护钱包
|  max_time  = 300  |  <-- 防止卡死
|                   |
|  turns = 0        |
|  cost = 0.0       |
|  start_time = now |
+-------------------+
          |
          v
check() --> 超过任何一项？
          /       \
        yes        no
         |         |
  优雅总结返回   继续执行
```

## 工作原理

1.  四个维度的保护，触发任何一个就停止。

| 维度 | 目的 | 合理默认值 |
|------|------|-----------|
| 轮次 | 防止无限循环 | 25 |
| Token | 防止上下文膨胀 | 200k |
| 费用 | 防止钱包受伤 | $5.00 |
| 时间 | 防止卡住 | 5 分钟 |

2.  在每轮循环开始时检查，而不是结束时。

```python
class BudgetTracker:
    def __init__(self, max_turns=25, max_cost=5.0, max_seconds=300):
        self.max_turns = max_turns
        self.max_cost = max_cost
        self.max_seconds = max_seconds
        self.turns = 0
        self.cost = 0.0
        self.start_time = time.time()

    def check(self) -> dict:
        if self.turns >= self.max_turns:
            return {"ok": False, "reason": "turns"}

        elapsed = time.time() - self.start_time
        if elapsed >= self.max_seconds:
            return {"ok": False, "reason": "time"}

        if self.cost >= self.max_cost:
            return {"ok": False, "reason": "cost"}

        return {"ok": True}
```

3.  超过预算时，让模型优雅总结，而不是直接报错退出。

```python
budget_check = self.budget_tracker.check()
if not budget_check["ok"]:
    # 关键：让模型用已有信息总结，不要浪费已花的钱
    self.messages.append({
        "role": "user",
        "content": (
            f"Budget limit reached: {budget_check['reason']}. "
            "Please SUMMARIZE what you found and give a final answer. "
            "Do NOT ask for more tools or try to continue."
        ),
    })
    response = self.client.messages.create(...)
    return final_text
```

关键洞察：预算耗尽不是错误。是让模型收尾的信号。你已经花了钱，应该得到一个总结。

## 相对 h01 的变更

| 组件           | 之前 (h01)         | 之后 (h02)                     |
|----------------|--------------------|--------------------------------|
| 循环条件       | `while True`       | `while budget.check()["ok"]`   |
| 安全网         | 无                 | 四维预算保护                   |
| 超预算行为     | 卡住/无限循环      | 模型优雅总结                   |
| 统计信息       | 无                 | 每轮记录 Token 和费用          |
| 新增类         | 无                 | BudgetTracker                  |
| Agent loop     | 不变               | 不变                           |

## 试一试

```sh
cd AI-Agent架构学习资料
python agents/h02_budget_control.py
```

测试场景：

1.  设置 `max_turns=2`，让它做一个需要 3 轮以上的任务
2.  观察它如何优雅总结，而不是直接报错
3.  查看最后打印的预算统计

这是所有生产级 Agent 第一个要加的东西。没有这个不要让 Agent 跑超过 10 分钟。
