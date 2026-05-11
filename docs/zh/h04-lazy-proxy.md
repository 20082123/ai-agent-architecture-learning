# h04: Lazy Proxy (懒加载代理)

`h01 > h02 > h03 > [ h04 ] h05 > h06`

> *"The fastest code is code that never runs."* -- 冷启动速度决定用户体验。
>
> **Harness 层**: 性能优化 -- 延迟加载重型依赖，直到真正需要。

## 问题

你的 Agent 依赖：
-   `anthropic` SDK
-   `openai` SDK
-   `playwright` (浏览器自动化)
-   `pymongo` (数据库)

用户输入 `agent --help`。

然后等了 5 秒钟。

因为 Python 在启动时导入了所有依赖，即使根本不会用到。

## 解决方案

```
  代理对象               真实对象
+------------+        +------------+
| LazyProxy  |        | RealSDK    |
|            |        |            |
| __getattr | ---->  | methods    |  <-- 第一次访问时加载
| __call__  |        | properties |
+------------+        +------------+
      :
      : 用户完全不知道这是代理
      :
```

代理对象看起来和真实对象一模一样。但直到第一次真正调用方法时，它才会导入真实的模块。

## 工作原理

1.  实现 `__getattr__`，在第一次访问属性时加载。

```python
class LazyProxy:
    def __init__(self, loader: Callable):
        self.__loader = loader
        self.__wrapped = None

    def _load(self):
        if self.__wrapped is None:
            self.__wrapped = self.__loader()
        return self.__wrapped

    def __getattr__(self, name: str):
        return getattr(self._load(), name)

    def __call__(self, *args, **kwargs):
        return self._load()(*args, **kwargs)
```

2.  使用。把直接导入换成延迟导入。

```python
# 之前 (慢)
from anthropic import Anthropic
client = Anthropic(api_key=...)

# 之后 (快)
def load_anthropic():
    from anthropic import Anthropic
    return Anthropic(api_key=...)

client = LazyProxy(load_anthropic)  # 立即返回，不导入
```

3.  更高级的代理：支持 `isinstance` 检查和自省。

```python
class LazyProxy:
    # ...

    def __instancecheck__(self, instance):
        return isinstance(instance, self._load())

    def __dir__(self):
        return dir(self._load())

    def __repr__(self):
        if self.__wrapped is None:
            return f"<LazyProxy: {self.__loader.__name__} (not loaded)>"
        return repr(self.__wrapped)
```

4.  Claude Code 中更极致的懒加载：整个工具子系统延迟导入。

```python
# 工具定义不导入实现，只注册 loader
TOOLS = {
    "browser": LazyProxy(lambda: load_browser_tool()),
    "database": LazyProxy(lambda: load_database_tool()),
    "git": LazyProxy(lambda: load_git_tool()),
}

# 用户调用 browser 时才真正加载
# 调用 git 时才加载 git
# 永远不用的工具永远不加载
```

关键洞察：90% 的用户 90% 的时间只用 10% 的工具。懒加载让 90% 的场景快 20 倍。

## 性能对比

| 场景 | 直接导入 | 懒加载 | 提升 |
|------|---------|--------|------|
| `--help` | 1200ms | 40ms | **30x** |
| 只使用 bash 工具 | 1500ms | 80ms | **19x** |
| 使用所有工具 | 1500ms | 1500ms | 0 |

## 相对 h03 的变更

| 组件           | 之前 (h03)         | 之后 (h04)                     |
|----------------|--------------------|--------------------------------|
| SDK 导入       | 启动时全部导入     | 第一次使用时导入               |
| 冷启动时间     | ~1500ms            | ~100ms                         |
| 内存占用       | 全部加载           | 只用多少加载多少               |
| 新增类         | 无                 | LazyProxy                      |
| 新增代码       | 0                  | ~50 行                         |
| Agent loop     | 不变               | 不变                           |

## 试一试

```sh
cd AI-Agent架构学习资料
python agents/h04_lazy_proxy.py
```

观察输出：

1.  启动时打印 `Starting agent...`，没有任何 SDK 导入日志
2.  第一次调用 bash 工具时打印 `Loading bash tool...`
3.  第二次调用同一个工具时不再打印（复用已加载）
4.  浏览器工具如果没用到，永远不会加载

这是一个非常简单的模式，但收益巨大。Claude Code 的所有工具和子系统全都是懒加载的。
