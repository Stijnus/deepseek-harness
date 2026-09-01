import { describe, expect, it } from 'vitest'
import type { SecureSyncStorage } from '../src/keyring.ts'
import { SupabaseKeyringStorage } from '../src/keyring.ts'

class MemoryStorage implements SecureSyncStorage {
  readonly values = new Map<string, string>()
  get(key: string): Promise<string | undefined> {
    return Promise.resolve(this.values.get(key))
  }
  set(key: string, value: string): Promise<void> {
    this.values.set(key, value)
    return Promise.resolve()
  }
  delete(key: string): Promise<void> {
    this.values.delete(key)
    return Promise.resolve()
  }
  assertAvailable(): Promise<void> {
    return Promise.resolve()
  }
}

describe('Supabase keyring storage', () => {
  it('keeps auth state behind a dedicated secure-storage namespace', async () => {
    const secure = new MemoryStorage()
    const storage = new SupabaseKeyringStorage(secure)
    await storage.setItem('session', 'refresh-state')
    expect(secure.values.get('auth:session')).toBe('refresh-state')
    expect(await storage.getItem('session')).toBe('refresh-state')
    await storage.removeItem('session')
    expect(await storage.getItem('session')).toBeNull()
  })
})
