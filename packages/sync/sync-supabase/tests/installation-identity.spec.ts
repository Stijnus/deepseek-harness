import { describe, expect, it } from 'vitest'
import { loadDeviceIdentity } from '../src/installation-identity.ts'
import type { SecureSyncStorage } from '../src/keyring.ts'

class MemoryStorage implements SecureSyncStorage {
  readonly values = new Map<string, string>()
  get(key: string): Promise<string | undefined> { return Promise.resolve(this.values.get(key)) }
  set(key: string, value: string): Promise<void> { this.values.set(key, value); return Promise.resolve() }
  delete(key: string): Promise<void> { this.values.delete(key); return Promise.resolve() }
  assertAvailable(): Promise<void> { return Promise.resolve() }
}

describe('durable sync installation identity', () => {
  it('reuses one installation and proof across provider restarts', async () => {
    const storage = new MemoryStorage()
    const first = await loadDeviceIdentity(storage)
    const restarted = await loadDeviceIdentity(storage)

    expect(restarted).toEqual(first)
    expect(first.installationId).toMatch(/^[0-9a-f-]{36}$/)
    expect(first.reauthToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(first.reauthVerifier).toMatch(/^[0-9a-f]{64}$/)
    expect(first.reauthVerifier).not.toContain(first.reauthToken)
  })

  it('creates a different proof for a different operating-system vault', async () => {
    const first = await loadDeviceIdentity(new MemoryStorage())
    const second = await loadDeviceIdentity(new MemoryStorage())

    expect(second.installationId).not.toBe(first.installationId)
    expect(second.reauthToken).not.toBe(first.reauthToken)
    expect(second.reauthVerifier).not.toBe(first.reauthVerifier)
  })
})
