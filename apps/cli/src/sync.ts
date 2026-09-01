/** `dsh sync ...` headless account and sync controls over the Host service. */
import { loadLayeredEnv } from '@deepseek-ai/dsh-app-boot'
import type { SyncStatus } from '@deepseek-ai/dsh-sync'
import { runProfile } from './profile-boot.ts'

const COMMANDS = new Set(['login', 'status', 'now', 'push', 'pull', 'devices', 'approve', 'revoke', 'recovery', 'logout'])

function print(value: unknown): void {
  process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}\n`)
}

async function waitForLogin(status: () => Promise<SyncStatus>, timeoutMs = 10 * 60_000): Promise<SyncStatus> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await status()
    if (value.authenticated) return value
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new Error('sync login timed out')
}

/** Boot the selected profile, execute one sync operation, and dispose it. */
export async function runSync(profile: string, command: string, args: readonly string[]): Promise<number> {
  if (!COMMANDS.has(command)) {
    process.stderr.write(`dsh sync: unknown command ${JSON.stringify(command)}\n`)
    return 2
  }
  const { ctx, shutdown } = await runProfile({ environment: loadLayeredEnv('dsh'), profile, patchFiles: [], args: [] })
  try {
    const sync = ctx.get('sync')
    if (sync === undefined) throw new Error(`profile ${profile} does not compose a sync provider`)
    switch (command) {
      case 'status': print(await sync.status()); break
      case 'now': print(await sync.syncNow()); break
      case 'push': print(await sync.push()); break
      case 'pull': print(await sync.pull()); break
      case 'devices': print(await sync.devices()); break
      case 'approve': {
        const id = args[0]; if (id === undefined) throw new Error('approve requires a device id')
        await sync.approveDevice(id); print('Device approved.'); break
      }
      case 'revoke': {
        const id = args[0]; if (id === undefined) throw new Error('revoke requires a device id')
        await sync.revokeDevice(id); print('Device revoked. Already-downloaded plaintext cannot be remotely erased.'); break
      }
      case 'recovery': {
        if (args[0] !== undefined) { await sync.recoverDevice(args[0]); print('This device is now active.') }
        else print(`Recovery key (shown once): ${await sync.regenerateRecoveryKey()}`)
        break
      }
      case 'logout': await sync.logout(); print('Signed out on this device.'); break
      case 'login': {
        const started = args[0] === undefined ? await sync.loginWithGitHub() : await sync.loginWithEmail(args[0])
        if (started.authorizationUrl !== undefined) print(`Open this URL to sign in:\n${started.authorizationUrl}`)
        else print('Magic link sent. Open it on this computer to finish sign-in.')
        const status = await waitForLogin(() => sync.status())
        print(status)
        const recovery = await sync.takeInitialRecoveryKey()
        if (recovery !== undefined) print(`Recovery key (shown once; store it offline): ${recovery}`)
        break
      }
    }
    return 0
  } catch (error) {
    process.stderr.write(`dsh sync: ${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  } finally {
    await shutdown.shutdown(0)
  }
}
