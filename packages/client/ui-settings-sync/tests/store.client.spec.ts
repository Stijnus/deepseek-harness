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

function fail(message: string) {
  return Promise.resolve({ ok: false as const, error: new Error(message) })
}

function remote(status: SyncStatus = signedIn) {
  return {
    sync: {
      status: vi.fn(() => ok(status)),
      devices: vi.fn(() => ok([])),
      restorePlan: vi.fn(() => ok(undefined)),
      loginGitHub: vi.fn(() => ok({ authorizationUrl: 'https://example.test/login', expiresAt: new Date(Date.now() + 60_000).toISOString() })),
      loginEmail: vi.fn(() => ok({ awaitingMagicLink: true, expiresAt: new Date(Date.now() + 60_000).toISOString() })),
      syncNow: vi.fn(() => ok({ status })),
      push: vi.fn(() => ok({ status })),
      pull: vi.fn(() => ok({ status })),
      logout: vi.fn(() => ok(undefined)),
      approveDevice: vi.fn(() => ok(undefined)),
      revokeDevice: vi.fn(() => ok(undefined)),
      deleteCloudData: vi.fn(() => ok(undefined)),
      applyRestore: vi.fn(() => ok({ status })),
    },
  }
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

  it('falls back to same-window navigation when popups are blocked', async () => {
    vi.useFakeTimers()
    const assign = vi.fn()
    vi.stubGlobal('window', { open: () => null, location: { assign } })
    const face = remote(signedOut)
    const store = new SyncPageStore({ remote: face } as unknown as Context)
    await store.loginGitHub()
    expect(assign).toHaveBeenCalledWith('https://example.test/login')
    store.dispose()
    vi.unstubAllGlobals()
  })

  it('closes its popup and reports malformed login responses', async () => {
    const close = vi.fn()
    vi.spyOn(window, 'open').mockReturnValue({ opener: window, close } as unknown as Window)
    const face = remote(signedOut)
    face.sync.loginGitHub = vi.fn(() => ok({ authorizationUrl: undefined, expiresAt: new Date().toISOString() })) as never
    const store = new SyncPageStore({ remote: face } as unknown as Context)
    await store.loginGitHub()
    expect(close).toHaveBeenCalledOnce()
    expect(store.source.getSnapshot().error).toBe('GitHub login returned no authorization URL')
  })

  it('loads signed-out state without requesting protected resources and reports failures', async () => {
    const face = remote(signedOut)
    const store = new SyncPageStore({ remote: face } as unknown as Context)
    const listener = vi.fn()
    const unsubscribe = store.source.subscribe(listener)
    await store.load()
    expect(face.sync.devices).not.toHaveBeenCalled()
    face.sync.status.mockImplementationOnce(() => fail('offline') as never)
    await store.load()
    expect(store.source.getSnapshot().error).toBe('offline')
    expect(listener).toHaveBeenCalledTimes(2)
    unsubscribe()
    await store.load()
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('runs every account action, reloads state, and clears busy state', async () => {
    const face = remote()
    const store = new SyncPageStore({ remote: face } as unknown as Context)
    await store.loginEmail('owner@example.test')
    await store.syncNow()
    await store.push()
    await store.pull()
    await store.approve('pending')
    await store.revoke('old')
    await store.deleteCloud()
    await store.apply({ revision: 1, pluginIds: [], credentialKeys: [], allowLifecycleScriptsFor: [], conflictResolutions: {} })
    await store.logout()
    expect(face.sync.loginEmail).toHaveBeenCalledWith('owner@example.test')
    expect(face.sync.approveDevice).toHaveBeenCalledWith('pending')
    expect(face.sync.revokeDevice).toHaveBeenCalledWith('old')
    expect(face.sync.deleteCloudData).toHaveBeenCalledWith(true)
    expect(store.source.getSnapshot().busy).toBe(false)
  })

  it('keeps polling during login until expiry and handles an inactive device', async () => {
    vi.useFakeTimers()
    const face = remote(signedOut)
    const store = new SyncPageStore({ remote: face } as unknown as Context)
    await store.loginEmail('owner@example.test')
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(face.sync.status).toHaveBeenCalledTimes(3)
    expect(face.sync.devices).not.toHaveBeenCalled()
    store.dispose()

    face.sync.status.mockImplementation(() => ok({ ...signedIn, device: { ...signedIn.device!, status: 'pending' } }))
    await store.load()
    expect(face.sync.devices).not.toHaveBeenCalled()
  })

  it('contains rejected Remote results and non-Error failures', async () => {
    const face = remote()
    face.sync.push.mockImplementationOnce(() => fail('push rejected') as never)
    const store = new SyncPageStore({ remote: face } as unknown as Context)
    await store.push()
    expect(store.source.getSnapshot()).toMatchObject({ busy: false, error: 'push rejected' })
    face.sync.status.mockImplementationOnce(() => Promise.resolve({ ok: false, error: 'network down' } as never))
    await store.load()
    expect(store.source.getSnapshot().error).toBe('network down')
    face.sync.push.mockImplementationOnce(() => Promise.resolve({ ok: false, error: 'plain failure' } as never))
    await store.push()
    expect(store.source.getSnapshot().error).toBe('plain failure')
  })
})

describe('SyncPageStore response ordering', () => {
  it('does not let a pre-logout read restore signed-in state', async () => {
    const face = remote()
    const delayed = Promise.withResolvers<Awaited<ReturnType<typeof face.sync.status>>>()
    face.sync.status.mockReturnValueOnce(delayed.promise)
    const store = new SyncPageStore({ remote: face } as unknown as Context)
    const loading = store.load()
    face.sync.status.mockImplementation(() => ok(signedOut))
    await store.logout()
    delayed.resolve({ ok: true, value: signedIn })
    await loading
    expect(store.source.getSnapshot().status).toEqual(signedOut)
    expect(face.sync.devices).not.toHaveBeenCalled()
    store.dispose()
  })

  it('keeps fresh account status and review data when listing devices fails', async () => {
    const face = remote()
    face.sync.devices.mockImplementation(() => fail('device list unavailable') as never)
    const store = new SyncPageStore({ remote: face } as unknown as Context)
    await store.load()
    expect(store.source.getSnapshot()).toMatchObject({ status: signedIn, error: 'device list unavailable' })
    expect(face.sync.restorePlan).toHaveBeenCalledOnce()
    store.dispose()
  })

  it('ignores duplicate mutations while the first action is pending', async () => {
    const face = remote()
    const delayed = Promise.withResolvers<Awaited<ReturnType<typeof face.sync.push>>>()
    face.sync.push.mockReturnValueOnce(delayed.promise)
    const store = new SyncPageStore({ remote: face } as unknown as Context)
    const pushing = store.push()
    await store.deleteCloud()
    await store.load()
    expect(face.sync.deleteCloudData).not.toHaveBeenCalled()
    expect(face.sync.status).not.toHaveBeenCalled()
    expect(store.source.getSnapshot().busy).toBe(true)
    delayed.resolve({ ok: true, value: { status: signedIn } })
    await pushing
    expect(store.source.getSnapshot().busy).toBe(false)
    store.dispose()
  })

  it('does not restart login polling or notify after disposal during a refresh', async () => {
    vi.useFakeTimers()
    const face = remote(signedOut)
    const store = new SyncPageStore({ remote: face } as unknown as Context)
    await store.loginEmail(' person@example.com ')
    expect(face.sync.loginEmail).toHaveBeenCalledWith('person@example.com')
    expect(store.source.getSnapshot().loginPending).toBe('email')
    const delayed = Promise.withResolvers<Awaited<ReturnType<typeof face.sync.status>>>()
    face.sync.status.mockReturnValueOnce(delayed.promise)
    await vi.advanceTimersByTimeAsync(1_000)
    const listener = vi.fn()
    store.source.subscribe(listener)
    store.dispose()
    delayed.resolve({ ok: true, value: signedOut })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(face.sync.status).toHaveBeenCalledTimes(2)
    expect(listener).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
