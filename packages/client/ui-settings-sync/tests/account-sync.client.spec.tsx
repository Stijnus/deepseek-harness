// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountSyncSection, type AccountSyncProps } from '../src/client/AccountSyncSection.tsx'
import { en, type SyncLocaleKey } from '../src/client/locales.ts'
import type { SyncPageSnapshot, SyncPageStore } from '../src/client/store.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const device = { id: 'current', name: 'Current', platform: 'darwin', status: 'active' as const, createdAt: '2026-01-01T00:00:00Z', current: true }

const t = ((key: SyncLocaleKey): string => en[key]) as AccountSyncProps['t']

describe('AccountSyncSection', () => {
  it('presents GitHub as the primary sign-in and keeps email as a fallback', () => {
    const loginGitHub = vi.fn(() => Promise.resolve())
    const loginEmail = vi.fn(() => Promise.resolve())
    const controller = { loginGitHub, loginEmail } as unknown as SyncPageStore
    const snapshot: SyncPageSnapshot = {
      busy: false,
      error: undefined,
      devices: [],
      plan: undefined,
      status: {
        available: true,
        configured: true,
        authenticated: false,
        state: 'signed-out',
        conflicts: 0,
        restartRequired: false,
      },
    }
    render(
      <AccountSyncSection
        {...({
          t,
          controller,
          useSnapshot: (selector: (value: SyncPageSnapshot) => unknown) => selector(snapshot),
        } as unknown as AccountSyncProps)}
      />,
    )

    expect(screen.getByText(en.privateByDesign)).toBeTruthy()
    expect(screen.getByText(en.encryptedTitle)).toBeTruthy()
    expect(screen.getByText(en.githubNote)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.github }))
    expect(loginGitHub).toHaveBeenCalledOnce()

    fireEvent.change(screen.getByLabelText(en.email), { target: { value: 'person@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: en.magic }))
    expect(loginEmail).toHaveBeenCalledWith('person@example.com')
  })

  it('shows only restore metadata and forwards separate code, script, secret, and conflict approvals', () => {
    const apply = vi.fn(() => Promise.resolve())
    const controller = { apply } as unknown as SyncPageStore
    let snapshot: SyncPageSnapshot = {
      busy: false,
      error: undefined,
      devices: [],
      status: {
        available: true,
        configured: true,
        authenticated: true,
        device,
        state: 'idle',
        conflicts: 1,
        restartRequired: true,
      },
      plan: {
        revision: 7,
        harmlessFiles: [],
        plugins: [
          {
            profileId: 'web',
            changedFiles: ['profiles/web/package.json'],
            requiresScripts: true,
            plugin: {
              name: '@private/reviewed',
              enabled: true,
              source: {
                kind: 'registry',
                package: '@private/reviewed',
                version: '1.2.3',
                integrity: 'sha512-reviewed',
              },
              lifecycleScripts: { postinstall: 'build.js' },
            },
          },
        ],
        credentials: [
          { key: 'llm:deepseek', kind: 'api-key', sourceDeviceId: 'other-device', updatedAt: '2026-08-31T00:00:00Z' },
        ],
        conflicts: [
          {
            id: 'skills:demo',
            category: 'skills',
            key: 'demo/SKILL.md',
            secret: false,
            sourceDeviceId: 'other-device',
          },
        ],
        restartRequired: true,
      },
    }
    const props = {
      t, controller, useSnapshot: (selector: (value: SyncPageSnapshot) => unknown) => selector(snapshot),
    } as unknown as AccountSyncProps
    const view = render(<AccountSyncSection {...props} />)
    expect(screen.getByText(/sha512-reviewed/)).toBeTruthy()
    expect(screen.getByText(en.restart)).toBeTruthy()
    expect(document.body.textContent).not.toContain('actual-secret-value')
    fireEvent.click(screen.getByLabelText(`${en.plugins}: @private/reviewed`))
    fireEvent.click(screen.getByLabelText(en.allowScripts))
    fireEvent.click(
      screen
        .getByText(/llm:deepseek/)
        .closest('label')
        ?.querySelector('input') as HTMLInputElement,
    )
    fireEvent.click(screen.getByLabelText(en.useRemote))
    fireEvent.click(screen.getByRole('button', { name: en.apply }))
    expect(apply).toHaveBeenCalledWith({
      revision: 7,
      pluginIds: ['web:@private/reviewed'],
      credentialKeys: ['llm:deepseek'],
      allowLifecycleScriptsFor: ['web:@private/reviewed'],
      conflictResolutions: { 'skills:demo': 'remote' },
    })
    snapshot = { ...snapshot, plan: structuredClone(snapshot.plan) }
    view.rerender(<AccountSyncSection {...props} />)
    expect(screen.getByLabelText<HTMLInputElement>(en.allowScripts).checked).toBe(true)
    snapshot = { ...snapshot, plan: { ...snapshot.plan!, revision: 8 } }
    view.rerender(<AccountSyncSection {...props} />)
    expect(screen.getByLabelText<HTMLInputElement>(en.allowScripts).checked).toBe(false)
    expect(screen.getByLabelText<HTMLInputElement>(`${en.plugins}: @private/reviewed`).checked).toBe(false)
    expect(screen.getByLabelText<HTMLInputElement>(en.useRemote).checked).toBe(false)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.apply }).disabled).toBe(true)
  })

  it('renders every state and device label and invokes signed-in controls', () => {
    const approve = vi.fn()
    const push = vi.fn()
    const pull = vi.fn()
    const deleteCloud = vi.fn()
    const controller = {
      syncNow: vi.fn(), push, pull, logout: vi.fn(), revoke: vi.fn(),
      approve, deleteCloud,
    } as unknown as SyncPageStore
    const base: SyncPageSnapshot = {
      busy: false,
      error: 'temporary failure',
      devices: [
        { id: 'pending', name: 'Mac', platform: 'darwin', status: 'pending', createdAt: '2026-01-01T00:00:00Z', current: false },
        { id: 'active', name: 'PC', platform: 'win32', status: 'active', createdAt: '2026-01-01T00:00:00Z', current: false },
        { id: 'revoked', name: 'Server', platform: 'linux', status: 'revoked', createdAt: '2026-01-01T00:00:00Z', current: false },
        { id: 'other', name: 'Other', platform: 'freebsd', status: 'active', createdAt: '2026-01-01T00:00:00Z', current: true },
      ],
      plan: undefined,
      status: {
        available: true, configured: true, authenticated: true, state: 'pending', conflicts: 0,
        restartRequired: false, account: { id: 'account-only' },
        device: { id: 'current', name: 'Current', platform: 'darwin', status: 'pending', createdAt: '2026-01-01T00:00:00Z', current: true },
        lastSyncAt: '2026-01-01T00:00:00Z',
      },
    }
    let snapshot = base
    const props = {
      t,
      controller,
      useSnapshot: (selector: (value: SyncPageSnapshot) => unknown) => selector(snapshot),
    } as unknown as AccountSyncProps
    const view = render(<AccountSyncSection {...props} />)
    expect(screen.getByText(/temporary failure/)).toBeTruthy()
    expect(screen.getByText(/macOS/)).toBeTruthy()
    expect(screen.getByText(/Windows/)).toBeTruthy()
    expect(screen.getByText(/Linux/)).toBeTruthy()
    expect(screen.getByText(/freebsd/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.syncNow }))
    fireEvent.click(screen.getByRole('button', { name: en.push }))
    fireEvent.click(screen.getByRole('button', { name: en.pull }))
    fireEvent.click(screen.getByRole('button', { name: en.logout }))
    fireEvent.click(screen.getByRole('button', { name: en.approve }))
    fireEvent.click(screen.getAllByRole('button', { name: en.revoke })[0]!)
    expect(approve).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
    expect(pull).not.toHaveBeenCalled()

    for (const state of ['unavailable', 'signed-out', 'syncing', 'offline', 'error'] as const) {
      snapshot = { ...base, status: { ...base.status!, state } }
      view.rerender(<AccountSyncSection {...props} />)
      const key = ({ unavailable: 'stateUnavailable', 'signed-out': 'stateSignedOut', syncing: 'stateSyncing', offline: 'stateOffline', error: 'stateError' } as const)[state]
      expect(screen.getByText(t(key))).toBeTruthy()
    }
    snapshot = { ...base, status: { ...base.status!, state: 'idle', device: { ...base.status!.device!, status: 'active' } } }
    view.rerender(<AccountSyncSection {...props} />)
    fireEvent.click(screen.getByRole('button', { name: en.syncNow }))
    fireEvent.click(screen.getByRole('button', { name: en.approve }))
    expect(approve).toHaveBeenCalledWith('pending')
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: en.deleteCloud }))
    fireEvent.click(screen.getByRole('button', { name: en.deleteCloud }))
    expect(deleteCloud).toHaveBeenCalledOnce()
  })

  it('reviews git and private bundles and can deselect each approval', () => {
    const apply = vi.fn()
    const snapshot: SyncPageSnapshot = {
      busy: false, error: undefined, devices: [],
      status: { device, available: true, configured: true, authenticated: true, state: 'idle', conflicts: 0, restartRequired: false },
      plan: {
        revision: 9, harmlessFiles: [], credentials: [], restartRequired: false,
        plugins: [
          { profileId: 'p', changedFiles: [], requiresScripts: true, plugin: { name: 'git-plugin', enabled: true, source: { kind: 'git', repository: 'repo', commit: 'abc' }, lifecycleScripts: { install: 'run' } } },
          { profileId: 'p', changedFiles: [], requiresScripts: true, plugin: { name: 'private-plugin', enabled: true, source: { kind: 'private-bundle', blobId: 'object', sha256: 'hash', size: 12 }, lifecycleScripts: {} } },
        ],
        conflicts: [{ id: 'c', category: 'settings', key: 'k', secret: false, sourceDeviceId: 'd' }],
      },
    }
    render(<AccountSyncSection {...({
      t,
      controller: { apply },
      useSnapshot: (select: (value: SyncPageSnapshot) => unknown) => select(snapshot),
    } as unknown as AccountSyncProps)} />)
    const git = screen.getByLabelText(`${en.plugins}: git-plugin`)
    fireEvent.click(git)
    fireEvent.click(git)
    const script = screen.getByLabelText(en.allowScripts)
    fireEvent.click(script)
    fireEvent.click(script)
    fireEvent.click(screen.getByLabelText(en.keepLocal))
    fireEvent.click(screen.getByRole('button', { name: en.apply }))
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({
      pluginIds: [], allowLifecycleScriptsFor: [], conflictResolutions: { c: 'local' },
    }))
    expect(screen.getByText(/repo#abc/)).toBeTruthy()
    expect(screen.getByText(/hash · 12 B/)).toBeTruthy()
  })

  it('shows loading before the first status response', () => {
    const snapshot: SyncPageSnapshot = { busy: true, error: undefined, devices: [], plan: undefined, status: undefined }
    render(<AccountSyncSection {...({
      t,
      controller: {},
      useSnapshot: (select: (value: SyncPageSnapshot) => unknown) => select(snapshot),
    } as unknown as AccountSyncProps)} />)
    expect(screen.getByRole('status').textContent).toBe(en.loading)
  })
})
