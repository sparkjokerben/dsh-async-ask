import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const cwd = process.cwd()
assert.equal(process.env.DSH_HOME, join(cwd, 'dsh'))
const host = process.env.DSH_INSTALL_DIR
const requireHost = createRequire(join(host, 'package.json'))
const { runProfile } = await import(pathToFileURL(join(host, 'lib/profile-boot.js')))
const { createLaunchEnvironmentSnapshot } = await import(pathToFileURL(requireHost.resolve('@deepseek-ai/dsh-launch-environment')))

const codexPatch = readFileSync(new URL('../../../dsh-codex/cordis.patch.yml', import.meta.url), 'utf8')
const asyncPatch = readFileSync(new URL('../../cordis.patch.yml', import.meta.url), 'utf8')
const entry = new URL('../../src/index.js', import.meta.url).href
const disabled = ['sdk-app-startup', 'sdk-jsonrpc-server', 'schedule', 'hmr']
let configuredAsyncPatch = asyncPatch.replaceAll('@gooftoken/dsh-async-ask', entry)
if (process.env.ASYNC_ENABLED === 'false') {
  configuredAsyncPatch = configuredAsyncPatch.replace('config:\n        hostAnchor:', 'config:\n        enabled: false\n        hostAnchor:')
} else if (process.env.ASYNC_DEFAULT_TIMEOUT !== undefined) {
  const defaultTimeout = Number(process.env.ASYNC_DEFAULT_TIMEOUT)
  configuredAsyncPatch = configuredAsyncPatch.replace('config:\n        hostAnchor:', `config:\n        defaultTimeoutSeconds: ${defaultTimeout}\n        hostAnchor:`)
}
writeFileSync('probe.yml', [
  codexPatch.replaceAll('@gooftoken/dsh-codex/direct', new URL('../../../dsh-codex/src/direct.js', import.meta.url).href)
    .replaceAll('@gooftoken/dsh-codex', new URL('../../../dsh-codex/src/index.js', import.meta.url).href),
  configuredAsyncPatch,
  ...disabled.map(id => `- id: ${id}\n  disabled: true`),
].join('\n'))

const { ctx } = await runProfile({
  profile: 'sdk-preset', args: [], patchFiles: ['probe.yml'],
  environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }]),
})
const { ToolStep } = requireHost('@deepseek-ai/dsh-tools/pipeline')
const handles = []

async function mount(agentPreset, meta = {}) {
  const handle = await ctx.agents.create({
    sessionId: `session-${crypto.randomUUID()}`,
    meta: { cwd, agentPreset, ...meta },
    agentOptions: { provider: 'probe', model: 'probe' },
    setup: async scope => { await ctx.agentPresets.mount(scope, agentPreset) },
  })
  handles.push(handle)
  return step(handle.agent)
}

async function step(agent) {
  const toolStep = ToolStep.capture(ctx.tools, agent)
  const assembled = await agent.ctx.systemPrompt.assemble({
    scope: agent, session: agent.session, modelSelection: agent.model.current(), toolStep,
  })
  return { agent, toolStep, assembled }
}

async function call({ agent, toolStep }, name, args) {
  const id = crypto.randomUUID()
  const { results } = await ctx.tools.execute({
    agent, toolStep, signal: AbortSignal.timeout(15_000),
    calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }],
  })
  const { result } = results[0]
  return { id, ...result, text: result.content.map(part => part.text).join('') }
}

try {
  const direct = await mount('codex')
  const ptc = await mount('codex-ptc')
  const subagent = await mount('codex', { origin: 'subagent', parentSession: direct.agent.id })
  const directTool = direct.agent.ctx.tools.get('ask_user_question', direct.agent)
  const ptcTool = ptc.agent.ctx.tools.get('ask_user_question', ptc.agent)
  const subagentTool = subagent.agent.ctx.tools.get('ask_user_question', subagent.agent)
  assert.ok(directTool, 'root Agent should expose ask_user_question')
  assert.ok(ptcTool, 'PTC root Agent should expose ask_user_question')
  assert.ok(subagentTool, 'subagent should retain ask_user_question')

  if (process.env.ASYNC_ENABLED === 'false') {
    assert.equal(directTool.parameters.properties.timeout, undefined)
    console.log('dsh-async-ask disabled probe passed')
  } else {
    assert.ok(directTool.parameters.properties.timeout, 'root Agent should expose timed timeout')
    assert.ok(ptcTool.parameters.properties.timeout, 'PTC root Agent should expose timed timeout')
    assert.equal(subagentTool.parameters.properties.timeout, undefined)
    const question = { id: 'choice', question: 'Choose a value', options: [{ label: 'one' }] }
    if (process.env.ASYNC_DEFAULT_TIMEOUT === '-1') {
      assert.match(directTool.parameters.properties.timeout.description, /wait synchronously for the answer/)
      assert.match(directTool.description, /omitted `timeout` waits synchronously for the answer/)
      const blocked = await call(direct, 'ask_user_question', { questions: [question] })
      assert.equal(blocked.isError, true, blocked.text)
      assert.match(blocked.text, /no user-questions answerer/i)
    } else {
      assert.match(directTool.parameters.properties.timeout.description, /returns pending at once/)
      assert.match(directTool.description, /omitted `timeout` returns pending immediately/)
      const started = Date.now()
      const immediateResult = await call(direct, 'ask_user_question', { questions: [question] })
      const elapsed = Date.now() - started
      assert.equal(immediateResult.isError, false, immediateResult.text)
      const immediateValue = JSON.parse(immediateResult.text)
      assert.equal(immediateValue.pending, true)
      assert.equal(immediateValue.callId, immediateResult.id)
      assert.match(immediateValue.message, /pending, not a skipped answer/)
      assert.ok(elapsed < 1000, `an omitted timeout should return at once, took ${elapsed}ms`)

      const duplicate = await call(direct, 'ask_user_question', { questions: [question, question] })
      assert.equal(duplicate.isError, true, duplicate.text)
      assert.match(duplicate.text, /must be unique within this call/)

      const blocking = await call(direct, 'ask_user_question', { questions: [question], timeout: -1 })
      assert.equal(blocking.isError, true, blocking.text)
      assert.match(blocking.text, /no user-questions answerer/i)

      const ptcImmediate = await call(ptc, 'ask_user_question', { questions: [{ id: 'ptc-immediate', question: 'Choose a value' }] })
      assert.equal(ptcImmediate.isError, false, ptcImmediate.text)
      assert.match(ptcImmediate.text, /"pending":true/)

      for (const malformed of [
        { questions: [{ id: 'missing-question' }] },
        { questions: [{ id: 'bad-option', question: 'Pick', options: [{}] }] },
        { questions: [] },
      ]) {
        const rejected = await call(direct, 'ask_user_question', malformed)
        assert.equal(rejected.isError, true, rejected.text)
        assert.doesNotMatch(rejected.text, /pending/)
      }
    }
    const result = await call(direct, 'ask_user_question', { questions: [question], timeout: 1 })
    assert.equal(result.isError, false, result.text)
    const value = JSON.parse(result.text)
    assert.equal(value.pending, true)
    assert.equal(typeof value.callId, 'string')
    const ptcResult = await call(ptc, 'ask_user_question', {
      questions: [{ id: 'ptc-choice', question: 'Choose a value' }],
      timeout: 1,
    })
    assert.equal(ptcResult.isError, false, ptcResult.text)
    assert.match(ptcResult.text, /"pending":true/)
    console.log('dsh-async-ask host probe passed')
  }
} finally {
  for (const handle of handles.reverse()) await handle.dispose()
  await ctx.fiber.dispose()
}
