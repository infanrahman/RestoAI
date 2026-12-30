import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Tailwind v4 puts every rule inside CSS cascade layers (@layer).
 * Old Android WebViews (Android 8 / Chrome 69) do not know @layer and skip
 * all of it, so the app shows unstyled text. This removes the layer wrappers.
 * Rule order is kept, so normal styles still win in the same way.
 */
const stripCssLayers = (css: string): string => {
  const findBlockEnd = (start: number): number => {
    let depth = 0
    for (let i = start; i < css.length; i += 1) {
      const ch = css[i]
      if (ch === '{') depth += 1
      else if (ch === '}') {
        depth -= 1
        if (depth === 0) return i
      }
    }
    return -1
  }

  let out = ''
  let i = 0
  while (i < css.length) {
    if (css.startsWith('@layer', i)) {
      let j = i + '@layer'.length
      while (j < css.length && /[\w\-,. \t\n]/.test(css[j])) j += 1
      if (css[j] === '{') {
        const end = findBlockEnd(j)
        if (end === -1) { out += css.slice(i); break }
        out += stripCssLayers(css.slice(j + 1, end))
        i = end + 1
        continue
      }
      if (css[j] === ';') { i = j + 1; continue }
    }
    out += css[i]
    i += 1
  }
  return out
}

/**
 * Chrome 69 drops every rule whose selector contains :where(). Swapping it for
 * :-webkit-any() (the old alias of :is()) keeps those rules alive on the tablet.
 */
const replaceWhereSelector = (css: string): string => css.replace(/:where\(/g, ':-webkit-any(')

/** Convert #rgb / #rrggbb / #rrggbbaa to an rgb triplet. */
const hexToRgb = (hex: string): [number, number, number] | null => {
  let h = hex.replace('#', '').trim()
  if (h.length === 3) h = h.split('').map(c => c + c).join('')
  if (h.length !== 6 && h.length !== 8) return null
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16)
  return [n(0), n(2), n(4)]
}

/**
 * Tailwind v4 writes every translucent colour as color-mix(in oklab, ...).
 * Chrome 69 cannot read that, so those backgrounds and borders vanish. This
 * turns them into plain rgba() using the palette values in the same stylesheet.
 */
const resolveColorMix = (css: string): string => {
  const palette = new Map<string, string>()
  const decl = /--color-([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})/g
  let match: RegExpExecArray | null
  while ((match = decl.exec(css)) !== null) palette.set(match[1], match[2])

  const toRgba = (name: string, percent: string): string | null => {
    const hex = palette.get(name)
    if (!hex) return null
    const rgb = hexToRgb(hex)
    if (!rgb) return null
    const alpha = Math.min(1, Math.max(0, Number(percent) / 100))
    return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Number(alpha.toFixed(3))})`
  }

  return css
    .replace(
      /color-mix\(\s*in oklab,\s*var\(--color-([a-z0-9-]+)\)\s*([\d.]+)%\s*,\s*transparent\s*\)/g,
      (m, name: string, percent: string) => toRgba(name, percent) ?? m,
    )
    .replace(
      /color-mix\(\s*in oklab,\s*transparent\s*([\d.]+)%\s*,\s*var\(--color-([a-z0-9-]+)\)\s*\)/g,
      (m, percent: string, name: string) => toRgba(name, String(100 - Number(percent))) ?? m,
    )
    .replace(
      /color-mix\(\s*in oklab,\s*currentcolor\s*([\d.]+)%\s*,\s*transparent\s*\)/g,
      (_m, percent: string) => `rgba(128,128,128,${Number((Number(percent) / 100).toFixed(3))})`,
    )
}

/**
 * Chrome 69 has no gap support in flexbox, so every flex row (headers, toolbars,
 * cards, menus) renders with its items touching. Grid gap still works.
 * This adds margin based fallbacks for the gap utilities, only for the old
 * WebView (the @supports test is false on modern Chrome, true on Chrome 69).
 */
const addFlexGapFallback = (css: string): string => {
  const GATE = '@supports not (aspect-ratio: 1 / 1)'
  const toMargins = (selector: string, decls: string): string => {
    const read = (name: string) => {
      const m = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;}]+)`).exec(decls)
      return m ? m[1].trim() : null
    }
    const gap = read('gap')
    let column = read('column-gap')
    let row = read('row-gap')
    if (gap) {
      // A single value or a calc()/var() expression is the same for both axes.
      const parts = gap.includes('(') ? [gap] : gap.split(/\s+/)
      column = column || parts[0]
      row = row || parts[1] || parts[0]
    }
    const targets = selector
      .split(',')
      .map(s => s.trim())
            .filter(s => s.includes('.') && !s.includes(':where'))
    if (targets.length === 0) return ''

    const base = targets.map(s => `${s}:not(.grid):not(.inline-grid)`).join(', ')
    const column1 = targets.map(s => `${s}.flex-col`).join(', ')
    const column2 = targets.map(s => `${s}.flex-col-reverse`).join(', ')
    let out = ''
    if (column) out += `${base} > * + *{margin-left:${column}}`
    if (row) out += `${column1} > * + *,${column2} > * + *{margin-left:0;margin-top:${row}}`
    return out ? `${GATE}{${out}}` : ''
  }

  return css.replace(/([^{}]+)\{([^{}]*)\}/g, (whole, selector: string, decls: string) => {
    if (!/(^|;)\s*(gap|column-gap|row-gap)\s*:/.test(decls)) return whole
    if (selector.trim().startsWith('@')) return whole
    const extra = toMargins(selector, decls)
    return extra ? whole + extra : whole
  })
}

const legacyWebviewCss = (): Plugin => ({
  name: 'legacy-webview-css',
  enforce: 'post',
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type === 'asset' && file.fileName.endsWith('.css')) {
        file.source = addFlexGapFallback(
          resolveColorMix(replaceWhereSelector(stripCssLayers(String(file.source)))),
        )
      }
    }
  },
})

// Split large, rarely-changing vendor libraries into their own chunks so the main
// bundle stays small and Rollup has less work per chunk.
const VENDOR_CHUNKS: Record<string, string[]> = {
  'vendor-react': ['react', 'react-dom', 'react-router', 'react-router-dom', 'scheduler'],
  'vendor-charts': ['recharts', 'd3-'],
  'vendor-pdf': ['jspdf', 'jspdf-autotable', 'html2canvas'],
  'vendor-excel': ['exceljs', 'xlsx'],
  'vendor-db': ['dexie', 'dexie-react-hooks'],
  'vendor-ui': ['framer-motion', 'lucide-react'],
  'vendor-i18n': ['i18next', 'react-i18next', 'i18next-browser-languagedetector'],
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), legacyWebviewCss()],
  base: './',
  css: {
    // Tailwind v4 emits oklch()/color-mix()/@property, which Chrome 69 cannot read.
    // Lightning CSS converts them to plain rgb()/rgba() fallbacks for old WebViews.
    transformer: 'lightningcss',
    lightningcss: { targets: { chrome: 69 << 16 } },
  },
  build: {
    // Old Android tablets (Android 8, Chrome 69 WebView) cannot parse modern syntax
    // such as optional chaining, so the bundle is transpiled down to Chrome 69.
    target: 'chrome69',
    // Previously false: stale hashed assets (and zips written by zip_*.py) piled up in
    // dist/ across builds (~940 MB / 8.8k files) and electron-builder packed all of it.
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          const pkgPath = id.split('node_modules/').pop()!.replace(/\\/g, '/')
          for (const [chunk, pkgs] of Object.entries(VENDOR_CHUNKS)) {
            if (pkgs.some(p => (p.endsWith('-') ? pkgPath.startsWith(p) : pkgPath.startsWith(p + '/')))) {
              return chunk
            }
          }
          return undefined
        },
      },
    },
  },
})
