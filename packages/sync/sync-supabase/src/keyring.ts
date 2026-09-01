/** OS credential-vault adapter. There is intentionally no filesystem fallback. */
import { randomUUID } from 'node:crypto'
import { AsyncEntry } from '@napi-rs/keyring'

/** Minimal secure storage used by Supabase Auth and device key material. */
export interface SecureSyncStorage {
  get(key: string): Promise<string | undefined>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
  assertAvailable(): Promise<void>
}

/** Keychain/Windows Credential Manager/Secret Service implementation. */
export class OsKeyringSyncStorage implements SecureSyncStorage {
  constructor(private readonly service = 'deepseek-harness-sync') {}

  private entry(key: string): AsyncEntry {
    return new AsyncEntry(this.service, key)
  }

  async get(key: string): Promise<string | undefined> {
    try {
      return (await this.entry(key).getPassword()) ?? undefined
    } catch (error) {
      throw new Error('secure sync storage is unavailable or locked', { cause: error })
    }
  }

  async set(key: string, value: string): Promise<void> {
    try {
      await this.entry(key).setPassword(value)
    } catch (error) {
      throw new Error('secure sync storage is unavailable or locked', { cause: error })
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.entry(key).deleteCredential()
    } catch (error) {
      throw new Error('secure sync storage is unavailable or locked', { cause: error })
    }
  }

  async assertAvailable(): Promise<void> {
    const key = `availability-${randomUUID()}`
    const marker = randomUUID()
    try {
      await this.set(key, marker)
      if ((await this.get(key)) !== marker) throw new Error('secure storage verification failed')
    } finally {
      try {
        await this.delete(key)
      } catch {
        /* the original availability error is more useful */
      }
    }
  }
}

/** Supabase Auth storage backed by the same OS vault. */
export class SupabaseKeyringStorage {
  constructor(private readonly storage: SecureSyncStorage) {}
  /** Read one Supabase Auth value.
   * @param key - Supabase storage key.
   * @returns stored value or null.
   */
  getItem(key: string): Promise<string | null> {
    return this.storage.get(`auth:${key}`).then(value => value ?? null)
  }
  /** Store one Supabase Auth value.
   * @param key - Supabase storage key.
   * @param value - opaque Auth state.
   */
  setItem(key: string, value: string): Promise<void> {
    return this.storage.set(`auth:${key}`, value)
  }
  /** Remove one Supabase Auth value.
   * @param key - Supabase storage key.
   */
  removeItem(key: string): Promise<void> {
    return this.storage.delete(`auth:${key}`)
  }
}
