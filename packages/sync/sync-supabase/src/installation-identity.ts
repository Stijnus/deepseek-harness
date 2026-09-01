/** Durable, secret-backed identity for one physical Harness installation. */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { SecureSyncStorage } from './keyring.ts'

const INSTALLATION_ID = 'installation-id'
const DEVICE_REAUTH_TOKEN = 'device-reauth-token'

/** Installation proof sent only from the Host to the Supabase rebind RPC. */
export interface DeviceIdentity {
  readonly installationId: string
  readonly reauthToken: string
  readonly reauthVerifier: string
}

/** Load or atomically establish the durable installation proof in secure storage.
 * @param storage - OS-backed secret storage for the installation id and reauthentication token.
 * @returns the durable installation id, secret token, and server-safe verifier.
 */
export async function loadDeviceIdentity(storage: SecureSyncStorage): Promise<DeviceIdentity> {
  const [storedInstallationId, storedReauthToken] = await Promise.all([
    storage.get(INSTALLATION_ID),
    storage.get(DEVICE_REAUTH_TOKEN),
  ])
  const installationId = storedInstallationId ?? randomUUID()
  const reauthToken = storedReauthToken ?? randomBytes(32).toString('base64url')
  if (storedInstallationId === undefined || storedReauthToken === undefined) {
    await Promise.all([
      storage.set(INSTALLATION_ID, installationId),
      storage.set(DEVICE_REAUTH_TOKEN, reauthToken),
    ])
  }
  return {
    installationId,
    reauthToken,
    reauthVerifier: createHash('sha256').update(reauthToken, 'utf8').digest('hex'),
  }
}
