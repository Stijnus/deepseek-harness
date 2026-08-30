/** MCP tool-catalog admission and execution policy resolution. @module */

import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'

/** Optional raw-name selection, catalog bounds, and parallel-call declarations. */
export interface ToolPolicyConfig {
  /** Register only these raw MCP tool names; omission considers every advertised tool. */
  allow?: string[]
  /** Do not register these raw MCP tool names. */
  deny?: string[]
  /** Raw MCP tool names whose calls may overlap with parallel-safe sibling calls. */
  parallelSafe?: string[]
  /** Maximum selected and supported tools in one synchronized generation. */
  maxTools?: number
  /** Maximum UTF-8 bytes in the selected tools' complete model-facing schema array. */
  maxSchemaBytes?: number
  /** Maximum `tools/list` pages drained by one synchronization. */
  maxListPages?: number
}

/** Defaults shared by the Config schema and direct-construction validation. */
export const TOOL_POLICY_DEFAULTS = Object.freeze({
  maxTools: 64,
  maxSchemaBytes: 32 * 1024,
  maxListPages: 32,
})

/** Fully resolved tool policy captured at plugin load. */
export interface ResolvedToolPolicy {
  readonly allow?: ReadonlySet<string>
  readonly deny: ReadonlySet<string>
  readonly parallelSafe: ReadonlySet<string>
  readonly maxTools: number
  readonly maxSchemaBytes: number
  readonly maxListPages: number
}

/** Resolve and validate one raw-name list without accepting empty or duplicate entries. */
function resolveNames(value: string[] | undefined, path: string): ReadonlySet<string> | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw new Error(`${path} must be an array of non-empty strings`)
  const names = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.length === 0) {
      throw new Error(`${path} must contain only non-empty strings`)
    }
    if (names.has(entry)) throw new Error(`${path} contains duplicate tool name ${JSON.stringify(entry)}`)
    names.add(entry)
  }
  return names
}

/** Resolve one positive-integer catalog bound. */
function resolvePositiveInteger(value: number | undefined, fallback: number, path: string): number {
  const resolved = value ?? fallback
  if (!Number.isSafeInteger(resolved) || resolved < 1) {
    throw new Error(`${path} must be a positive safe integer`)
  }
  return resolved
}

/**
 * Resolve raw tool-policy input into read-only lookup sets and explicit bounds.
 * @param config - raw tool policy; omission uses bounded pass-through defaults.
 * @param path - diagnostic prefix naming the configuration location.
 * @returns frozen policy object used by every catalog synchronization.
 */
export function resolveToolPolicy(config: ToolPolicyConfig | undefined, path: string): ResolvedToolPolicy {
  if (config !== undefined) {
    const known = new Set(['allow', 'deny', 'parallelSafe', 'maxTools', 'maxSchemaBytes', 'maxListPages'])
    for (const key of Object.keys(config)) {
      if (!known.has(key)) throw new Error(`${path}.${key} is not a tool policy option`)
    }
  }
  const allow = resolveNames(config?.allow, `${path}.allow`)
  const deny = resolveNames(config?.deny, `${path}.deny`) ?? new Set<string>()
  const parallelSafe = resolveNames(config?.parallelSafe, `${path}.parallelSafe`) ?? new Set<string>()
  for (const name of deny) {
    if (allow?.has(name)) throw new Error(`${path} cannot both allow and deny tool ${JSON.stringify(name)}`)
  }
  for (const name of parallelSafe) {
    if (deny.has(name)) throw new Error(`${path}.parallelSafe cannot name denied tool ${JSON.stringify(name)}`)
    if (allow !== undefined && !allow.has(name)) {
      throw new Error(`${path}.parallelSafe cannot name tool ${JSON.stringify(name)} outside the allow list`)
    }
  }
  return Object.freeze({
    ...allow === undefined ? {} : { allow },
    deny,
    parallelSafe,
    maxTools: resolvePositiveInteger(config?.maxTools, TOOL_POLICY_DEFAULTS.maxTools, `${path}.maxTools`),
    maxSchemaBytes: resolvePositiveInteger(
      config?.maxSchemaBytes,
      TOOL_POLICY_DEFAULTS.maxSchemaBytes,
      `${path}.maxSchemaBytes`,
    ),
    maxListPages: resolvePositiveInteger(
      config?.maxListPages,
      TOOL_POLICY_DEFAULTS.maxListPages,
      `${path}.maxListPages`,
    ),
  })
}

/**
 * Validate the per-request MCP timeout for schema and programmatic callers.
 * @param value - configured timeout in milliseconds.
 * @param path - diagnostic path for invalid values.
 * @returns the accepted positive integer timeout.
 */
export function resolveToolCallTimeoutMs(value: number, path: string): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_TIMER_DELAY_MS) {
    throw new Error(`${path} must be a positive safe integer no greater than ${MAX_TIMER_DELAY_MS}`)
  }
  return value
}
