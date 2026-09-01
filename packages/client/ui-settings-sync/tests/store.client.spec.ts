// @vitest-environment jsdom
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SyncStatus } from '@deepseek-ai/dsh-sync'
import { SyncPageStore } from '../src/client/store.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function ok<T>(value: T) {
  return Promise.resolve({ ok: true as const, value })
}

const signedOut: SyncStatus = {
  available: true,
  configured: true,
  authenticated: false,
  state: 'signed-out',
  conflicts: 0,
  restartRequired: false,
}

const signedIn: SyncStatus = {
  available: true,
  configured: true,
  authenticated: true,
  account: { id: 'user-1', email: 'person@example.com' },
  device: {
    id: 'device-1',
    name: 'test-device',
    platform: 'darwin',
    status: 'active',
    createdAt: '2026-09-01T00:00:00Z',
    current: true,
  },
  state: 'idle',
  conflicts: 0,
  restartRequired: false,
}

describe('SyncPageStore login', () => {
  it('opens the popup during the click and refreshes after the asynchronous callback', async () => {
    vi.useFakeTimers()
    const replace = vi.fn()
    const close = vi.fn()
    const popup = { opener: window, location: { replace }, close } as unknown as Window
    vi.spyOn(window, 'open').mockReturnValue(popup)
    let status = signedOut
    const remote = {
      sync: {
        loginGitHub: vi.fn(() => ok({
          authorizationUrl: 'https://example.supabase.co/auth/v1/authorize',
          awaitingMagicLink: false,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        })),
        status: vi.fn(() => ok(status)),
        devices: vi.fn(() => ok([])),
        restorePlan: vi.fn(() => ok(undefined)),
      },
    }
    const store = new SyncPageStore({ remote } as unknown as Context)

    await store.loginGitHub()
    expect(window.open).toHaveBeenCalledWith('about:blank', '_blank')
    expect(replace).toHaveBeenCalledWith('https://example.supabase.co/auth/v1/authorize')
    expect(popup.opener).toBeNull()

    status = signedIn
    await vi.advanceTimersByTimeAsync(1_000)
    expect(store.source.getSnapshot().status).toEqual(signedIn)
    expect(remote.sync.devices).toHaveBeenCalledOnce()
    store.dispose()
  })
})
