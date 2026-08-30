import { describe, expect, it } from 'vitest'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import {
  resolveToolCallTimeoutMs,
  resolveToolPolicy,
  TOOL_POLICY_DEFAULTS,
} from '@deepseek-ai/dsh-mcp-client/src/policy.ts'

describe('resolveToolPolicy', () => {
  it('resolves bounded defaults', () => {
    const policy = resolveToolPolicy(undefined, 'toolPolicy')

    expect(policy).toEqual({
      deny: new Set(),
      parallelSafe: new Set(),
      ...TOOL_POLICY_DEFAULTS,
    })
    expect(Object.isFrozen(policy)).toBe(true)
  })

  it('resolves explicit raw-name sets and bounds', () => {
    const policy = resolveToolPolicy({
      allow: ['read', 'search'],
      deny: ['delete'],
      parallelSafe: ['read'],
      maxTools: 2,
      maxSchemaBytes: 1024,
      maxListPages: 3,
    }, 'toolPolicy')

    expect(policy).toEqual({
      allow: new Set(['read', 'search']),
      deny: new Set(['delete']),
      parallelSafe: new Set(['read']),
      maxTools: 2,
      maxSchemaBytes: 1024,
      maxListPages: 3,
    })
  })

  it('rejects unknown options and malformed raw-name lists', () => {
    expect(() => resolveToolPolicy({ typo: true } as never, 'toolPolicy'))
      .toThrow('toolPolicy.typo is not a tool policy option')
    expect(() => resolveToolPolicy({ allow: 'read' } as never, 'toolPolicy'))
      .toThrow('toolPolicy.allow must be an array')
    expect(() => resolveToolPolicy({ allow: [''] }, 'toolPolicy'))
      .toThrow('toolPolicy.allow must contain only non-empty strings')
    expect(() => resolveToolPolicy({ allow: ['read', 'read'] }, 'toolPolicy'))
      .toThrow('toolPolicy.allow contains duplicate tool name "read"')
  })

  it('rejects conflicting selection and concurrency declarations', () => {
    expect(() => resolveToolPolicy({ allow: ['read'], deny: ['read'] }, 'toolPolicy'))
      .toThrow('cannot both allow and deny tool "read"')
    expect(() => resolveToolPolicy({ deny: ['write'], parallelSafe: ['write'] }, 'toolPolicy'))
      .toThrow('parallelSafe cannot name denied tool "write"')
    expect(() => resolveToolPolicy({ allow: ['read'], parallelSafe: ['search'] }, 'toolPolicy'))
      .toThrow('parallelSafe cannot name tool "search" outside the allow list')
  })

  it.each([
    ['maxTools', 0],
    ['maxSchemaBytes', 1.5],
    ['maxListPages', Number.MAX_SAFE_INTEGER + 1],
  ] as const)('rejects invalid %s bounds', (name, value) => {
    expect(() => resolveToolPolicy({ [name]: value }, 'toolPolicy'))
      .toThrow(`toolPolicy.${name} must be a positive safe integer`)
  })
})

describe('resolveToolCallTimeoutMs', () => {
  it('accepts a bounded positive integer', () => {
    expect(resolveToolCallTimeoutMs(60_000, 'timeout')).toBe(60_000)
  })

  it.each([0, 1.5, MAX_TIMER_DELAY_MS + 1])('rejects invalid timeout %s', (value) => {
    expect(() => resolveToolCallTimeoutMs(value, 'timeout'))
      .toThrow(`timeout must be a positive safe integer no greater than ${MAX_TIMER_DELAY_MS}`)
  })
})
