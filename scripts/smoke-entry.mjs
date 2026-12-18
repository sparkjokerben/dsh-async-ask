#!/usr/bin/env node
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const packageDir = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const problems = []

async function readText(name) {
  try {
    return await readFile(join(packageDir, name), 'utf8')
  } catch (error) {
    problems.push(`${name} is missing or unreadable: ${error.message}`)
    return undefined
  }
}

let manifest = {}
try {
  manifest = JSON.parse((await readText('package.json')) ?? '{}')
} catch (error) {
  problems.push(`package.json is invalid: ${error.message}`)
}

if (manifest.name !== '@gooftoken/dsh-async-ask') problems.push(`unexpected package name: ${String(manifest.name)}`)
if (!/^\d+\.\d+\.\d+/.test(manifest.version)) problems.push(`unexpected version: ${String(manifest.version)}`)
if (manifest.license !== 'Apache-2.0') problems.push('license must be Apache-2.0')
if (manifest.dsh?.bundle?.patch !== './cordis.patch.yml') problems.push('dsh.bundle.patch must be "./cordis.patch.yml"')
if (manifest.icon !== './assets/icon.svg' || manifest.exports?.['./icon'] !== './assets/icon.svg') problems.push('icon must point at assets/icon.svg')

const entry = await readText('src/index.js')
if (entry !== undefined) {
  const plugin = await import(pathToFileURL(join(packageDir, 'src/index.js')).href)
  if (typeof plugin.apply !== 'function') problems.push('apply must be exported')
  if (plugin.name !== 'dsh-async-ask') problems.push(`unexpected plugin name: ${String(plugin.name)}`)
  if (!Array.isArray(plugin.inject) || !plugin.inject.includes('tools') || !plugin.inject.includes('agents') || !plugin.inject.includes('userQuestions')) {
    problems.push('inject must include tools, agents and userQuestions')
  }
}

const releaseWorkflow = await readText('.github/workflows/release.yml')
if (releaseWorkflow !== undefined) {
  if (!releaseWorkflow.includes('id-token: write')) problems.push('.github/workflows/release.yml must enable GitHub OIDC')
  if (!releaseWorkflow.includes('npm run test:run') || !releaseWorkflow.includes('npm run test:dist')) {
    problems.push('.github/workflows/release.yml must run package tests and distribution smoke')
  }
  if (!releaseWorkflow.includes('@gooftoken/dsh-async-ask') || !releaseWorkflow.includes('npm publish --access public')) {
    problems.push('.github/workflows/release.yml must publish this package publicly')
  }
}

for (const locale of ['en', 'zh']) {
  const name = `locale/${locale}.json`
  const text = await readText(name)
  if (text === undefined) continue
  try {
    const meta = JSON.parse(text).meta ?? {}
    if (typeof meta.title !== 'string' || meta.title.trim() === '') problems.push(`${name}: meta.title must be non-empty`)
    if (typeof meta.description !== 'string' || meta.description.trim() === '') problems.push(`${name}: meta.description must be non-empty`)
    if (meta.detail !== undefined) problems.push(`${name}: meta.detail is not used without a verified feature image`)
  } catch (error) {
    problems.push(`${name} is invalid: ${error.message}`)
  }
}

try {
  const icon = await stat(join(packageDir, 'assets/icon.svg'))
  if (icon.size > 256 * 1024) problems.push(`assets/icon.svg is too large: ${icon.size} bytes`)
} catch (error) {
  problems.push(`assets/icon.svg is missing or unreadable: ${error.message}`)
}

if (problems.length > 0) {
  console.error(`dsh-async-ask dist failed:\n- ${problems.join('\n- ')}`)
  process.exit(1)
}
console.log('dsh-async-ask dist OK')
