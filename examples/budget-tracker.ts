/**
 * 预算追踪器 - 独立可复用模块
 *
 * 防止 Agent 陷入无限循环的核心保护机制
 * 从 Hermes Agent 和 Claude Code 中提取的设计模式
 */

/**
 * 执行统计信息
 */
export interface ExecutionStats {
  turns: number;
  inputTokens: number;
  outputTokens: number;
  totalCostUSD: number;
  durationMs: number;
}

/**
 * 预算配置
 */
export interface BudgetConfig {
  /** 最大对话轮次 */
  maxTurns?: number;
  /** 最大 Token 数 */
  maxTokens?: number;
  /** 最大费用（美元） */
  maxCostUSD?: number;
  /** 最大执行时间（毫秒） */
  maxDurationMs?: number;
}

/**
 * 预算限制原因
 */
export type BudgetLimitReason = 'turns' | 'tokens' | 'cost' | 'timeout';

/**
 * 预算检查结果
 */
export type BudgetCheckResult =
  | { ok: true }
  | { ok: false; reason: BudgetLimitReason; limit: number; current: number };

/**
 * 预算追踪器
 *
 * 设计要点：
 * 1. 多维度保护：轮次、Token、费用、时间
 * 2. 实时统计，可观测
 * 3. 优雅降级，预算耗尽时给模型总结机会
 * 4. 零依赖，可单独使用
 */
export class BudgetTracker {
  private config: Required<BudgetConfig>;
  private stats: ExecutionStats;
  private readonly startTime: number;

  constructor(config: BudgetConfig = {}) {
    // 合理的默认值
    this.config = {
      maxTurns: config.maxTurns ?? 25,
      maxTokens: config.maxTokens ?? 200_000,
      maxCostUSD: config.maxCostUSD ?? 5.0,
      maxDurationMs: config.maxDurationMs ?? 5 * 60 * 1000, // 5 分钟
    };

    this.startTime = Date.now();
    this.stats = {
      turns: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalCostUSD: 0,
      durationMs: 0,
    };
  }

  /**
   * 检查是否可以继续执行
   * 返回第一个触发的限制原因
   */
  check(): BudgetCheckResult {
    // 检查轮次
    if (this.stats.turns >= this.config.maxTurns) {
      return {
        ok: false,
        reason: 'turns',
        limit: this.config.maxTurns,
        current: this.stats.turns,
      };
    }

    // 检查 Token
    const totalTokens = this.stats.inputTokens + this.stats.outputTokens;
    if (totalTokens >= this.config.maxTokens) {
      return {
        ok: false,
        reason: 'tokens',
        limit: this.config.maxTokens,
        current: totalTokens,
      };
    }

    // 检查费用
    if (this.stats.totalCostUSD >= this.config.maxCostUSD) {
      return {
        ok: false,
        reason: 'cost',
        limit: this.config.maxCostUSD,
        current: this.stats.totalCostUSD,
      };
    }

    // 检查时间
    const elapsed = Date.now() - this.startTime;
    if (elapsed >= this.config.maxDurationMs) {
      return {
        ok: false,
        reason: 'timeout',
        limit: this.config.maxDurationMs,
        current: elapsed,
      };
    }

    return { ok: true };
  }

  /**
   * 记录一轮执行的 Token 消耗
   */
  recordTokenUsage(inputTokens: number, outputTokens: number, costUSD: number): void {
    this.stats.turns++;
    this.stats.inputTokens += inputTokens;
    this.stats.outputTokens += outputTokens;
    this.stats.totalCostUSD += costUSD;
    this.stats.durationMs = Date.now() - this.startTime;
  }

  /**
   * 获取当前统计信息
   */
  getStats(): ExecutionStats {
    return {
      ...this.stats,
      durationMs: Date.now() - this.startTime,
    };
  }

  /**
   * 获取剩余预算的百分比
   */
  getRemainingPercent(): {
    turns: number;
    tokens: number;
    cost: number;
    time: number;
  } {
    const totalTokens = this.stats.inputTokens + this.stats.outputTokens;
    const elapsed = Date.now() - this.startTime;

    return {
      turns: 100 - (this.stats.turns / this.config.maxTurns) * 100,
      tokens: 100 - (totalTokens / this.config.maxTokens) * 100,
      cost: 100 - (this.stats.totalCostUSD / this.config.maxCostUSD) * 100,
      time: 100 - (elapsed / this.config.maxDurationMs) * 100,
    };
  }

  /**
   * 获取友好的预算状态文本
   */
  getStatusText(): string {
    const stats = this.getStats();
    const totalTokens = stats.inputTokens + stats.outputTokens;
    const elapsed = Math.floor(stats.durationMs / 1000);
    const maxSeconds = Math.floor(this.config.maxDurationMs / 1000);

    const parts = [
      `轮次: ${this.stats.turns}/${this.config.maxTurns}`,
      `Token: ${totalTokens}/${this.config.maxTokens}`,
      `费用: $${stats.totalCostUSD.toFixed(4)}/$${this.config.maxCostUSD}`,
      `时间: ${elapsed}s/${maxSeconds}s`,
    ];

    return parts.join(' | ');
  }

  /**
   * 生成预算耗尽时给模型的系统提示
   * 让模型优雅总结，而不是直接崩溃
   */
  getBudgetExhaustedPrompt(reason: BudgetLimitReason): string {
    const reasonText: Record<BudgetLimitReason, string> = {
      turns: '达到最大对话轮次',
      tokens: 'Token 消耗超过限制',
      cost: '预算已用尽',
      timeout: '执行时间超过限制',
    };

    return `
[系统提示] ${reasonText[reason]}，对话即将终止。

请基于已有信息，给用户一个清晰、完整的总结回答。
不要提及预算或限制的技术细节，只需要自然地总结你的发现。

当前执行统计：
${this.getStatusText()}
`.trim();
  }

  /**
   * 获取告警阈值的系统提示
   * 在预算即将耗尽时，提醒模型加快进度
   */
  getWarningPrompt(thresholdPercent: number = 20): string | null {
    const remaining = this.getRemainingPercent();
    const minRemaining = Math.min(remaining.turns, remaining.tokens, remaining.cost, remaining.time);

    if (minRemaining < thresholdPercent) {
      return `
[系统提示] 注意：预算剩余约 ${Math.round(minRemaining)}%，请尽快推进任务。
如果不需要更多工具调用，请直接给出最终回答。
`.trim();
    }

    return null;
  }
}

// ===== 使用示例 =====

async function exampleUsage() {
  // 创建预算追踪器
  const budget = new BudgetTracker({
    maxTurns: 10,
    maxCostUSD: 0.5,
    maxDurationMs: 2 * 60 * 1000, // 2 分钟
  });

  // 模拟执行循环
  while (true) {
    const check = budget.check();
    if (!check.ok) {
      console.log('预算耗尽:', check.reason);
      console.log('给模型的提示:', budget.getBudgetExhaustedPrompt(check.reason));
      break;
    }

    // 显示告警（如果需要）
    const warning = budget.getWarningPrompt(30);
    if (warning) {
      console.log('⚠️  警告:', warning);
    }

    // 模拟调用模型（这里用随机数模拟）
    const inputTokens = Math.floor(Math.random() * 5000);
    const outputTokens = Math.floor(Math.random() * 2000);
    const cost = (inputTokens * 3 + outputTokens * 15) / 1e6;

    budget.recordTokenUsage(inputTokens, outputTokens, cost);

    console.log(`第 ${budget.getStats().turns} 轮:`, budget.getStatusText());

    // 模拟延迟
    await new Promise(r => setTimeout(r, 100));
  }

  console.log('\n最终统计:', budget.getStats());
}

// 运行示例
if (require.main === module) {
  exampleUsage().catch(console.error);
}
