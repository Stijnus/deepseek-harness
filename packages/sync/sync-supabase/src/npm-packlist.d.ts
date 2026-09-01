declare module 'npm-packlist' {
  interface PackTree {
    readonly path: string
    readonly package: Record<string, unknown>
    readonly isProjectRoot: boolean
    readonly edgesOut: Map<string, unknown>
  }
  export default function packlist(tree: PackTree): Promise<string[]>
}
