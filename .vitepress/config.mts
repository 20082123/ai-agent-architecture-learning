import { defineConfig } from 'vitepress'

const repoName = process.env.GITHUB_REPOSITORY?.split('/')[1]
const base = process.env.GITHUB_ACTIONS === 'true' && repoName ? `/${repoName}/` : '/'

export default defineConfig({
  title: 'AI Agent 架构学习资料',
  description: '基于 Claude Code、Hermes Agent、OpenClaw 的 Agent Harness 架构学习文档',
  base,
  cleanUrls: true,
  lastUpdated: true,
  markdown: {
    lineNumbers: true
  },
  themeConfig: {
    logo: '/logo.svg',
    nav: [
      { text: '首页', link: '/' },
      { text: '学习路线', link: '/学习路线图' },
      { text: '目录', link: '/00-目录' },
      { text: '面试问题', link: '/面试问题清单' },
      { text: 'GitHub', link: 'https://github.com/20082123' }
    ],
    sidebar: [
      {
        text: '0. 先看全局',
        items: [
          { text: '首页', link: '/' },
          { text: '学习路线图', link: '/学习路线图' },
          { text: '目录索引', link: '/00-目录' }
        ]
      },
      {
        text: '1. 写出最小 Agent',
        items: [
          { text: '从零实现 QueryEngine', link: '/03-从零实现QueryEngine教程' },
          { text: 'h01 Query Engine', link: '/docs/zh/h01-query-engine' }
        ]
      },
      {
        text: '2. 补齐控制能力',
        items: [
          { text: 'h02 Budget Control', link: '/docs/zh/h02-budget-control' },
          { text: 'h03 Permission Hooks', link: '/docs/zh/h03-permission-hooks' }
        ]
      },
      {
        text: '3. 长期运行能力',
        items: [
          { text: 'h04 Lazy Proxy', link: '/docs/zh/h04-lazy-proxy' },
          { text: 'h05 Multi-Model Adapter', link: '/docs/zh/h05-multi-model-adapter' },
          { text: 'h06 Context Compactor', link: '/docs/zh/h06-context-compactor' }
        ]
      },
      {
        text: '4. 架构抽象',
        items: [
          { text: '核心架构模式分析', link: '/02-核心架构模式分析' }
        ]
      },
      {
        text: '5. 反向学习优秀项目',
        items: [
          { text: '三大项目架构深度对比', link: '/01-三大项目架构深度对比' },
          { text: '从优秀 Agent 项目反向学习', link: '/04-从优秀Agent项目反向学习教程' }
        ]
      },
      {
        text: '6. 面试表达',
        items: [
          { text: '面试问题清单', link: '/面试问题清单' }
        ]
      }
    ],
    search: {
      provider: 'local'
    },
    outline: {
      level: [2, 3],
      label: '本页目录'
    },
    docFooter: {
      prev: '上一篇',
      next: '下一篇'
    },
    lastUpdated: {
      text: '最后更新',
      formatOptions: {
        dateStyle: 'medium',
        timeStyle: 'short'
      }
    }
  }
})
