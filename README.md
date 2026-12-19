# @gooftoken/dsh-async-ask

DeepSeek Harness 插件：沿用原生 `ask_user_question` 的名称、提问界面和会话日志，把提问默认改成 Codex `request_user_input_async` 式的异步。调用立即返回 `pending`，问题留在界面上可以随时回答，回答以 `answer_to_pending_question` 用户消息回到会话；只有显式 `timeout: -1` 才同步等待。

## 安装

```sh
dsh plugin --profile web add @gooftoken/dsh-async-ask
```

也可以在 DSH 的「插件 → 添加插件」中选择本地插件目录。插件默认挂载到当前 profile 的 Agent 层。

## 用法

下表是默认配置（`defaultTimeoutSeconds: 0`）下的行为；把默认值改成 `-1` 或正数后，省略 `timeout` 分别变成同步等待和等待 N 秒。

| `timeout` | 行为 |
| --- | --- |
| 省略 | 立即返回 `pending`，Agent 继续做不依赖回答的工作；问题保持可回答。 |
| 正数 | 先等待该秒数，仍未回答则返回 `pending`。简单多选题约 30 秒，复杂问题取更长。 |
| `-1` | 同步等待到回答，等价原生 `ask_user_question`；需要答案或批准才能继续时使用。 |

跳过问题（`selected` 为空且无 `custom`）不等于批准，`pending` 也不是。

## 配置

| 键 | 默认值 | 说明 |
| --- | ---: | --- |
| `enabled` | `true` | 是否为根 Agent 启用异步提问。关闭后保持原生行为。 |
| `defaultTimeoutSeconds` | `0` | 省略 `timeout` 时的行为：`0` 立即返回 `pending`；`-1` 同步等待；正数先等待对应秒数。 |

`ask_user_question` 的名称、UI 和日志沿用原生格式；配置只影响根 Agent，子 Agent 不会被自动改写。

0.1.2 及更早版本的 `replaceNative` 已移除：原来设 `replaceNative: false` 的配置请改用 `defaultTimeoutSeconds: -1`；`defaultTimeoutSeconds` 的默认值也从 `1` 改为 `0`。

## 许可

Apache-2.0 licensed.
