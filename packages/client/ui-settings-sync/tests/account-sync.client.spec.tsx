// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountSyncSection, type AccountSyncProps } from '../src/client/AccountSyncSection.tsx'
import { en, type SyncLocaleKey } from '../src/client/locales.ts'
import type { SyncPageSnapshot, SyncPageStore } from '../src/client/store.ts'

afterEach(cleanup)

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
    const snapshot: SyncPageSnapshot = {
      busy: false,
      error: undefined,
      devices: [],
      status: {
        available: true,
        configured: true,
        authenticated: true,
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
    render(
      <AccountSyncSection
        {...({
          t,
          controller,
          useSnapshot: (selector: (value: SyncPageSnapshot) => unknown) => selector(snapshot),
        } as unknown as AccountSyncProps)}
      />,
    )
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
  })
})
