# @gooftoken/dsh-async-ask

DeepSeek Harness 插件：沿用原生 `ask_user_question` 的名称、提问界面和会话日志，并为每个根 Agent 增加可选 `timeout` 参数，提供 Codex 式的提问超时。等待超时后工具返回 `pending`，Agent 可以继续处理不依赖回答的工作；用户仍可在原生提问界面中回答，晚到的回答也会保留在会话日志中。跳过问题不等于批准。

## 安装

```sh
dsh plugin --profile web add @gooftoken/dsh-async-ask
```

也可以在 DSH 的「插件 → 添加插件」中选择本地插件目录。插件默认挂载到当前 profile 的 Agent 层。

## 配置

| 键 | 默认值 | 说明 |
| --- | ---: | --- |
| `enabled` | `true` | 是否为根 Agent 启用异步提问能力。关闭后保持原生行为。 |
| `replaceNative` | `true` | 默认启用异步：未传 `timeout` 时等待默认秒数，之后可能返回 `pending`。设为 `false` 后未传 `timeout` 的调用同步等待；显式传入正数 `timeout` 仍可让该次调用异步。 |
| `defaultTimeoutSeconds` | `1` | 未传 `timeout` 时的等待秒数，只能是 `-1` 或正整数。`-1` 表示不设默认超时，因此未传 `timeout` 时同步等待。 |

`ask_user_question` 的名称、UI 和日志沿用原生格式；插件为工具 schema 增加 `timeout` 参数及 `pending` 结果。配置只影响根 Agent，子 Agent 不会被自动改写。

## 许可

Apache-2.0 licensed.
