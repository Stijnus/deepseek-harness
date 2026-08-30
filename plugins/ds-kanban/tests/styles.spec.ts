import { describe, expect, it } from 'vitest'
import { styles } from '../src/client/styles.ts'

describe('responsive and accessible styles', () => {
  it('defines narrow layouts, visible focus, tokens, and reduced motion', () => {
    expect(styles).toMatch(/@media\s*\(max-width:/u)
    expect(styles).toMatch(/focus-visible/u)
    expect(styles).toMatch(/prefers-reduced-motion/u)
    expect(styles).toMatch(/var\(--/u)
  })
})
