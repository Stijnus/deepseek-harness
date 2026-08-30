/**
 * REAL-composition coverage for @deepseek-ai/dsh-mcp-client: a test-only
 * cordis.yml booted through the actual Loader. The unit and protocol suites
 * call `apply` with hand-built contexts or programmatic Config objects, which
 * never exercises the user-facing configuration surface — YAML rows parsed by
 * Schemastery, including the `toolPolicy` block. This file boots the real
 * fixture MCP server over stdio from cordis.yml rows and asserts model-visible
 * catalog membership, per the package REAL-composition testing policy.
 */

import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as mcpClient from '@deepseek-ai/dsh-mcp-client/src/index.ts'

const testToolSignal = new AbortController().signal
const fixtureServerPath = fileURLToPath(new URL('./fixture-server.ts', import.meta.url))
// The fixture server resolves the MCP SDK through the package's node_modules.
const packageDir = fileURLToPath(new URL('..', import.meta.url))

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

/** cordis.yml rows: the harness pair mcp-client injects, then the mcp row. */
function compositionRows(mcpConfig: string[]): string[] {
  return [
    '- id: system-prompt',
    "  name: '@deepseek-ai/dsh-system-prompt'",
    '- id: tools',
    "  name: '@deepseek-ai/dsh-tools'",
    '- id: mcp-fixture',
    "  name: '@deepseek-ai/dsh-mcp-client'",
    '  config:',
    '    serverName: fixture',
    '    transport: stdio',
    `    command: ${JSON.stringify(process.execPath)}`,
    `    args: [${JSON.stringify(fixtureServerPath)}]`,
    `    cwd: ${JSON.stringify(packageDir)}`,
    '    toolCallTimeoutMs: 15000',
    ...mcpConfig,
    '',
  ]
}

/**
 * Write the given cordis.yml rows and return a Loader-mounted app context.
 * The caller owns `loader.await()` and disposal.
 */
async function mountLoader(rows: string[]): Promise<Context> {
  root = await mkdtemp(join(tmpdir(), 'dsh-mcp-client-loader-'))
  await writeFile(join(root, 'cordis.yml'), rows.join('\n'))

  const ctx = new Context()
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  ctx.loader.internal = {
    version: 'v2',
    async import(specifier: string) {
      if (specifier === '@deepseek-ai/dsh-system-prompt') return SystemPrompt
      if (specifier === '@deepseek-ai/dsh-tools') return ToolRuntime
      if (specifier === '@deepseek-ai/dsh-mcp-client') return mcpClient
      throw new Error(`unexpected Loader import: ${specifier}`)
    },
  } as unknown as NonNullable<typeof ctx.loader.internal>
  await ctx.loader.create({
    name: 'cordis:include',
    config: { path: pathToFileURL(join(root, 'cordis.yml')).href },
  })
  return ctx
}

describe('dsh-mcp-client through a real Loader composition', () => {
  it('boots cordis.yml and registers the allowlisted, parallel-safe catalog from the real server', async () => {
    const ctx = await mountLoader(compositionRows([
      '    toolPolicy:',
      '      allow:',
      '        - add',
      '        - greet',
      '      parallelSafe:',
      '        - greet',
      '      maxTools: 10',
    ]))
    await ctx.loader.await()
    context = ctx
    expect(ctx.tools.get('mcp__fixture__add')).toBeDefined()
    expect(ctx.tools.get('mcp__fixture__greet')).toBeDefined()
    // The allowlist excludes the fixture's remaining tools from the model list.
    expect(ctx.tools.get('mcp__fixture__fail')).toBeUndefined()
    expect(ctx.tools.get('mcp__fixture__image')).toBeUndefined()

    // parallelSafe reaches the scheduler through the real registration.
    expect(ctx.tools.executionMode({
      signal: testToolSignal,
      callId: ToolCallId('loader-greet-mode'),
      name: 'mcp__fixture__greet',
      arguments: {},
    })).toEqual({ kind: 'parallel' })
    expect(ctx.tools.executionMode({
      signal: testToolSignal,
      callId: ToolCallId('loader-add-mode'),
      name: 'mcp__fixture__add',
      arguments: {},
    })).toEqual({ kind: 'exclusive' })

    const result = await ctx.tools.execute({
      signal: testToolSignal,
      callId: ToolCallId('loader-add-result'),
      name: 'mcp__fixture__add',
      arguments: { a: 2, b: 3 },
    })
    expect(JSON.stringify(result)).toContain('5')
  }, 30_000)

  it('rejects activation through the Loader when the allowlist names an unadvertised tool', async () => {
    // failOnStartupError makes the mcp-client fiber throw during entry
    // application, so the Loader rejects at create time — assert on the
    // mountLoader call itself rather than a later loader.await().
    await expect(mountLoader(compositionRows([
      '    failOnStartupError: true',
      '    toolPolicy:',
      '      allow:',
      '        - ghost',
    ]))).rejects.toThrow(/mcp-client\(fixture\): initial connection or tool synchronization failed/)
  }, 30_000)
})
