/** Publish or restore one complete, encrypted Harness machine setup. */

import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import type { SyncRestoreApproval, SyncRestorePlan, SyncService } from '@deepseek-ai/dsh-sync'

type DeploymentCommand = 'publish' | 'restore'
type ConflictPreference = 'local' | 'remote'

/** Parsed options for the machine deployment workflow. */
export interface MachineDeploymentOptions {
  readonly command: DeploymentCommand
  readonly profiles: readonly string[]
  readonly syncProfile: string
  readonly approvePlugins: boolean
  readonly approveScripts: boolean
  readonly approveCredentials: boolean
  readonly conflicts?: ConflictPreference
}

interface ReviewOptions {
  readonly approvePlugins: boolean
  readonly approveScripts: boolean
  readonly approveCredentials: boolean
  readonly conflicts?: ConflictPreference
}

interface ProfileInventory {
  readonly id: string
  readonly bundles: readonly string[]
  readonly plugins: readonly string[]
}

/** Parse the source/target deployment command and its explicit approval switches. */
export function parseMachineDeploymentOptions(args: readonly string[]): MachineDeploymentOptions {
  const invocationArgs = args[0] === '--' ? args.slice(1) : args
  const { positionals, values } = parseArgs({
    args: [...invocationArgs],
    allowPositionals: true,
    strict: true,
    options: {
      profile: { type: 'string', multiple: true },
      'sync-profile': { type: 'string', default: 'sync' },
      'approve-plugins': { type: 'boolean', default: false },
      'approve-scripts': { type: 'boolean', default: false },
      'approve-credentials': { type: 'boolean', default: false },
      conflicts: { type: 'string' },
    },
  })
  if (positionals.length !== 1 || (positionals[0] !== 'publish' && positionals[0] !== 'restore')) {
    throw new Error('usage: pnpm run deploy:machine -- <publish|restore> [options]')
  }
  if (values['sync-profile'] === '') throw new Error('--sync-profile must not be empty')
  const profiles = values.profile ?? ['web']
  if (profiles.length === 0 || profiles.some(profile => profile === '')) throw new Error('--profile must not be empty')
  if (values.conflicts !== undefined && values.conflicts !== 'local' && values.conflicts !== 'remote') {
    throw new Error('--conflicts must be local or remote')
  }
  if (values['approve-scripts'] && !values['approve-plugins']) {
    throw new Error('--approve-scripts requires --approve-plugins')
  }
  return {
    command: positionals[0],
    profiles,
    syncProfile: values['sync-profile'],
    approvePlugins: values['approve-plugins'],
    approveScripts: values['approve-scripts'],
    approveCredentials: values['approve-credentials'],
    ...(values.conflicts === undefined ? {} : { conflicts: values.conflicts }),
  }
}

function pluginSource(plan: SyncRestorePlan['plugins'][number]): string {
  const source = plan.plugin.source
  switch (source.kind) {
    case 'registry': return `registry ${source.package}@${source.version}\n      integrity: ${source.integrity}`
    case 'git': return `git ${source.repository}#${source.commit}`
    case 'private-bundle': return `encrypted private bundle sha256:${source.sha256} (${source.size} bytes)`
  }
}

/** Render the redacted restore plan that must be reviewed before executable code or credentials are installed. */
export function renderRestorePlan(plan: SyncRestorePlan): string {
  const lines = [`Restore plan for encrypted revision ${plan.revision}:`]
  lines.push(`  Harmless file changes: ${plan.harmlessFiles.length}`)
  if (plan.plugins.length === 0) lines.push('  Plugins: none')
  else {
    lines.push('  Plugins:')
    for (const action of plan.plugins) {
      const id = `${action.profileId}:${action.plugin.name}`
      lines.push(`    - ${id} (${pluginSource(action)})`)
      lines.push(`      enabled: ${String(action.plugin.enabled)}`)
      lines.push(`      changed files: ${action.changedFiles.join(', ')}`)
      const scripts = Object.entries(action.plugin.lifecycleScripts)
      lines.push(`      lifecycle scripts: ${scripts.length === 0 ? 'none' : scripts.map(([name, command]) => `${name}=${JSON.stringify(command)}`).join(', ')}`)
    }
  }
  lines.push(`  Credentials awaiting approval: ${plan.credentials.length}`)
  for (const credential of plan.credentials) {
    lines.push(`    - ${credential.key} (${credential.kind}, source ${credential.sourceDeviceId}, ${credential.updatedAt})`)
  }
  lines.push(`  Conflicts requiring a choice: ${plan.conflicts.length}`)
  for (const conflict of plan.conflicts) {
    lines.push(`    - ${conflict.id} (${conflict.secret ? 'secret metadata only' : conflict.category}:${conflict.key})`)
  }
  return `${lines.join('\n')}\n`
}

function accepted(answer: string): boolean {
  return /^(?:y|yes)$/iu.test(answer.trim())
}

async function chooseConflict(
  conflict: SyncRestorePlan['conflicts'][number],
  ask: (question: string) => Promise<string>,
): Promise<ConflictPreference> {
  for (;;) {
    const answer = (await ask(`Conflict ${conflict.id}: keep [l]ocal or use [r]emote? `)).trim().toLowerCase()
    if (answer === 'l' || answer === 'local') return 'local'
    if (answer === 'r' || answer === 'remote') return 'remote'
  }
}

/** Convert a reviewed plan into the exact explicit approval accepted by Account Sync. */
export async function reviewRestorePlan(
  plan: SyncRestorePlan,
  options: ReviewOptions,
  ask: (question: string) => Promise<string>,
): Promise<SyncRestoreApproval> {
  const pluginIds: string[] = []
  const allowLifecycleScriptsFor: string[] = []
  for (const action of plan.plugins) {
    const id = `${action.profileId}:${action.plugin.name}`
    const approve = options.approvePlugins || accepted(await ask(`Install ${id}? [y/N] `))
    if (!approve) continue
    pluginIds.push(id)
    if (action.plugin.source.kind !== 'private-bundle' && action.requiresScripts) {
      const approveScripts = options.approveScripts || accepted(await ask(`Allow reviewed lifecycle scripts for ${id}? [y/N] `))
      if (!approveScripts) {
        throw new Error(`plugin ${id} needs lifecycle scripts; either approve its scripts or rerun without approving that plugin`)
      }
      allowLifecycleScriptsFor.push(id)
    }
  }
  const credentialKeys: string[] = []
  for (const credential of plan.credentials) {
    if (options.approveCredentials || accepted(await ask(`Restore credential ${credential.key}? [y/N] `))) {
      credentialKeys.push(credential.key)
    }
  }
  const conflictResolutions: Record<string, ConflictPreference> = {}
  for (const conflict of plan.conflicts) {
    conflictResolutions[conflict.id] = options.conflicts ?? await chooseConflict(conflict, ask)
  }
  return {
    revision: plan.revision,
    pluginIds,
    credentialKeys,
    allowLifecycleScriptsFor,
    conflictResolutions,
  }
}

async function inspectProfile(id: string): Promise<ProfileInventory> {
  const [{ resolveProfileDir }] = await Promise.all([import('@deepseek-ai/dsh-app-boot')])
  const path = resolveProfileDir(id)
  let manifest: {
    dependencies?: Record<string, string>
    dsh?: { profile?: { bundles?: string[] } }
  }
  try {
    manifest = JSON.parse(await readFile(resolve(path, 'package.json'), 'utf8')) as typeof manifest
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`source profile ${id} is not initialized; run dsh --profile ${id} --help once before publishing`)
    }
    throw error
  }
  return {
    id,
    bundles: manifest.dsh?.profile?.bundles ?? [],
    plugins: Object.keys(manifest.dependencies ?? {}).sort(),
  }
}

async function withSync<T>(profile: string, run: (sync: SyncService) => Promise<T>): Promise<T> {
  const [{ loadLayeredEnv }, { runProfile }] = await Promise.all([
    import('@deepseek-ai/dsh-app-boot'),
    import('../apps/cli/src/profile-boot.ts'),
  ])
  const { ctx, shutdown } = await runProfile({
    environment: loadLayeredEnv('dsh'),
    profile,
    patchFiles: [],
    args: [],
  })
  try {
    const sync = ctx.get('sync')
    if (sync === undefined) throw new Error(`profile ${profile} does not compose a sync provider`)
    await sync.disableAutomaticPush()
    return await run(sync)
  } finally {
    await shutdown.shutdown(0)
  }
}

async function publish(options: MachineDeploymentOptions): Promise<void> {
  const { resolveDshHome } = await import('@deepseek-ai/dsh-home-paths')
  const inventory = await Promise.all(options.profiles.map(inspectProfile))
  process.stdout.write(`Publishing encrypted machine setup from ${resolveDshHome()}:\n${JSON.stringify(inventory, null, 2)}\n`)
  const result = await withSync(options.syncProfile, sync => sync.push())
  if (result.revision === undefined) throw new Error('sync push completed without a committed revision')
  process.stdout.write(`Published encrypted revision ${result.revision}.\n`)
}

async function restore(options: MachineDeploymentOptions): Promise<void> {
  const { prepareProfile } = await import('../apps/cli/src/profile-boot.ts')
  for (const profile of options.profiles) prepareProfile(profile)
  await withSync(options.syncProfile, async (sync) => {
    const pulled = await sync.pull()
    const plan = pulled.restorePlan
    if (plan === undefined) {
      process.stdout.write(`Target is already at encrypted revision ${pulled.revision ?? 0}; no restore actions are pending.\n`)
      return
    }
    process.stdout.write(renderRestorePlan(plan))
    for (const profile of new Set(plan.plugins.map(action => action.profileId))) prepareProfile(profile)
    const terminal = process.stdin.isTTY && process.stdout.isTTY
      ? createInterface({ input: process.stdin, output: process.stdout })
      : undefined
    const ask = async (question: string): Promise<string> => {
      if (terminal === undefined) {
        if (question.startsWith('Conflict ')) {
          throw new Error('non-interactive restore with conflicts requires --conflicts local or --conflicts remote')
        }
        return ''
      }
      return terminal.question(question)
    }
    try {
      const approval = await reviewRestorePlan(plan, options, ask)
      const applied = await sync.applyRestore(approval)
      process.stdout.write(`Restored encrypted revision ${applied.revision ?? plan.revision}.\n`)
      if (applied.status.restartRequired) process.stdout.write('Restart the Harness Host before using restored plugins.\n')
    } finally {
      terminal?.close()
    }
  })
}

/** Run the deployment workflow against the current Harness home. */
export async function runMachineDeployment(args: readonly string[]): Promise<void> {
  const options = parseMachineDeploymentOptions(args)
  if (options.command === 'publish') await publish(options)
  else await restore(options)
}

const entryPath = process.argv[1]
if (entryPath !== undefined && resolve(entryPath) === fileURLToPath(import.meta.url)) {
  runMachineDeployment(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`deploy-machine: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
