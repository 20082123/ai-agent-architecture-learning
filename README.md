# AI Agent 架构学习资料

这是一套围绕 Agent Harness 的学习笔记。路线很直接：先写一个最小 Agent Loop，再补预算控制、权限钩子、懒加载、多模型适配和上下文压缩，最后反向分析 Claude Code、Hermes Agent、OpenClaw 的设计。

## 适合的读者

适合想系统理解 AI Agent 工程架构的人，尤其是希望把 Agent 项目写进简历、面试时能讲清楚架构取舍的人。

不适合只想快速调用某个 Agent 框架 API 的读者。

## 学习主线

完整路线见：[学习路线图](./学习路线图.md)。

简化顺序如下：

```text
1. 理解 Agent Loop
2. 从零实现 QueryEngine
3. 加预算控制和权限钩子
4. 加懒加载、多模型适配、上下文压缩
5. 抽象 Agent Harness 架构模式
6. 反向学习 Claude Code、Hermes Agent、OpenClaw
7. 整理成项目说明和面试表达
```

## 文档目录

| 文档 | 说明 |
|---|---|
| [目录索引](./00-目录.md) | 文件地图 |
| [学习路线图](./学习路线图.md) | 从开头到结尾的执行计划 |
| [从零实现 QueryEngine 教程](./03-从零实现QueryEngine教程.md) | 最小 Agent Harness 实战 |
| [核心架构模式分析](./02-核心架构模式分析.md) | 可复用架构模式总结 |
| [三大项目架构深度对比](./01-三大项目架构深度对比.md) | Claude Code、Hermes Agent、OpenClaw 对比 |
| [反向学习教程](./04-从优秀Agent项目反向学习教程.md) | 用问题驱动方式阅读 Agent 项目 |
| [面试问题清单](./面试问题清单.md) | 学习后的复盘和面试准备 |

## 本地运行文档站

```bash
npm install
npm run dev
```

构建静态 HTML：

```bash
npm run build
```

构建产物生成在：

```text
.vitepress/dist
```

## 代码验证状态

目前做过这些检查：

```bash
npm run build
npm run check:examples
python -m py_compile agents/h01_query_engine.py agents/h02_budget_control.py
```

这些检查能确认文档站可以构建、TypeScript 示例能通过类型检查、Python 示例没有语法错误。

真实模型调用没有在仓库里默认执行，因为它需要有效的 `ANTHROPIC_API_KEY`。涉及 `@anthropic-ai/sdk` 的 TypeScript 示例和涉及 `anthropic` Python 包的示例，都属于“需要 API Key 才能完整跑通”的代码。

## 发布到 GitHub Pages

本仓库已经配置 GitHub Actions。上传到 GitHub 后：

1. 进入仓库 `Settings -> Pages`。
2. 在 `Build and deployment` 中选择 `GitHub Actions`。
3. 推送到 `main` 分支后会自动构建并发布。

## 学完后的产出

建议留下四类材料：

1. 一个最小可运行的 Agent Harness。
2. 一页 Agent Harness 架构图。
3. 三份源码阅读卡片。
4. 一组可用于面试的项目讲法。
