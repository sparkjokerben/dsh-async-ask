import { createRequire } from 'node:module'
import { Config, DEFAULT_CONFIG } from './config.js'

export { Config }

export const name = 'dsh-async-ask'
export const inject = ['tools', 'agents', 'userQuestions']

const TOOL_NAME = 'ask_user_question'

function isRootAgent(agent) {
  return agent.session?.header?.origin !== 'subagent'
}

function hasNativeQuestion(agent) {
  try {
    return agent.ctx.tools.get(TOOL_NAME, agent) !== undefined
  } catch {
    return false
  }
}

function captureTimedDefinition(agent, askUserApply, timeout) {
  let definition
  const captureTools = {
    register(tool) {
      if (definition !== undefined) throw new Error(`duplicate ${TOOL_NAME} definition`)
      definition = tool
      return () => {}
    },
  }
  const userQuestions = agent.ctx.get('userQuestions')
  if (userQuestions === undefined) throw new Error('agent preset does not provide userQuestions')
  const capture = agent.ctx.extend({ tools: captureTools, userQuestions })
  askUserApply(capture, { mode: 'timed', timeout })
  if (definition === undefined) throw new Error(`@deepseek-ai/dsh-tool-ask-user did not register ${TOOL_NAME}`)
  return definition
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/** Shadow the native question tool only inside eligible root Agent scopes. */
export function apply(ctx, rawConfig = DEFAULT_CONFIG) {
  const config = { ...DEFAULT_CONFIG, ...rawConfig }
  if (!config.enabled) return

  const anchor = config.hostAnchor || ctx.baseUrl || import.meta.url
  const host = createRequire(anchor)
  const askUserApply = host('@deepseek-ai/dsh-tool-ask-user').apply
  if (typeof askUserApply !== 'function') throw new Error('dsh-async-ask requires @deepseek-ai/dsh-tool-ask-user.apply')
  const timeout = config.replaceNative ? config.defaultTimeoutSeconds : -1
  const variants = new Map()

  const disposeVariant = (agent) => {
    const dispose = variants.get(agent)
    if (dispose === undefined) return
    variants.delete(agent)
    dispose()
  }

  const install = (agent) => {
    if (!isRootAgent(agent) || !hasNativeQuestion(agent)) {
      disposeVariant(agent)
      return
    }
    if (variants.has(agent)) return
    try {
      const definition = captureTimedDefinition(agent, askUserApply, timeout)
      const dispose = agent.ctx.tools.register(definition)
      variants.set(agent, dispose)
    } catch (error) {
      ctx.logger.warn(`dsh-async-ask: could not add the timed question tool for agent "${agent.id}": ${messageOf(error)}`)
    }
  }

  for (const agent of ctx.agents.list()) install(agent)

  ctx.on('agent/created', ({ agent }) => {
    install(agent)
    return undefined
  })
  ctx.on('agent/disposed', ({ agent }) => {
    disposeVariant(agent)
  })
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'agent-preset/selected') return
    const agent = ctx.agents.get(session.id)
    if (agent === undefined) return
    disposeVariant(agent)
    install(agent)
  })

  ctx.effect(() => () => {
    for (const dispose of variants.values()) dispose()
    variants.clear()
  }, 'dsh-async-ask variants')
}
