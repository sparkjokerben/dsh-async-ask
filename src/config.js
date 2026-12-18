import z from '@deepseek-ai/schemastery'

/** Configuration for the scoped native question replacement. */
export const Config = z.object({
  enabled: z.boolean()
    .description('Enable timed ask_user_question calls for root Agents; false keeps the native tool unchanged.')
    .default(true),
  replaceNative: z.boolean()
    .description('When true (default), calls without timeout use defaultTimeoutSeconds and can return pending; when false, they wait synchronously. An explicit positive timeout still enables asynchronous behavior.')
    .default(true),
  defaultTimeoutSeconds: z.union([-1, z.number().step(1).min(1).max(2_147_483)])
    .description('Default foreground wait in seconds (default 1). Set -1 for no default timeout; calls without an explicit timeout then wait synchronously.')
    .default(1),
  hostAnchor: z.string().hidden().default(''),
}).i18n({
  en: {
    enabled: 'Enable timed ask_user_question calls for root Agents; false keeps the native tool unchanged.',
    replaceNative: 'When true (default), calls without timeout use defaultTimeoutSeconds and can return pending; when false, they wait synchronously. An explicit positive timeout still enables asynchronous behavior.',
    defaultTimeoutSeconds: 'Default foreground wait in seconds (default 1). Set -1 for no default timeout; calls without an explicit timeout then wait synchronously.',
  },
  zh: {
    enabled: '为根 Agent 启用带超时的 ask_user_question；关闭后保持原生工具不变。',
    replaceNative: '开启时（默认）未传 timeout 的调用使用 defaultTimeoutSeconds，可能返回 pending；关闭时默认同步等待。显式正数 timeout 仍可启用异步。',
    defaultTimeoutSeconds: '默认前台等待秒数（默认 1）。设为 -1 表示不设默认超时，未显式传 timeout 时同步等待。',
  },
})

export const DEFAULT_CONFIG = {
  enabled: true,
  replaceNative: true,
  defaultTimeoutSeconds: 1,
  hostAnchor: '',
}
