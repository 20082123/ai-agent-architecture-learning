# 从零实现 QueryEngine 教程

> 跟着 Claude Code 的设计思想，手写一个完整的 Agent 核心引擎

---

## 前置准备

### 环境要求
- Node.js 18+
- TypeScript 5+
- Anthropic API Key（或 OpenAI API Key）

### 初始化项目

```bash
mkdir my-query-engine
cd my-query-engine
npm init -y
npm install typescript @types/node @anthropic-ai/sdk
npx tsc --init
```

配置 `tsconfig.json`：
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "outDir": "./dist"
  }
}
```

---

## 第一步：定义核心类型

创建 `src/types.ts`：

```typescript
/**
 * 消息角色类型
 */
export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

/**
 * 消息内容块 - 支持多模态
 */
export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, any> }
  | { type: 'tool_result'; tool_use_id: string; content: string };

/**
 * 消息对象
 */
export interface Message {
  role: MessageRole;
  content: string | ContentBlock[];
  timestamp?: number;
}

/**
 * 工具定义
 */
export interface Tool {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
  };
  execute: (input: Record<string, any>) => Promise<string>;
}

/**
 * 权限检查结果
 */
export type PermissionResult =
  | { behavior: 'allow' }
  | { behavior: 'deny'; reason: string }
  | { behavior: 'ask'; prompt: string };

/**
 * 权限钩子
 */
export type CanUseToolFn = (
  tool: Tool,
  input: Record<string, any>,
  context: { sessionId: string },
) => Promise<PermissionResult>;

/**
 * QueryEngine 配置
 */
export interface QueryEngineConfig {
  // 模型配置
  model: string;
  apiKey: string;
  baseURL?: string;

  // 工具配置
  tools: Tool[];
  canUseTool: CanUseToolFn;

  // 预算配置
  maxTurns?: number;
  maxTokens?: number;
  maxCostUSD?: number;

  // 系统提示
  systemPrompt?: string;

  // 初始消息
  initialMessages?: Message[];
}

/**
 * 执行统计
 */
export interface ExecutionStats {
  turns: number;
  inputTokens: number;
  outputTokens: number;
  totalCostUSD: number;
  durationMs: number;
}
```

---

## 第二步：实现预算追踪器

创建 `src/BudgetTracker.ts`：

```typescript
import { ExecutionStats } from './types';

/**
 * 预算追踪器 - 防止无限循环和成本爆炸
 *
 * 设计要点：
 * 1. 多维度保护：轮次、Token、费用、时间
 * 2. 实时统计
 * 3. 优雅降级
 */
export class BudgetTracker {
  private readonly config: {
    maxTurns: number;
    maxTokens: number;
    maxCostUSD: number;
    maxDurationMs: number;
  };

  private stats: ExecutionStats;
  private readonly startTime: number;

  constructor(config: {
    maxTurns?: number;
    maxTokens?: number;
    maxCostUSD?: number;
    maxDurationMs?: number;
  }) {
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
  check():
    | { ok: true }
    | { ok: false; reason: 'turns' | 'tokens' | 'cost' | 'timeout'; limit: number } {

    // 检查轮次
    if (this.stats.turns >= this.config.maxTurns) {
      return { ok: false, reason: 'turns', limit: this.config.maxTurns };
    }

    // 检查 Token
    const totalTokens = this.stats.inputTokens + this.stats.outputTokens;
    if (totalTokens >= this.config.maxTokens) {
      return { ok: false, reason: 'tokens', limit: this.config.maxTokens };
    }

    // 检查费用
    if (this.stats.totalCostUSD >= this.config.maxCostUSD) {
      return { ok: false, reason: 'cost', limit: this.config.maxCostUSD };
    }

    // 检查时间
    const elapsed = Date.now() - this.startTime;
    if (elapsed >= this.config.maxDurationMs) {
      return { ok: false, reason: 'timeout', limit: this.config.maxDurationMs };
    }

    return { ok: true };
  }

  /**
   * 记录一轮执行
   */
  recordTurn(usage: { inputTokens: number; outputTokens: number; costUSD: number }) {
    this.stats.turns++;
    this.stats.inputTokens += usage.inputTokens;
    this.stats.outputTokens += usage.outputTokens;
    this.stats.totalCostUSD += usage.costUSD;
    this.stats.durationMs = Date.now() - this.startTime;
  }

  /**
   * 获取当前统计
   */
  getStats(): ExecutionStats {
    return {
      ...this.stats,
      durationMs: Date.now() - this.startTime,
    };
  }

  /**
   * 获取剩余预算的文本描述
   */
  getRemainingText(): string {
    const stats = this.getStats();
    const elapsed = Math.floor(stats.durationMs / 1000);

    return [
      `轮次: ${this.stats.turns}/${this.config.maxTurns}`,
      `Token: ${this.stats.inputTokens + this.stats.outputTokens}/${this.config.maxTokens}`,
      `费用: $${this.stats.totalCostUSD.toFixed(4)}/$${this.config.maxCostUSD}`,
      `时间: ${elapsed}s/${Math.floor(this.config.maxDurationMs / 1000)}s`,
    ].join(' | ');
  }
}
```

---

## 第三步：实现 Model Client

创建 `src/ModelClient.ts`：

```typescript
import Anthropic from '@anthropic-ai/sdk';
import { Message, Tool } from './types';

/**
 * 模型调用客户端 - 封装底层 API 差异
 *
 * 设计要点：
 * 1. 流式输出
 * 2. Token 计数
 * 3. 费用计算
 * 4. 错误重试
 */
export class ModelClient {
  private client: Anthropic;
  private readonly model: string;

  // Claude 模型定价（2025 年价格）
  private readonly PRICING: Record<string, { input: number; output: number }> = {
    'claude-3-7-sonnet-20250219': { input: 3.0 / 1e6, output: 15.0 / 1e6 },
    'claude-3-opus-20240229': { input: 15.0 / 1e6, output: 75.0 / 1e6 },
    'claude-3-5-haiku-20241022': { input: 0.8 / 1e6, output: 4.0 / 1e6 },
  };

  constructor(config: { apiKey: string; model: string; baseURL?: string }) {
    this.client = new Anthropic({
      apiKey: config.apiKey,
      baseURL: config.baseURL,
    });
    this.model = config.model;
  }

  /**
   * 流式调用模型
   */
  async *stream(
    messages: Message[],
    tools: Tool[],
    system: string,
  ): AsyncGenerator<{
    type: 'text' | 'tool_use_start' | 'tool_use_delta' | 'message_stop';
    content?: string;
    toolName?: string;
    toolInput?: string;
    inputTokens?: number;
    outputTokens?: number;
  }> {
    const stream = await this.client.messages.create({
      model: this.model,
      max_tokens: 8192,
      system,
      messages: messages as any,
      tools: tools.map(t => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema,
      })),
      stream: true,
    });

    for await (const event of stream) {
      switch (event.type) {
        case 'message_start':
          yield {
            type: 'message_stop',
            inputTokens: event.message.usage.input_tokens,
            outputTokens: event.message.usage.output_tokens,
          };
          break;

        case 'content_block_start':
          if (event.content_block.type === 'text') {
            yield { type: 'text', content: event.content_block.text };
          } else if (event.content_block.type === 'tool_use') {
            yield {
              type: 'tool_use_start',
              toolName: event.content_block.name,
              toolInput: '',
            };
          }
          break;

        case 'content_block_delta':
          if (event.delta.type === 'text_delta') {
            yield { type: 'text', content: event.delta.text };
          } else if (event.delta.type === 'input_json_delta') {
            yield {
              type: 'tool_use_delta',
              toolInput: event.delta.partial_json,
            };
          }
          break;

        case 'message_delta':
          yield {
            type: 'message_stop',
            outputTokens: event.usage.output_tokens,
          };
          break;
      }
    }
  }

  /**
   * 计算费用
   */
  calculateCost(inputTokens: number, outputTokens: number): number {
    const pricing = this.PRICING[this.model] ?? { input: 1e-6, output: 3e-6 };
    return inputTokens * pricing.input + outputTokens * pricing.output;
  }
}
```

---

## 第四步：实现核心 QueryEngine

创建 `src/QueryEngine.ts`：

```typescript
import { Message, Tool, QueryEngineConfig, CanUseToolFn } from './types';
import { BudgetTracker } from './BudgetTracker';
import { ModelClient } from './ModelClient';

/**
 * QueryEngine - Agent 核心引擎
 *
 * 设计思想来自 Claude Code：
 * 1. 一个实例 = 一个会话
 * 2. 状态完全封装
 * 3. 生成器驱动的流式输出
 * 4. 依赖注入，易于测试
 */
export class QueryEngine {
  private readonly config: Required<QueryEngineConfig>;
  private readonly messages: Message[];
  private readonly budget: BudgetTracker;
  private readonly modelClient: ModelClient;
  private readonly canUseTool: CanUseToolFn;
  private readonly toolsByName: Map<string, Tool>;

  private aborted = false;
  private abortController = new AbortController();

  constructor(config: QueryEngineConfig) {
    // 设置默认值
    this.config = {
      model: config.model,
      apiKey: config.apiKey,
      baseURL: config.baseURL ?? '',
      tools: config.tools,
      canUseTool: config.canUseTool,
      maxTurns: config.maxTurns ?? 25,
      maxTokens: config.maxTokens ?? 200_000,
      maxCostUSD: config.maxCostUSD ?? 5.0,
      systemPrompt: config.systemPrompt ?? '你是一个有用的 AI 助手。',
      initialMessages: config.initialMessages ?? [],
    };

    this.messages = [...this.config.initialMessages];
    this.canUseTool = this.config.canUseTool;

    // 初始化预算追踪
    this.budget = new BudgetTracker({
      maxTurns: this.config.maxTurns,
      maxTokens: this.config.maxTokens,
      maxCostUSD: this.config.maxCostUSD,
    });

    // 初始化模型客户端
    this.modelClient = new ModelClient({
      apiKey: this.config.apiKey,
      model: this.config.model,
      baseURL: this.config.baseURL,
    });

    // 工具索引
    this.toolsByName = new Map(config.tools.map(t => [t.name, t]));
  }

  /**
   * 提交消息并驱动 Agent 循环
   * 返回 AsyncGenerator，支持流式输出
   */
  async *submitMessage(
    userInput: string,
  ): AsyncGenerator<
    | { type: 'thinking'; content: string }
    | { type: 'tool_call'; tool: string; input: string }
    | { type: 'tool_result'; tool: string; result: string }
    | { type: 'final'; content: string; stats: any },
    void,
    unknown
  > {
    // 添加用户消息
    this.messages.push({
      role: 'user',
      content: userInput,
      timestamp: Date.now(),
    });

    // 主循环
    while (!this.aborted) {
      // 检查预算
      const budgetCheck = this.budget.check();
      if (!budgetCheck.ok) {
        yield {
          type: 'final',
          content: `对话因预算限制已终止：${budgetCheck.reason} 达到限制 (${budgetCheck.limit})`,
          stats: this.budget.getStats(),
        };
        return;
      }

      // 调用模型
      let assistantContent = '';
      const toolCalls: Array<{ id: string; name: string; input: string }> = [];
      let currentToolCall: { name: string; inputBuffer: string } | null = null;

      let inputTokens = 0;
      let outputTokens = 0;

      const stream = this.modelClient.stream(
        this.messages,
        this.config.tools,
        this.config.systemPrompt,
      );

      for await (const event of stream) {
        if (this.aborted) break;

        switch (event.type) {
          case 'text':
            assistantContent += event.content ?? '';
            yield { type: 'thinking', content: event.content ?? '' };
            break;

          case 'tool_use_start':
            currentToolCall = {
              name: event.toolName ?? '',
              inputBuffer: '',
            };
            break;

          case 'tool_use_delta':
            if (currentToolCall) {
              currentToolCall.inputBuffer += event.toolInput ?? '';
            }
            break;

          case 'message_stop':
            inputTokens = event.inputTokens ?? inputTokens;
            outputTokens = event.outputTokens ?? outputTokens;
            break;
        }
      }

      // 记录最后一个工具调用
      if (currentToolCall) {
        try {
          toolCalls.push({
            id: `tool_${Date.now()}`,
            name: currentToolCall.name,
            input: currentToolCall.inputBuffer,
          });
        } catch (e) {
          console.error('Tool call parsing error:', e);
        }
      }

      // 记录 Token 使用
      const costUSD = this.modelClient.calculateCost(inputTokens, outputTokens);
      this.budget.recordTurn({ inputTokens, outputTokens, costUSD });

      // 添加助手消息
      this.messages.push({
        role: 'assistant',
        content: assistantContent,
        timestamp: Date.now(),
      });

      // 如果没有工具调用，结束
      if (toolCalls.length === 0) {
        yield {
          type: 'final',
          content: assistantContent,
          stats: this.budget.getStats(),
        };
        return;
      }

      // 执行工具调用
      for (const toolCall of toolCalls) {
        const tool = this.toolsByName.get(toolCall.name);
        if (!tool) {
          const errorMsg = `未知工具: ${toolCall.name}`;
          this.messages.push({
            role: 'tool',
            content: errorMsg,
          });
          yield { type: 'tool_result', tool: toolCall.name, result: errorMsg };
          continue;
        }

        // 权限检查
        const permission = await this.canUseTool(tool, JSON.parse(toolCall.input), {
          sessionId: 'default',
        });

        if (permission.behavior === 'deny') {
          const denyMsg = `工具调用被拒绝: ${permission.reason}`;
          this.messages.push({
            role: 'tool',
            content: denyMsg,
          });
          yield { type: 'tool_result', tool: toolCall.name, result: denyMsg };
          continue;
        }

        if (permission.behavior === 'ask') {
          // 需要用户确认 - 这里简化处理，直接拒绝
          this.messages.push({
            role: 'tool',
            content: `需要用户确认: ${permission.prompt}`,
          });
          continue;
        }

        // 执行工具
        yield {
          type: 'tool_call',
          tool: toolCall.name,
          input: toolCall.input,
        };

        try {
          const parsedInput = JSON.parse(toolCall.input);
          const result = await tool.execute(parsedInput);

          this.messages.push({
            role: 'tool',
            content: result,
          });

          yield { type: 'tool_result', tool: toolCall.name, result };
        } catch (error) {
          const errorMsg = `工具执行失败: ${(error as Error).message}`;
          this.messages.push({
            role: 'tool',
            content: errorMsg,
          });
          yield { type: 'tool_result', tool: toolCall.name, result: errorMsg };
        }
      }

      // 继续下一轮循环...
    }
  }

  /**
   * 中止当前执行
   */
  abort() {
    this.aborted = true;
    this.abortController.abort();
  }

  /**
   * 获取对话历史
   */
  getMessages(): Message[] {
    return [...this.messages];
  }

  /**
   * 获取执行统计
   */
  getStats() {
    return this.budget.getStats();
  }
}
```

---

## 第五步：实现内置工具

创建 `src/tools/FileSystemTools.ts`：

```typescript
import * as fs from 'fs/promises';
import * as path from 'path';
import { Tool } from '../types';

/**
 * 读取文件工具
 */
export const ReadFileTool: Tool = {
  name: 'read_file',
  description: '读取本地文件内容',
  inputSchema: {
    type: 'object',
    properties: {
      filePath: {
        type: 'string',
        description: '要读取的文件路径',
      },
    },
    required: ['filePath'],
  },
  execute: async (input) => {
    const filePath = input.filePath as string;
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      return `文件 ${filePath} 内容:\n\n${content}`;
    } catch (error) {
      return `读取文件失败: ${(error as Error).message}`;
    }
  },
};

/**
 * 写入文件工具
 */
export const WriteFileTool: Tool = {
  name: 'write_file',
  description: '写入内容到本地文件',
  inputSchema: {
    type: 'object',
    properties: {
      filePath: {
        type: 'string',
        description: '要写入的文件路径',
      },
      content: {
        type: 'string',
        description: '文件内容',
      },
    },
    required: ['filePath', 'content'],
  },
  execute: async (input) => {
    const filePath = input.filePath as string;
    const content = input.content as string;

    try {
      // 确保目录存在
      const dir = path.dirname(filePath);
      await fs.mkdir(dir, { recursive: true });

      await fs.writeFile(filePath, content, 'utf-8');
      return `文件已成功写入: ${filePath}`;
    } catch (error) {
      return `写入文件失败: ${(error as Error).message}`;
    }
  },
};

/**
 * 列出目录工具
 */
export const ListDirTool: Tool = {
  name: 'list_directory',
  description: '列出目录内容',
  inputSchema: {
    type: 'object',
    properties: {
      dirPath: {
        type: 'string',
        description: '目录路径',
      },
    },
    required: ['dirPath'],
  },
  execute: async (input) => {
    const dirPath = input.dirPath as string;
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      const listing = entries
        .map(e => `${e.isDirectory() ? '[DIR]  ' : '[FILE] '}${e.name}`)
        .join('\n');

      return `目录 ${dirPath} 内容:\n\n${listing}`;
    } catch (error) {
      return `列出目录失败: ${(error as Error).message}`;
    }
  },
};
```

---

## 第六步：完整示例

创建 `src/example.ts`：

```typescript
import { QueryEngine } from './QueryEngine';
import { ReadFileTool, WriteFileTool, ListDirTool } from './tools/FileSystemTools';
import * as readline from 'readline';

async function main() {
  // 从环境变量获取 API Key
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error('请设置 ANTHROPIC_API_KEY 环境变量');
    process.exit(1);
  }

  // 创建 QueryEngine 实例
  const engine = new QueryEngine({
    model: 'claude-3-5-haiku-20241022',
    apiKey,
    tools: [ReadFileTool, WriteFileTool, ListDirTool],
    canUseTool: async (tool, input) => {
      // 简单的权限策略：只读文件允许，写入需要确认
      if (tool.name === 'read_file' || tool.name === 'list_directory') {
        return { behavior: 'allow' };
      }

      console.log(`\n⚠️  工具调用需要确认: ${tool.name}`);
      console.log('参数:', JSON.stringify(input, null, 2));

      // 在真实应用中，这里应该有用户交互
      return { behavior: 'allow' };
    },
    maxTurns: 10,
    maxCostUSD: 0.5,
    systemPrompt: `你是一个有用的代码助手。
你可以使用工具读取和写入本地文件。
请仔细思考后再回答。`,
  });

  // 交互式对话
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const question = (prompt: string): Promise<string> =>
    new Promise(resolve => rl.question(prompt, resolve));

  console.log('🤖 AI Agent 已启动，输入 exit 退出\n');

  while (true) {
    const userInput = await question('你: ');

    if (userInput.toLowerCase() === 'exit') {
      break;
    }

    console.log('\n助手: ');

    const stream = engine.submitMessage(userInput);

    for await (const event of stream) {
      switch (event.type) {
        case 'thinking':
          process.stdout.write(event.content);
          break;

        case 'tool_call':
          console.log(`\n\n🔧 调用工具: ${event.tool}`);
          console.log(`   参数: ${event.input.substring(0, 100)}...`);
          break;

        case 'tool_result':
          console.log(`   结果: ${event.result.substring(0, 100)}...`);
          break;

        case 'final':
          console.log('\n');
          console.log('📊 统计:', JSON.stringify(event.stats, null, 2));
          break;
      }
    }

    console.log('\n' + '='.repeat(50) + '\n');
  }

  rl.close();
  console.log('👋 再见!');
}

main().catch(console.error);
```

---

## 第七步：运行测试

```bash
export ANTHROPIC_API_KEY=your-api-key-here
npx tsx src/example.ts
```

---

## 进阶扩展方向

### 1. 添加上下文压缩

```typescript
// 在 QueryEngine 主循环开始前调用
async function maybeCompressContext(messages: Message[]) {
  const tokenCount = estimateTokens(messages);
  if (tokenCount > 100_000) {
    return await compressContext(messages);
  }
  return messages;
}
```

### 2. 添加记忆系统

```typescript
// 自动加载项目相关的记忆
const memory = await loadProjectMemory(cwd);
systemPrompt += `\n\n项目记忆:\n${memory}`;
```

### 3. 添加 MCP 支持

```typescript
// 动态加载 MCP 服务器提供的工具
const mcpTools = await loadMCPTools(serverConfig);
engine.addTools(mcpTools);
```

### 4. 添加技能发现

```typescript
// 根据任务自动发现可用的技能
const discoveredSkills = await skillRegistry.discover(task);
for (const skill of discoveredSkills) {
  engine.addTool(skill.asTool());
}
```

---

## 总结

你已经实现了一个完整的 QueryEngine！核心特性：

✅ 类型安全的 TypeScript 实现
✅ 预算多维度保护
✅ 工具调用 + 权限钩子
✅ 流式输出
✅ 状态封装
✅ 易于测试和扩展

这就是 Claude Code 核心架构的简化版。你可以基于这个基础，继续添加更多高级功能！
