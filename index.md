---
layout: home

hero:
  name: AI Agent 架构学习资料
  text: 从 Agent Loop 写到 Agent Harness
  tagline: 这套笔记按一个顺序走：先写最小 Agent，再补预算、权限、上下文、模型适配，最后回头看 Claude Code、Hermes Agent、OpenClaw 为什么这样设计。
  actions:
    - theme: brand
      text: 按路线开始
      link: /学习路线图
    - theme: alt
      text: 查看目录
      link: /00-目录

features:
  - title: 先跑起来
    details: 从 QueryEngine 开始，先理解 Agent 的循环、状态、工具调用和消息历史。
  - title: 再加约束
    details: 预算、权限、懒加载、多模型适配和上下文压缩，都是为了让 Agent 少出问题。
  - title: 最后读源码
    details: 带着明确问题去读 Claude Code、Hermes Agent、OpenClaw，而不是一上来追源码细节。
---

## 阅读顺序

按下面顺序读就行。

| 阶段 | 目标 | 对应文档 |
|---|---|---|
| 0. 建立路线 | 知道为什么学 Agent Harness，以及学完要产出什么 | [学习路线图](./学习路线图.md) |
| 1. 写出最小 Agent | 理解 Agent Loop、消息状态、工具调用和预算停止 | [从零实现 QueryEngine 教程](./03-从零实现QueryEngine教程.md) |
| 2. 补齐工程能力 | 把最小 Agent 改成有边界、能扩展、能处理长对话的 Harness | [h01-h06 专题](./docs/zh/h01-query-engine.md) |
| 3. 抽象架构模式 | 从实现中抽出可复用的设计模式 | [核心架构模式分析](./02-核心架构模式分析.md) |
| 4. 反向读项目 | 用问题驱动方式阅读 Claude Code、Hermes Agent、OpenClaw | [三大项目架构深度对比](./01-三大项目架构深度对比.md)、[反向学习教程](./04-从优秀Agent项目反向学习教程.md) |
| 5. 转成面试表达 | 把源码阅读和仿写整理成项目讲法 | [面试问题清单](./面试问题清单.md) |

## 学完后留下什么

读完后至少留下三样东西：

1. 一个最小可运行的 Agent Harness：包含 Agent Loop、工具调用、预算控制和权限检查。
2. 一套架构分析笔记：能说明 Claude Code、Hermes Agent、OpenClaw 各自强在哪里。
3. 一套面试讲法：能把 Agent 架构讲成“问题、方案、权衡、实现、结果”。

## 本地运行文档站

```bash
npm install
npm run dev
```

构建静态站点：

```bash
npm run build
```
