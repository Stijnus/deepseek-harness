/** Account settings through the shipped Loader composition and built client. */
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { SyncStatus } from '@deepseek-ai/dsh-sync'
import {
  captureStableAria, compareOrRefreshGolden, launchWebScaffold,
  watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { newEnglishPage } from './support.ts'

const expected = fileURLToPath(new URL('./expected/account-sync', import.meta.url))
const overlay = fileURLToPath(new URL('./account-sync.overlay.yml', import.meta.url))

describe('web e2e: account sync state and recovery', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let consoleOutput: ReturnType<typeof watchConsole>
  beforeAll(async () => {
    scaffold = await launchWebScaffold({ extraOverlayPath: overlay })
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    consoleOutput = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Account & Sync', exact: true }).click()
  })
  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('shows unconfigured status from the Host and recovers from Host errors', async () => {
    await page.getByText('Sync is not configured for this deployment.').waitFor()
    let status: SyncStatus = {
      configured: true, available: false, authenticated: false, state: 'error',
      lastError: 'Secure storage is locked', conflicts: 0, restartRequired: false,
    }
    // Remote response timing and account states are the external inputs to this Client scenario.
    await page.route('**/api/sync/status', async (route) => {
      const envelope = route.request().postDataJSON() as { rpcId: string }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({
        type: 'server-response', rpcId: envelope.rpcId, result: { ok: true, value: status },
      }) })
    })
    await page.getByRole('button', { name: 'Refresh status' }).click()
    await page.getByRole('alert').filter({ hasText: 'Secure storage is locked' }).waitFor()
    await compareOrRefreshGolden(join(expected, 'error.expected.md'), await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), webSnapshotMode())
    status = { configured: true, available: true, authenticated: true, state: 'pending', conflicts: 0, restartRequired: false,
      account: { id: 'account', email: 'owner@example.test' },
      device: { id: 'pending', name: 'New computer', platform: 'darwin', status: 'pending', createdAt: '', current: true },
    }
    await page.getByRole('button', { name: 'Refresh status' }).click()
    await page.getByText('owner@example.test', { exact: true }).waitFor()
    for (const name of ['Sync now', 'Push', 'Pull', 'Delete cloud data']) {
      expect(await page.getByRole('button', { name, exact: true }).isDisabled()).toBe(true)
    }
    expect(await page.getByRole('button', { name: 'Sign out', exact: true }).isEnabled()).toBe(true)
    expect(await page.getByRole('alert').count()).toBe(0)
    await compareOrRefreshGolden(join(expected, 'pending.expected.md'), await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), webSnapshotMode())
    expect(consoleOutput.pageErrors).toEqual([])
  })
})
