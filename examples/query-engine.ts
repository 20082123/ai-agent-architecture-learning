/**
 * QueryEngine - 简化版完整实现
 *
 * 这是从 Claude Code 架构中提取的核心模式的完整可运行实现
 * 包含: 状态封装、预算控制、工具调用、流式输出
 */

import Anthropic from '@anthropic-ai/sdk';

// ===== 类型定义 =====

type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

interface Message {
  role: MessageRole;
  content: string;
}

interface Tool {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties?: Record<string, unknown>;
    required?: string[];
    [key: string]: unknown;
  };
  execute: (input: Record<string, any>) => Promise<string>;
}

type PermissionResult =
  | { behavior: 'allow' }
  | { behavior: 'deny'; reason: string };

interface QueryEngineConfig {
  model: string;
  apiKey: string;
  tools: Tool[];
  canUseTool: (tool: Tool, input: any) => Promise<PermissionResult>;
  maxTurns?: number;
  maxCostUSD?: number;
  systemPrompt?: string;
}

// ===== 预算追踪器 =====

class BudgetTracker {
  private turns = 0;
  private cost = 0;
  private readonly startTime = Date.now();

  constructor(
    private readonly maxTurns: number = 25,
    private readonly maxCostUSD: number = 5.0,
    private readonly maxDurationMs: number = 300_000,
  ) {}

  check(): { ok: true } | { ok: false; reason: string } {
    if (this.turns >= this.maxTurns) {
      return { ok: false, reason: `达到最大轮次: ${this.maxTurns}` };
    }
    if (this.cost >= this.maxCostUSD) {
      return { ok: false, reason: `达到预算上限: $${this.maxCostUSD}` };
    }
    if (Date.now() - this.startTime >= this.maxDurationMs) {
      return { ok: false, reason: `执行超时` };
    }
    return { ok: true };
  }

  recordTurn(costUSD: number) {
    this.turns++;
    this.cost += costUSD;
  }

  getStats() {
    return {
      turns: this.turns,
      costUSD: this.cost,
      durationMs: Date.now() - this.startTime,
    };
  }
}

// ===== 模型客户端 =====

class ModelClient {
  private client: Anthropic;
  private readonly pricing = {
    input: 3.0 / 1e6,
    output: 15.0 / 1e6,
  };

  constructor(apiKey: string, private readonly model: string) {
    this.client = new Anthropic({ apiKey });
  }

  async *stream(messages: Message[], tools: Tool[], system: string) {
    const stream = await this.client.messages.create({
      model: this.model,
      max_tokens: 4096,
      system,
      messages: messages as any,
      tools: tools.map(t => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema,
      })),
      stream: true,
    });

    let textContent = '';
    let toolName = '';
    let toolInput = '';
    let inputTokens = 0;
    let outputTokens = 0;

    for await (const event of stream) {
      switch (event.type) {
        case 'message_start':
          inputTokens = event.message.usage.input_tokens;
          break;
        case 'content_block_start':
          if (event.content_block.type === 'tool_use') {
            toolName = event.content_block.name;
            toolInput = '';
          }
          break;
        case 'content_block_delta':
          if (event.delta.type === 'text_delta') {
            const text = event.delta.text;
            textContent += text;
            yield { type: 'text' as const, text };
          } else if (event.delta.type === 'input_json_delta') {
            toolInput += event.delta.partial_json;
          }
          break;
        case 'message_delta':
          outputTokens = event.usage.output_tokens;
          break;
        case 'message_stop':
          yield {
            type: 'stop' as const,
            textContent,
            toolCalls: toolName ? [{ name: toolName, input: toolInput }] : [],
            usage: { inputTokens, outputTokens },
          };
          break;
      }
    }
  }

  calculateCost(input: number, output: number): number {
    return input * this.pricing.input + output * this.pricing.output;
  }
}

// ===== 核心 QueryEngine =====

export class QueryEngine {
  private messages: Message[] = [];
  private budget: BudgetTracker;
  private modelClient: ModelClient;
  private toolsByName: Map<string, Tool>;

  constructor(private config: QueryEngineConfig) {
    this.budget = new BudgetTracker(config.maxTurns, config.maxCostUSD);
    this.modelClient = new ModelClient(config.apiKey, config.model);
    this.toolsByName = new Map(config.tools.map(t => [t.name, t]));
  }

  async *query(userInput: string) {
    this.messages.push({ role: 'user', content: userInput });

    while (true) {
      const budgetCheck = this.budget.check();
      if (!budgetCheck.ok) {
        yield { type: 'error' as const, message: budgetCheck.reason };
        return;
      }

      const systemPrompt = this.config.systemPrompt ?? '你是一个有用的助手';

      let finalText = '';
      let toolCalls: Array<{ name: string; input: string }> = [];

      const stream = this.modelClient.stream(this.messages, this.config.tools, systemPrompt);
      for await (const event of stream) {
        if (event.type === 'text') {
          finalText += event.text;
          yield { type: 'text' as const, text: event.text };
        } else if (event.type === 'stop') {
          toolCalls = event.toolCalls;
          const cost = this.modelClient.calculateCost(
            event.usage.inputTokens,
            event.usage.outputTokens,
          );
          this.budget.recordTurn(cost);
        }
      }

      this.messages.push({ role: 'assistant', content: finalText });

      if (toolCalls.length === 0) {
        yield {
          type: 'complete' as const,
          stats: this.budget.getStats(),
        };
        return;
      }

      for (const toolCall of toolCalls) {
        const tool = this.toolsByName.get(toolCall.name);
        if (!tool) {
          const error = `未知工具: ${toolCall.name}`;
          this.messages.push({ role: 'tool', content: error });
          continue;
        }

        let input;
        try {
          input = JSON.parse(toolCall.input);
        } catch {
          input = {};
        }

        const permission = await this.config.canUseTool(tool, input);
        if (permission.behavior === 'deny') {
          this.messages.push({ role: 'tool', content: `拒绝: ${permission.reason}` });
          continue;
        }

        yield { type: 'tool_call' as const, name: toolCall.name, input };

        const result = await tool.execute(input);
        this.messages.push({ role: 'tool', content: result });

        yield { type: 'tool_result' as const, name: toolCall.name, result };
      }
    }
  }

  getHistory() {
    return [...this.messages];
  }
}

// ===== 示例工具 =====

const ReadFileTool: Tool = {
  name: 'read_file',
  description: '读取文件内容',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '文件路径' },
    },
    required: ['path'],
  },
  execute: async (input) => {
    const fs = await import('fs/promises');
    try {
      return await fs.readFile(input.path as string, 'utf-8');
    } catch (e) {
      return `读取失败: ${(e as Error).message}`;
    }
  },
};

// ===== 使用示例 =====

async function example() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error('请设置 ANTHROPIC_API_KEY 环境变量');
    return;
  }

  const engine = new QueryEngine({
    model: 'claude-3-5-haiku-20241022',
    apiKey,
    tools: [ReadFileTool],
    canUseTool: async (tool) => {
      console.log(`[允许工具调用: ${tool.name}]`);
      return { behavior: 'allow' };
    },
    maxTurns: 5,
    maxCostUSD: 0.1,
  });

  console.log('🤖 开始查询...\n');

  const result = engine.query('读取 package.json 并告诉我这个项目是做什么的');

  for await (const event of result) {
    switch (event.type) {
      case 'text':
        process.stdout.write(event.text);
        break;
      case 'tool_call':
        console.log(`\n\n🔧 调用工具: ${event.name}`);
        console.log('   参数:', JSON.stringify(event.input));
        break;
      case 'tool_result':
        console.log(`   结果: ${event.result.substring(0, 100)}...\n`);
        break;
      case 'complete':
        console.log('\n\n✅ 完成!');
        console.log('统计:', event.stats);
        break;
      case 'error':
        console.log('\n\n❌ 错误:', event.message);
        break;
    }
  }
}

if (require.main === module) {
  example().catch(console.error);
}
