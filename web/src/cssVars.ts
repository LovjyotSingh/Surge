import type { CSSProperties } from 'react'

/**
 * CSS custom properties for a `style` prop. React writes them through the CSSOM (style.setProperty), which the strict
 * CSP allows: it blocks only style attributes in markup and inline <style> elements.
 */
export function cssVars(vars: Record<`--${string}`, string | number>): CSSProperties {
  return vars as CSSProperties
}
