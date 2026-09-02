import { useState, type Dispatch, type SetStateAction } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SyncDeviceStatus, SyncRestoreApproval, SyncStatus } from '@deepseek-ai/dsh-sync'
import type { SyncLocaleKey } from './locales.ts'
import type { SyncPageSnapshot } from './store.ts'
import css from './AccountSyncSection.module.css'

/** Browser actions the settings component can invoke without exposing store internals. */
export interface AccountSyncController {
  load(): Promise<void>
  loginGitHub(): Promise<void>
  loginEmail(email: string): Promise<void>
  syncNow(): Promise<void>
  push(): Promise<void>
  pull(): Promise<void>
  logout(): Promise<void>
  approve(id: string): Promise<void>
  revoke(id: string): Promise<void>
  deleteCloud(): Promise<void>
  apply(approval: SyncRestoreApproval): Promise<void>
}
/** Explicit settings-slot injection contract. */
export interface AccountSyncInjected {
  controller: AccountSyncController
  hooks: { snapshot: { getSnapshot(): SyncPageSnapshot; subscribe(listener: () => void): () => void } }
}
export type AccountSyncProps = PropsRuntime<'settings.section'> &
  PropsLocale<'settings.sync'> &
  InjectFace<AccountSyncInjected>

function GitHubIcon() {
  return (
    <svg aria-hidden="true" className={css.githubIcon} viewBox="0 0 24 24">
      <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.87c-2.78.6-3.37-1.18-3.37-1.18-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.9 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.64-1.34-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02A9.6 9.6 0 0 1 12 6.82a9.6 9.6 0 0 1 2.5.34c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.86V21c0 .27.18.58.69.48A10 10 0 0 0 12 2Z" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg aria-hidden="true" className={css.checkIcon} viewBox="0 0 24 24">
      <path d="m5 12 4 4 10-10" />
    </svg>
  )
}

/** Localized label for the closed `SyncStatus['state']` union. */
function stateLabel(t: AccountSyncProps['t'], state: SyncStatus['state']): string {
  switch (state) {
    case 'unavailable': return t('stateUnavailable')
    case 'signed-out': return t('stateSignedOut')
    case 'pending': return t('statePending')
    case 'idle': return t('stateIdle')
    case 'syncing': return t('stateSyncing')
    case 'offline': return t('stateOffline')
    case 'error': return t('stateError')
  }
}

/** Localized label for the closed `SyncDeviceStatus` union. */
function deviceStatusLabel(t: AccountSyncProps['t'], status: SyncDeviceStatus): string {
  switch (status) {
    case 'pending': return t('devicePending')
    case 'active': return t('deviceActive')
    case 'revoked': return t('deviceRevoked')
  }
}

const timestampFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** User-facing name for a Node platform identifier; unknown values pass through. */
function platformLabel(platform: string): string {
  if (platform === 'darwin') return 'macOS'
  if (platform === 'win32') return 'Windows'
  if (platform === 'linux') return 'Linux'
  return platform
}

/** Tone class for the state indicator dot. */
function stateTone(state: SyncStatus['state']): string | undefined {
  switch (state) {
    case 'idle':
    case 'syncing':
      return css.stateOk
    case 'pending':
    case 'offline':
      return css.stateWarn
    case 'error':
      return css.stateError
    case 'unavailable':
    case 'signed-out':
      return css.stateNeutral
  }
}

export function AccountSyncSection({ t, controller, useSnapshot }: AccountSyncProps) {
  const view = useSnapshot(value => value)
  return <AccountSyncContent key={`${view.status?.account?.id ?? ''}:${JSON.stringify(view.plan)}`} t={t} controller={controller} view={view} />
}

function AccountSyncContent({ t, controller, view }: Pick<AccountSyncProps, 't' | 'controller'> & { view: SyncPageSnapshot }) {
  const [email, setEmail] = useState('')
  const [plugins, setPlugins] = useState<ReadonlySet<string>>(new Set())
  const [lifecycleScripts, setLifecycleScripts] = useState<ReadonlySet<string>>(new Set())
  const [credentials, setCredentials] = useState<ReadonlySet<string>>(new Set())
  const [conflicts, setConflicts] = useState<Readonly<Record<string, 'local' | 'remote'>>>({})
  const status = view.status
  const plan = view.plan
  const error = view.error ?? status?.lastError
  const inactive = status?.device?.status !== 'active'
  const disabled = view.busy || inactive
  const toggle = (set: Dispatch<SetStateAction<ReadonlySet<string>>>, key: string) => {
    set((old) => {
      const next = new Set(old)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  return (
    <div className={css.section}>
      <h2>{t('title')}</h2>
      <p>{t('intro')}</p>
      <button className={css.button} disabled={view.busy} onClick={() => void controller.load()}>{t('refresh')}</button>
      {error !== undefined && (
        <p className={css.error} role="alert">
          {t('error')}: {error}
        </p>
      )}
      {status === undefined ? (
        <p role="status">{t('loading')}</p>
      ) : ! status.configured ? (
        <p>{t('unavailable')}</p>
      ) : !status.authenticated ? (
        <div className={`${css.card} ${css.authCard}`}>
          <p className={css.eyebrow}>{t('privateByDesign')}</p>
          <h3 className={css.authTitle}>{t('signedOutTitle')}</h3>
          <p className={css.authDescription}>{t('signedOut')}</p>
          <div className={css.benefits}>
            <div className={css.benefit}>
              <CheckIcon />
              <strong>{t('encryptedTitle')}</strong>
              <span>{t('encryptedDescription')}</span>
            </div>
            <div className={css.benefit}>
              <CheckIcon />
              <strong>{t('devicesTitle')}</strong>
              <span>{t('devicesDescription')}</span>
            </div>
            <div className={css.benefit}>
              <CheckIcon />
              <strong>{t('optInTitle')}</strong>
              <span>{t('optInDescription')}</span>
            </div>
          </div>
          <button className={css.githubButton} disabled={view.busy} onClick={() => void controller.loginGitHub()}>
            <GitHubIcon />
            {t('github')}
          </button>
          <p className={css.githubNote}>{t('githubNote')}</p>
          <div className={css.divider}>
            <span>{t('emailAlternative')}</span>
          </div>
          {view.loginPending !== undefined && <p role="status">{t(view.loginPending === 'email' ? 'emailSent' : 'loginPending')}</p>}
          <form className={css.emailRow} onSubmit={(event) => {
            event.preventDefault()
            if (!view.busy && email.trim().length > 0) void controller.loginEmail(email.trim())
          }}>
            <input
              className={css.input}
              aria-label={t('email')}
              placeholder={t('emailPlaceholder')}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value)
              }}
              type="email"
              required
              disabled={view.busy}
            />
            <button className={css.button} type="submit" disabled={view.busy || email.trim().length === 0}>
              {t('magic')}
            </button>
          </form>
          <p className={css.secureStorageNote}>
            <span aria-hidden="true" className={css.secureDot} />
            {t('secureStorage')}
          </p>
        </div>
      ) : (
        <>
          <div className={css.card}>
            <dl>
              <dt>{t('state')}</dt>
              <dd>
                <span aria-hidden="true" className={`${css.stateDot} ${stateTone(status.state)}`} />
                {stateLabel(t, status.state)}
              </dd>
              <dt>{t('account')}</dt>
              <dd>{status.account?.email ?? status.account?.id}</dd>
              <dt>{t('device')}</dt>
              <dd>
                {status.device?.name} · {status.device && deviceStatusLabel(t, status.device.status)}
              </dd>
              {status.lastSyncAt !== undefined && (
                <>
                  <dt>{t('lastSync')}</dt>
                  <dd>{timestampFormat.format(new Date(status.lastSyncAt))}</dd>
                </>
              )}
            </dl>
            <div className={css.actions}>
              <button className={css.button}
                disabled={disabled}
                onClick={() => void controller.syncNow()}
              >
                {t('syncNow')}
              </button>
              <button className={css.button} disabled={disabled} onClick={() => void controller.push()}>
                {t('push')}
              </button>
              <button className={css.button} disabled={disabled} onClick={() => void controller.pull()}>
                {t('pull')}
              </button>
            </div>
            <div className={css.sessionRow}>
              <button className={`${css.button} ${css.signOut}`} disabled={view.busy} onClick={() => void controller.logout()}>
                {t('logout')}
              </button>
            </div>
            {inactive && <p className={css.note}>{t('pendingHelp')}</p>}
            {status.restartRequired && <p className={css.warning}>{t('restart')}</p>}
            <p className={css.note}>
              {t('recovery')} <code className={css.code}>{t('recoveryCommand')}</code>
            </p>
          </div>
          <section className={css.card}>
            <h3>{t('devices')}</h3>
            {view.devices.map(device => (
              <div className={css.device} key={device.id}>
                <span>
                  {device.name} · {platformLabel(device.platform)} · {deviceStatusLabel(t, device.status)}
                  {device.current ? ` · ${t('current')}` : ''}
                </span>
                <span>
                  {device.status === 'pending' && (
                    <button className={css.button} disabled={disabled} onClick={() => void controller.approve(device.id)}>{t('approve')}</button>
                  )}
                  {!device.current && device.status !== 'revoked' && (
                    <button className={css.button} disabled={disabled} onClick={() => void controller.revoke(device.id)}>{t('revoke')}</button>
                  )}
                </span>
              </div>
            ))}
          </section>
          <section className={css.card}>
            <h3>{t('restore')}</h3>
            {plan === undefined ? (
              <p>{t('noRestore')}</p>
            ) : (
              <>
                {plan.plugins.length > 0 && (
                  <>
                    <h4>{t('plugins')}</h4>
                    {plan.plugins.map((action) => {
                      const source = action.plugin.source
                      const id = `${action.profileId}:${action.plugin.name}`
                      const needsScriptApproval = action.requiresScripts && source.kind !== 'private-bundle'
                      return (
                        <div className={css.review} key={id}>
                          <input
                            aria-label={`${t('plugins')}: ${action.plugin.name}`}
                            type="checkbox"
                            disabled={disabled}
                            checked={plugins.has(id)}
                            onChange={() => {
                              toggle(setPlugins, id)
                              setLifecycleScripts(old => new Set([...old].filter(value => value !== id)))
                            }}
                          />
                          <span>
                            <strong>{action.plugin.name}</strong> ·{' '}
                            {source.kind === 'registry'
                              ? `${source.version} · ${source.integrity}`
                              : source.kind === 'git'
                                ? `${source.repository}#${source.commit}`
                                : `${source.sha256} · ${source.size} B`}
                            <small>
                              {t('files')}: {action.changedFiles.join(', ')}
                            </small>
                            {action.requiresScripts && (
                              <small>
                                {t('scripts')}:{' '}
                                {Object.entries(action.plugin.lifecycleScripts)
                                  .map(([key, value]) => `${key}: ${value}`)
                                  .join('; ')}
                              </small>
                            )}
                            {needsScriptApproval && (
                              <label>
                                <input
                                  type="checkbox"
                                  disabled={disabled || !plugins.has(id)}
                                  checked={lifecycleScripts.has(id)}
                                  onChange={() => {
                                    toggle(setLifecycleScripts, id)
                                  }}
                                />{' '}
                                {t('allowScripts')}
                              </label>
                            )}
                          </span>
                        </div>
                      )
                    })}
                  </>
                )}
                {plan.credentials.length > 0 && (
                  <>
                    <h4>{t('credentials')}</h4>
                    {plan.credentials.map(secret => (
                      <label className={css.review} key={secret.key}>
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={credentials.has(secret.key)}
                          onChange={() => {
                            toggle(setCredentials, secret.key)
                          }}
                        />
                        <span>
                          {secret.key} · {secret.kind}
                          <small>
                            {secret.sourceDeviceId} · {secret.updatedAt}
                          </small>
                        </span>
                      </label>
                    ))}
                  </>
                )}
                {plan.conflicts.length > 0 && (
                  <>
                    <h4>{t('conflicts')}</h4>
                    {plan.conflicts.map(conflict => (
                      <div className={css.review} key={conflict.id}>
                        <span>
                          {conflict.category}: {conflict.key} · {conflict.sourceDeviceId}
                          <span className={css.row}>
                            <label>
                              <input
                                disabled={disabled}
                                type="radio"
                                name={conflict.id}
                                checked={conflicts[conflict.id] === 'local'}
                                onChange={() => {
                                  setConflicts(old => ({ ...old, [conflict.id]: 'local' }))
                                }}
                              />{' '}
                              {t('keepLocal')}
                            </label>
                            <label>
                              <input
                                disabled={disabled}
                                type="radio"
                                name={conflict.id}
                                checked={conflicts[conflict.id] === 'remote'}
                                onChange={() => {
                                  setConflicts(old => ({ ...old, [conflict.id]: 'remote' }))
                                }}
                              />{' '}
                              {t('useRemote')}
                            </label>
                          </span>
                        </span>
                      </div>
                    ))}
                  </>
                )}
                <button className={css.button}
                  disabled={disabled || plan.conflicts.some(conflict => conflicts[conflict.id] === undefined)}
                  onClick={() =>
                    void controller.apply({
                      revision: plan.revision,
                      pluginIds: [...plugins],
                      credentialKeys: [...credentials],
                      allowLifecycleScriptsFor: [...lifecycleScripts].filter(id => plugins.has(id)),
                      conflictResolutions: conflicts,
                    })
                  }
                >
                  {t('apply')}
                </button>
              </>
            )}
          </section>
          <section className={css.card}>
            <h3 className={css.dangerHeading}>{t('dangerZone')}</h3>
            <p className={css.note}>{t('deleteCloudNote')}</p>
            <button
              className={`${css.button} ${css.danger}`}
              disabled={disabled}
              onClick={() => {
                if (window.confirm(t('deleteConfirm'))) void controller.deleteCloud()
              }}
            >
              {t('deleteCloud')}
            </button>
          </section>
        </>
      )}
    </div>
  )
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'settings.sync': SyncLocaleKey
  }
}
