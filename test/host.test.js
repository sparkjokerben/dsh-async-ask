import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempDisposableSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const host = process.env.DSH_INSTALL_DIR && resolve(process.env.DSH_INSTALL_DIR)
const required = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).engines.dsh
const installed = host && existsSync(join(host, 'package.json')) && JSON.parse(readFileSync(join(host, 'package.json')))
const compatible = installed?.name === '@deepseek-ai/dsh'
  && createRequire(join(host, 'package.json'))('semver').satisfies(installed.version, required, { includePrerelease: true })

function runProbe(extraEnv = {}) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'dsh-async-ask-host-'))
  try {
    const cwd = realpathSync(dir.path)
    const fixture = fileURLToPath(new URL('./fixtures/host.js', import.meta.url))
    const probe = spawnSync(process.execPath, [fixture], {
      cwd,
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        PATH: process.env.PATH,
        HOME: cwd,
        USERPROFILE: cwd,
        DSH_HOME: join(cwd, 'dsh'),
        DSH_INSTALL_DIR: host,
        DSH_TELEMETRY_DISABLED: '1',
        ...extraEnv,
      },
    })
    if (probe.error) throw probe.error
    return `${probe.stdout}\n${probe.stderr}`
  } finally {
    dir.remove()
  }
}

test('DSH Host installs timed questions only for root Agents', { skip: compatible ? false : `Set DSH_INSTALL_DIR to a @deepseek-ai/dsh installation matching ${required}` }, () => {
  const output = runProbe()
  assert.match(output, /dsh-async-ask host probe passed/, output)
})

test('defaultTimeoutSeconds -1 keeps synchronous defaults and allows explicit timeout', { skip: compatible ? false : `Set DSH_INSTALL_DIR to a @deepseek-ai/dsh installation matching ${required}` }, () => {
  const output = runProbe({ ASYNC_DEFAULT_TIMEOUT: '-1' })
  assert.match(output, /dsh-async-ask host probe passed/, output)
})

test('disabled configuration leaves the native schema untouched', { skip: compatible ? false : `Set DSH_INSTALL_DIR to a @deepseek-ai/dsh installation matching ${required}` }, () => {
  const output = runProbe({ ASYNC_ENABLED: 'false' })
  assert.match(output, /dsh-async-ask disabled probe passed/, output)
})
