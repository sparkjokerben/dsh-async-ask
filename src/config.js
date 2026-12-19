import z from '@deepseek-ai/schemastery'

/** Configuration for the scoped native question replacement. */
export const Config = z.object({
  enabled: z.boolean()
    .description('Enable asynchronous ask_user_question calls for root Agents; false keeps the native tool unchanged.')
    .default(true),
  defaultTimeoutSeconds: z.union([-1, 0, z.number().step(1).min(1).max(2_147_483)])
    .description('Behavior when a call omits timeout: 0 (default) returns pending at once, -1 waits synchronously for the answer, and a positive value waits that many seconds before returning pending.')
    .default(0),
  hostAnchor: z.string().hidden().default(''),
}).i18n({
  en: {
    enabled: 'Enable asynchronous ask_user_question calls for root Agents; false keeps the native tool unchanged.',
    defaultTimeoutSeconds: 'Behavior when a call omits timeout: 0 (default) returns pending at once, -1 waits synchronously for the answer, and a positive value waits that many seconds before returning pending.',
  },
  zh: {
    enabled: '为根 Agent 启用异步 ask_user_question；关闭后保持原生工具不变。',
    defaultTimeoutSeconds: '未传 timeout 时的行为：0（默认）立即返回 pending；-1 同步等待回答；正数先等待对应秒数再返回 pending。',
  },
})

export const DEFAULT_CONFIG = {
  enabled: true,
  defaultTimeoutSeconds: 0,
  hostAnchor: '',
}
