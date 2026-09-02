/** Portable local-state collector and private-plugin packager. */
import { lstat, readFile, readdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import packlist from 'npm-packlist'
import { create as createTar } from 'tar'
import { parse as parseYaml } from 'yaml'
import type {
  GitPluginSource,
  PluginLifecycleScripts,
  PluginSourceDescriptor,
  RegistryPluginSource,
  SyncCategory,
  SyncCredentialSelection,
  SyncJsonValue,
  SyncManifestV1,
  SyncPluginDescriptor,
  SyncPortableCredential,
  SyncPortableFile,
  SyncProfileManifest,
} from '@deepseek-ai/dsh-sync'
import { sha256 } from '@deepseek-ai/dsh-sync'

const FULL_COMMIT = /^[0-9a-f]{40}$/i
const LOCAL_SPECIFIER = /^(?:file|link):(.+)$/
const GIT_SPECIFIER = /^(?:git\+)?((?:https?|ssh):\/\/[^#]+|git@[^#]+|github:[^#]+)#([0-9a-f]+)$/i

/** Collection limits applied before any plaintext is encrypted. */
export interface SyncCollectionLimits {
  readonly maxItems: number
  readonly maxFileBytes: number
  readonly maxPrivateBundleBytes: number
  readonly maxManifestBytes: number
}

/** Inputs whose secret-bearing portion must already reflect explicit user selection. */
export interface SyncCollectionOptions {
  readonly dshHome: string
  readonly sourceDeviceId: string
  readonly categories: readonly SyncCategory[]
  readonly credentialSelections?: readonly SyncCredentialSelection[]
  readonly credentials?: readonly SyncPortableCredential[]
  /** Host-produced, secret-redacted settings projection. Raw settings files are never read here. */
  readonly settings?: readonly SyncPortableFile[]
  readonly limits?: Partial<SyncCollectionLimits>
}

/** Private archive kept beside, never embedded in, the manifest. */
export interface CollectedPrivateBlob {
  readonly blobId: string
  readonly sha256: string
  readonly content: Uint8Array
  readonly packageName: string
}

/** Complete local collection ready for encryption. */
export interface CollectedSyncManifest {
  readonly manifest: SyncManifestV1
  readonly privateBlobs: readonly CollectedPrivateBlob[]
}

const DEFAULT_LIMITS: SyncCollectionLimits = {
  maxItems: 10_000,
  maxFileBytes: 2 * 1024 * 1024,
  maxPrivateBundleBytes: 50 * 1024 * 1024,
  maxManifestBytes: 25 * 1024 * 1024,
}

interface PackageJson {
  readonly name?: string
  readonly version?: string
  readonly main?: string
  readonly module?: string
  readonly exports?: unknown
  readonly dependencies?: Record<string, string>
  readonly scripts?: Record<string, string>
  readonly dsh?: { readonly profile?: { readonly bundles?: string[] } }
}

interface ProfileLock {
  readonly importers?: Record<string, { readonly dependencies?: Record<string, { readonly version?: string }> }>
  readonly packages?: Record<string, { readonly resolution?: { readonly integrity?: string } }>
}

function lifecycleScripts(pkg: PackageJson): PluginLifecycleScripts {
  const scripts = pkg.scripts ?? {}
  return Object.fromEntries(
    ['preinstall', 'install', 'postinstall', 'prepare']
      .filter(key => typeof scripts[key] === 'string')
      .map(key => [key, scripts[key]]),
  )
}

function portablePath(root: string, path: string): string {
  const rel = relative(root, path).split(sep).join('/')
  if (rel.length === 0 || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) {
    throw new Error(`sync path escapes its category root: ${rel}`)
  }
  return rel
}

function assertPatchHasNoInlineSecrets(text: string, path: string): void {
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*[\w-]*(?:api[-_]?key|token|secret|password|authorization)[\w-]*\s*:\s*(.*?)\s*$/i.exec(line)
    const value = match?.[1]
    const environmentExpression = value?.startsWith('!!js') === true && /\bprocess\.env(?:\.|\[)/.test(value)
    if (
      value !== undefined &&
      value !== '' &&
      value !== 'null' &&
      value !== "''" &&
      value !== '""' &&
      !environmentExpression &&
      !value.startsWith('${')
    ) {
      throw new Error(
        `sync refuses possible inline secret in ${path}; move it to the credential store and reference it`,
      )
    }
  }
}

function exportedPaths(value: unknown, result: string[] = []): string[] {
  if (typeof value === 'string' && value.startsWith('./')) result.push(value.slice(2))
  else if (Array.isArray(value)) value.forEach(child => exportedPaths(child, result))
  else if (value !== null && typeof value === 'object') {
    Object.values(value as Record<string, unknown>).forEach(child => exportedPaths(child, result))
  }
  return result
}

async function assertBuiltExports(root: string, pkg: PackageJson): Promise<void> {
  const paths = new Set(
    [
      ...(typeof pkg.main === 'string' ? [pkg.main] : []),
      ...(typeof pkg.module === 'string' ? [pkg.module] : []),
      ...exportedPaths(pkg.exports),
    ].map(path => path.replace(/^\.\//, '')),
  )
  if (paths.size === 0) throw new Error('private sync plugin has no built main/module/exports')
  for (const path of paths) {
    if (path.includes('*')) continue
    try {
      const info = await stat(resolve(root, path))
      if (!info.isFile()) throw new Error('not a file')
    } catch (error) {
      throw new Error(`private sync plugin is missing built export ${path}`, { cause: error })
    }
  }
}

async function tarBytes(root: string, files: readonly string[]): Promise<Uint8Array> {
  const stream = createTar({ cwd: root, prefix: 'package/', gzip: true, portable: true, noMtime: true }, [...files])
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array))
  return Buffer.concat(chunks)
}

async function assertNoPackageSymlinks(root: string, dir = root): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue
    const full = join(dir, entry.name)
    if (entry.isSymbolicLink())
      throw new Error(`private sync plugin archive refuses symlink ${portablePath(root, full)}`)
    if (entry.isDirectory()) await assertNoPackageSymlinks(root, full)
  }
}

/**
 * Build a private plugin archive without running lifecycle scripts.
 * @param root - local package root.
 * @param maxBytes - maximum compressed archive size.
 * @returns content-addressed prebuilt archive.
 */
export async function packPrivatePlugin(
  root: string,
  maxBytes = DEFAULT_LIMITS.maxPrivateBundleBytes,
): Promise<CollectedPrivateBlob> {
  const canonicalRoot = await realpath(root)
  const pkg = JSON.parse(await readFile(join(canonicalRoot, 'package.json'), 'utf8')) as PackageJson
  if (typeof pkg.name !== 'string' || pkg.name.length === 0)
    throw new Error('private sync plugin package.json has no name')
  await assertBuiltExports(canonicalRoot, pkg)
  await assertNoPackageSymlinks(canonicalRoot)
  const files = await packlist({
    path: canonicalRoot,
    package: pkg as Record<string, unknown>,
    isProjectRoot: false,
    edgesOut: new Map(),
  })
  for (const file of files) {
    const full = resolve(canonicalRoot, file)
    portablePath(canonicalRoot, full)
    if ((await lstat(full)).isSymbolicLink()) throw new Error(`private sync plugin archive refuses symlink ${file}`)
  }
  const content = await tarBytes(canonicalRoot, files)
  if (content.byteLength > maxBytes)
    throw new Error(`private sync plugin ${pkg.name} exceeds ${String(maxBytes)} bytes`)
  const digest = sha256(content)
  return { blobId: digest, sha256: digest, content, packageName: pkg.name }
}

function registrySource(name: string, version: string, lock: ProfileLock): RegistryPluginSource {
  const exact = lock.packages?.[`${name}@${version}`]
  const integrity = exact?.resolution?.integrity
  if (integrity === undefined) throw new Error(`sync cannot find registry integrity for ${name}@${version}`)
  return { kind: 'registry', package: name, version, integrity }
}

function gitSource(specifier: string): GitPluginSource | undefined {
  const match = GIT_SPECIFIER.exec(specifier)
  if (match === null) return undefined
  const repository = match[1]
  const commit = match[2]
  if (repository === undefined || commit === undefined || !FULL_COMMIT.test(commit)) {
    throw new Error(`sync Git plugin must be pinned to a full commit SHA: ${specifier}`)
  }
  return { kind: 'git', repository: repository.replace(/^git\+/, ''), commit: commit.toLowerCase() }
}

/**
 * Classify one installed dependency into an immutable portable source.
 * @param profileRoot - owning profile directory.
 * @param name - installed dependency name.
 * @param specifier - package manifest dependency specifier.
 * @param resolvedVersion - lockfile-resolved version.
 * @param lock - parsed pnpm lockfile.
 * @param maxPrivateBundleBytes - private archive size limit.
 * @returns immutable source descriptor and optional private blob.
 */
export async function classifyPluginSource(
  profileRoot: string,
  name: string,
  specifier: string,
  resolvedVersion: string,
  lock: ProfileLock,
  maxPrivateBundleBytes = DEFAULT_LIMITS.maxPrivateBundleBytes,
): Promise<{ source: PluginSourceDescriptor; blob?: CollectedPrivateBlob }> {
  const local = LOCAL_SPECIFIER.exec(specifier)
  if (local !== null) {
    const target = local[1]
    if (target === undefined || target.length === 0) throw new Error(`empty local plugin source for ${name}`)
    const blob = await packPrivatePlugin(resolve(profileRoot, target), maxPrivateBundleBytes)
    if (blob.packageName !== name) throw new Error(`local plugin ${name} package is named ${blob.packageName}`)
    return {
      source: { kind: 'private-bundle', blobId: blob.blobId, sha256: blob.sha256, size: blob.content.byteLength },
      blob,
    }
  }
  const git = gitSource(specifier)
  if (git !== undefined) return { source: git }
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(resolvedVersion)) {
    throw new Error(`sync registry plugin ${name} did not resolve to an exact version`)
  }
  return { source: registrySource(name, resolvedVersion, lock) }
}

async function readPortableFiles(root: string, limits: SyncCollectionLimits): Promise<SyncPortableFile[]> {
  const result: SyncPortableFile[] = []
  async function visit(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.cache') || entry.name.endsWith('.lock')) continue
      const full = join(dir, entry.name)
      if (entry.isSymbolicLink()) throw new Error(`sync refuses symlink ${portablePath(root, full)}`)
      if (entry.isDirectory()) await visit(full)
      else if (entry.isFile()) {
        if (result.length >= limits.maxItems) throw new Error(`sync item limit ${String(limits.maxItems)} exceeded`)
        const bytes = await readFile(full)
        if (bytes.byteLength > limits.maxFileBytes)
          throw new Error(`sync file ${portablePath(root, full)} exceeds size limit`)
        result.push({ path: portablePath(root, full), sha256: sha256(bytes), content: bytes.toString('base64') })
      }
    }
  }
  try {
    await visit(root)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  return result.sort((a, b) => a.path.localeCompare(b.path))
}

async function collectProfile(
  root: string,
  limits: SyncCollectionLimits,
  homePatch?: string,
): Promise<{ profile: SyncProfileManifest; blobs: CollectedPrivateBlob[] }> {
  const id = root.split(sep).at(-1) ?? 'profile'
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as PackageJson
  const dependencyNames = Object.keys(pkg.dependencies ?? {})
  const lockText = await readFile(join(root, 'pnpm-lock.yaml'), 'utf8').catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && dependencyNames.length === 0) return undefined
    throw new Error(`sync cannot collect profile ${id}: pnpm-lock.yaml is missing or unreadable`, { cause: error })
  })
  const lock = lockText === undefined ? {} : parseYaml(lockText) as ProfileLock
  const patchText = await readFile(join(root, 'cordis.patch.yml'), 'utf8').catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  })
  assertPatchHasNoInlineSecrets(patchText, `${id}/cordis.patch.yml`)
  const importer = lock.importers?.['.']?.dependencies ?? {}
  const plugins: SyncPluginDescriptor[] = []
  const blobs: CollectedPrivateBlob[] = []
  for (const [name, specifier] of Object.entries(pkg.dependencies ?? {})) {
    const resolvedVersion = importer[name]?.version ?? specifier
    const classified = await classifyPluginSource(
      root,
      name,
      specifier,
      resolvedVersion,
      lock,
      limits.maxPrivateBundleBytes,
    )
    if (classified.blob !== undefined) blobs.push(classified.blob)
    const installedPackage = JSON.parse(
      await readFile(join(root, 'node_modules', name, 'package.json'), 'utf8'),
    ) as PackageJson
    plugins.push({
      name,
      source: classified.source,
      enabled: pkg.dsh?.profile?.bundles?.includes(name) ?? false,
      lifecycleScripts: lifecycleScripts(installedPackage),
    })
  }
  return {
    profile: {
      id,
      bundleOrder: [...(pkg.dsh?.profile?.bundles ?? [])],
      profilePatch: patchText,
      ...(homePatch === undefined ? {} : { homePatch }),
      plugins: plugins.sort((a, b) => a.name.localeCompare(b.name)),
    },
    blobs,
  }
}

/**
 * Collect only explicitly enabled categories; known volatile or secret-bearing roots are never traversed.
 * @param options - roots, selections, categories, and limits.
 * @returns portable manifest plus separately encrypted private blobs.
 * @throws When an existing profile or plugin cannot be collected completely; an absent category root remains empty.
 */
export async function collectSyncManifest(options: SyncCollectionOptions): Promise<CollectedSyncManifest> {
  const limits = { ...DEFAULT_LIMITS, ...options.limits }
  const categories = new Set(options.categories)
  const profiles: SyncProfileManifest[] = []
  const privateBlobs: CollectedPrivateBlob[] = []
  if (categories.has('profiles') || categories.has('plugins')) {
    const profileRoot = join(options.dshHome, 'profiles')
    const homePatch = await readFile(join(options.dshHome, 'cordis.patch.yml'), 'utf8').catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    })
    if (homePatch !== undefined) assertPatchHasNoInlineSecrets(homePatch, '$DSH_HOME/cordis.patch.yml')
    const entries = await readdir(profileRoot, { withFileTypes: true }).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    })
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === 'node_modules') continue
      const collected = await collectProfile(join(profileRoot, entry.name), limits, homePatch)
      profiles.push(collected.profile)
      privateBlobs.push(...collected.blobs)
    }
  }
  if (profiles.length + privateBlobs.length > limits.maxItems) throw new Error('sync item limit exceeded')
  const manifest: SyncManifestV1 = {
    version: 1,
    createdAt: new Date().toISOString(),
    sourceDeviceId: options.sourceDeviceId,
    categories: [...categories].sort(),
    profiles: profiles.sort((a, b) => a.id.localeCompare(b.id)),
    skills: categories.has('skills') ? await readPortableFiles(join(options.dshHome, 'skills'), limits) : [],
    presets: categories.has('presets') ? await readPortableFiles(join(options.dshHome, '.agent-presets'), limits) : [],
    settings: categories.has('settings') ? [...(options.settings ?? [])] : [],
    credentialSelections: categories.has('credentials') ? [...(options.credentialSelections ?? [])] : [],
    credentials: categories.has('credentials') ? [...(options.credentials ?? [])] : [],
  }
  const bytes = Buffer.byteLength(JSON.stringify(manifest))
  if (bytes > limits.maxManifestBytes) throw new Error(`sync manifest exceeds ${String(limits.maxManifestBytes)} bytes`)
  return { manifest, privateBlobs }
}

/**
 * Validate an archive entry before extracting an approved private bundle.
 * @param path - archive-relative entry path.
 * @param type - tar entry type.
 */
export function assertSafeArchiveEntry(path: string, type: string): void {
  const normalized = path.replaceAll('\\', '/')
  if (normalized.startsWith('/') || normalized.split('/').includes('..')) throw new Error(`unsafe archive path ${path}`)
  if (type === 'SymbolicLink' || type === 'Link') throw new Error(`unsafe archive link ${path}`)
  if (!normalized.startsWith('package/')) throw new Error(`private bundle entry is outside package/: ${path}`)
}

/**
 * Cast already-parsed YAML/JSON config content only after JSON compatibility.
 * @param value - parsed configuration value.
 * @returns JSON-compatible clone.
 */
export function asSyncJsonValue(value: unknown): SyncJsonValue {
  return JSON.parse(JSON.stringify(value)) as SyncJsonValue
}
