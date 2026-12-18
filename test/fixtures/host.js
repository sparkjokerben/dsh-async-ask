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
} else if (process.env.ASYNC_REPLACE_NATIVE === 'false') {
  configuredAsyncPatch = configuredAsyncPatch.replace('config:\n        hostAnchor:', 'config:\n        replaceNative: false\n        hostAnchor:')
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
  const { results } = await ctx.tools.execute({
    agent, toolStep, signal: AbortSignal.timeout(15_000),
    calls: [{ type: 'tool-call', id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }],
  })
  const { result } = results[0]
  return { ...result, text: result.content.map(part => part.text).join('') }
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
    const defaultResult = await call(direct, 'ask_user_question', {
      questions: [{ id: 'choice', question: 'Choose a value', options: [{ label: 'one' }] }],
    })
    if (process.env.ASYNC_REPLACE_NATIVE === 'false') {
      assert.equal(defaultResult.isError, true, defaultResult.text)
      assert.match(defaultResult.text, /no user-questions answerer/i)
    } else {
      assert.equal(defaultResult.isError, false, defaultResult.text)
    }
    const result = await call(direct, 'ask_user_question', {
      questions: [{ id: 'choice', question: 'Choose a value', options: [{ label: 'one' }] }],
      timeout: 1,
    })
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
    if (process.env.ASYNC_REPLACE_NATIVE === 'false') {
      assert.match(directTool.parameters.properties.timeout.description, /default -1/)
    }
    console.log('dsh-async-ask host probe passed')
  }
} finally {
  for (const handle of handles.reverse()) await handle.dispose()
  await ctx.fiber.dispose()
}
