import { createRequire } from 'node:module'
import { Config, DEFAULT_CONFIG } from './config.js'

export { Config }

export const name = 'dsh-async-ask'
export const inject = ['tools', 'agents', 'userQuestions']

const TOOL_NAME = 'ask_user_question'
/** Foreground window of an omitted `timeout`: enough to let a Client claim the card, not enough to block the loop. */
const IMMEDIATE_WAIT_MS = 1
function timeoutDescription(defaultTimeout) {
  const omitted = defaultTimeout === 0
    ? 'Omit it to ask asynchronously: the call returns pending at once and the question stays answerable.'
    : defaultTimeout === -1
      ? 'Omit it to wait synchronously for the answer.'
      : `Omit it to wait ${defaultTimeout} seconds before returning pending.`
  return `Wait seconds for the entire batch before returning pending. ${omitted} `
    + 'Use -1 only when an answer or approval is required before proceeding; a positive value waits that long first, for example 30 for a simple multiple-choice question.'
}

function omittedDescription(defaultTimeout) {
  if (defaultTimeout === 0) {
    return 'An omitted `timeout` returns pending immediately instead of waiting; the question stays answerable and the user\'s reply arrives later as a user message.'
  }
  if (defaultTimeout === -1) return 'An omitted `timeout` waits synchronously for the answer.'
  return `An omitted \`timeout\` waits ${defaultTimeout} seconds before returning pending; the question then stays answerable.`
}
const PENDING_NOTICE = 'Returned pending without waiting. This is pending, not a skipped answer. '
  + 'Continue useful work that does not depend on the answer. The user can still answer; their reply will be a user message '
  + 'identified as answer_to_pending_question with this callId and the original questions. '
  + 'Do not treat this as permission.'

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

/** Translate the tool schema into the service request without changing ownership. */
function questionRequest(questions, exec) {
  return {
    questions: questions.map(question => ({
      id: question.id,
      question: question.question,
      ...question.header !== undefined ? { header: question.header } : {},
      ...question.options !== undefined ? { options: question.options.map(option => ({ ...option })) } : {},
      ...question.multi_select !== undefined ? { multiSelect: question.multi_select } : {},
    })),
    ...exec.agent !== undefined ? { agent: exec.agent } : {},
    signal: exec.signal,
  }
}

/** Copy service-owned answer arrays into the model-facing result. */
function answerResult(result) {
  return {
    answers: result.answers.map(answer => ({
      id: answer.id,
      selected: [...answer.selected],
      ...answer.custom !== undefined ? { custom: answer.custom } : {},
    })),
  }
}

/**
 * Shadow the native question tool only inside eligible root Agent scopes.
 * The timed schema is registered unchanged except for the omitted-`timeout`
 * default: an omitted timeout returns pending immediately (Codex async ask)
 * instead of waiting, while an explicit -1 or positive timeout keeps the
 * upstream timed behavior.
 */
export function apply(ctx, rawConfig = DEFAULT_CONFIG) {
  const config = { ...DEFAULT_CONFIG, ...rawConfig }
  if (!config.enabled) return

  const anchor = config.hostAnchor || ctx.baseUrl || import.meta.url
  const host = createRequire(anchor)
  const askUserApply = host('@deepseek-ai/dsh-tool-ask-user').apply
  if (typeof askUserApply !== 'function') throw new Error('dsh-async-ask requires @deepseek-ai/dsh-tool-ask-user.apply')
  const { ToolArgsError, validateJsonSchemaValue } = host('@deepseek-ai/dsh-tools')
  const defaultTimeout = config.defaultTimeoutSeconds
  const variants = new Map()

  const immediate = async (parameters, userQuestions, args, exec) => {
    // The wrapper replaces the validating `execute`, so validate the full schema here.
    const violations = validateJsonSchemaValue(parameters, args, '')
    if (violations.length > 0) throw new ToolArgsError(violations)
    const ids = new Set()
    for (const question of args.questions) {
      if (ids.has(question.id)) {
        throw new ToolArgsError([`question id ${JSON.stringify(question.id)} must be unique within this call`])
      }
      ids.add(question.id)
    }
    if (exec.agent === undefined) throw new Error('asynchronous questions require a live agent')
    const result = await userQuestions.askTimed(
      { ...questionRequest(args.questions, exec), agent: exec.agent }, exec.callId, IMMEDIATE_WAIT_MS,
    )
    return 'pending' in result
      ? { pending: true, callId: exec.callId, message: PENDING_NOTICE }
      : answerResult(result)
  }

  const wrap = (definition, userQuestions) => {
    const parameters = {
      ...definition.parameters,
      properties: {
        ...definition.parameters.properties,
        timeout: { ...definition.parameters.properties.timeout, description: timeoutDescription(defaultTimeout) },
      },
    }
    return {
      ...definition,
      description: `${definition.description} ${omittedDescription(defaultTimeout)}`,
      parameters,
      async execute(args, exec) {
        if (args?.timeout !== undefined) return definition.execute(args, exec)
        if (defaultTimeout !== 0) return definition.execute({ ...args, timeout: defaultTimeout }, exec)
        return immediate(parameters, userQuestions, args, exec)
      },
    }
  }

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
      const definition = captureTimedDefinition(agent, askUserApply, -1)
      const userQuestions = agent.ctx.get('userQuestions')
      const dispose = agent.ctx.tools.register(wrap(definition, userQuestions))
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
