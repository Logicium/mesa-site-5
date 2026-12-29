/**
 * Spreadsheet → products. The service turns the file into rows; this module
 * guesses which column is which, spots section-heading rows, and plans the
 * products so the owner sees exactly what will land before importing.
 *
 * Built against real stockist order forms: multi-sheet workbooks, a title
 * row above the headers, prices in several currencies, heading rows like
 * "CRYX" with nothing else on them, and columns we do not care about.
 */
import type { ShopProductInput } from './contentClient'

export type ImportCell = string | number | null
export interface ImportSheet { name: string; rows: ImportCell[][]; truncated?: boolean }

export type ImportField = 'name' | 'sku' | 'price' | 'description' | 'category' | 'subcategory' | 'inventory' | 'image'
export const IMPORT_FIELDS: Array<{ key: ImportField; label: string; hint: string; required?: boolean }> = [
  { key: 'name', label: 'Product name', hint: 'What the card is called', required: true },
  { key: 'price', label: 'Price', hint: 'Numbers or "$12.99"; pick the column in your shop currency', required: true },
  { key: 'sku', label: 'SKU', hint: 'Used to match products you import again; made from the name when missing' },
  { key: 'description', label: 'Description', hint: 'Optional blurb under the name' },
  { key: 'category', label: 'Category', hint: 'Groups products in the shop and the header menu' },
  { key: 'subcategory', label: 'Subcategory', hint: 'Optional second level, "Apparel / Hats"' },
  { key: 'inventory', label: 'Stock', hint: 'Units on hand; blank means unlimited' },
  { key: 'image', label: 'Image URL', hint: 'A web address of the photo' },
]

export interface ImportMapping {
  /** 0-based index of the header row in the sheet. */
  headerRow: number
  columns: Partial<Record<ImportField, number>>
  /** Rows carrying only a name (no price, no SKU) become the category of the rows under them. */
  headingsAsCategories: boolean
}

const cellText = (c: ImportCell) => (c === null ? '' : String(c)).trim()
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** First row whose cells are mostly short text labels and at least two are filled. */
export function detectHeaderRow(rows: ImportCell[][]): number {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const row = rows[i] ?? []
    const filled = row.filter(c => cellText(c) !== '')
    if (filled.length < 2) continue
    const texty = filled.filter(c => typeof c === 'string' && c.length <= 40).length
    if (texty / filled.length >= 0.8) return i
  }
  return 0
}

export function headersOf(rows: ImportCell[][], headerRow: number): string[] {
  const row = rows[headerRow] ?? []
  const width = Math.max(...rows.slice(0, 50).map(r => r.length), row.length)
  return Array.from({ length: width }, (_, i) => cellText(row[i] ?? null) || `Column ${i + 1}`)
}

interface Rule { field: ImportField; words: string[]; avoid?: string[] }
const RULES: Rule[] = [
  { field: 'sku', words: ['sku', 'sku code', 'item code', 'product code', 'code', 'item number', 'item no', 'part number', 'model', 'id'], avoid: ['commodity', 'barcode', 'bar code', 'upc', 'ean'] },
  { field: 'name', words: ['product name', 'item name', 'name', 'product', 'item', 'title'], avoid: ['code', 'number', 'type', 'brand'] },
  { field: 'price', words: ['retail price', 'msrp', 'rrp', 'price', 'retail', 'unit price', 'sell price'], avoid: ['cost', 'wholesale', 'trade', 'net', 'discount'] },
  { field: 'description', words: ['description', 'details', 'notes', 'blurb', 'summary', 'about'] },
  { field: 'category', words: ['category', 'department', 'collection', 'range', 'faction', 'group', 'section', 'type'], avoid: ['sub'] },
  { field: 'subcategory', words: ['subcategory', 'sub category', 'sub type', 'subtype', 'style', 'variant'] },
  { field: 'inventory', words: ['stock', 'inventory', 'qty on hand', 'on hand', 'available', 'quantity'], avoid: ['order', 'min', 'case', 'pack'] },
  { field: 'image', words: ['image url', 'image', 'photo', 'picture', 'img', 'thumbnail'] },
]

/**
 * Best-guess column for each field. Prices prefer the column that names the
 * shop's currency ("Retail Price USD") when the sheet lists several.
 */
export function guessMapping(headers: string[], currency: string): Partial<Record<ImportField, number>> {
  const out: Partial<Record<ImportField, number>> = {}
  const taken = new Set<number>()
  const normalized = headers.map(norm)

  for (const rule of RULES) {
    let best = -1
    let bestScore = 0
    normalized.forEach((h, i) => {
      if (taken.has(i) || !h) return
      if (rule.avoid?.some(a => h.includes(a))) return
      let score = 0
      for (let w = 0; w < rule.words.length; w++) {
        const word = rule.words[w] as string
        if (h === word) score = Math.max(score, 100 - w)
        else if (h.includes(word)) score = Math.max(score, 50 - w)
      }
      if (rule.field === 'price' && score > 0) {
        const code = currency.toLowerCase()
        if (h.includes(code)) score += 30
        else if (/\b(usd|gbp|eur|euro|cad|aud|mxn)\b/.test(h)) score -= 10
      }
      if (score > bestScore) { bestScore = score; best = i }
    })
    if (best >= 0) { out[rule.field] = best; taken.add(best) }
  }
  return out
}

/** "$12.99", "12,99", 12.99 → 1299. Null when it is not a price. */
export function parsePriceCents(v: ImportCell): number | null {
  if (v === null) return null
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null
  let s = v.replace(/[^\d.,-]/g, '')
  if (!s) return null
  // "1.234,56" (EU) vs "1,234.56" (US): the last separator is the decimal mark.
  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.')
  else s = s.replace(/,/g, '')
  const n = parseFloat(s)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null
}

function parseStock(v: ImportCell): number | undefined {
  if (v === null || v === '') return undefined
  const n = typeof v === 'number' ? v : parseInt(String(v).replace(/[^\d-]/g, ''), 10)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined
}

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}

/** "CRYX" → "Cryx"; mixed case is left exactly as the owner typed it. */
function headingCase(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim()
  if (t.length > 1 && t === t.toUpperCase() && /[A-Z]/.test(t)) {
    return t.toLowerCase().replace(/(^|[\s:/(-])([a-z])/g, (_, p, c: string) => p + c.toUpperCase())
  }
  return t
}

export interface PlannedRow {
  row: number
  product: ShopProductInput
  status: 'new' | 'update' | 'skip'
  /** Why a row is skipped. */
  reason?: string
}

export interface ImportPlan {
  rows: PlannedRow[]
  newCount: number
  updateCount: number
  skipCount: number
  headings: string[]
}

export function planImport(
  sheet: ImportSheet,
  mapping: ImportMapping,
  opts: { currency: string; existingSkus: Iterable<string>; updateExisting: boolean },
): ImportPlan {
  const cols = mapping.columns
  const existing = new Set([...opts.existingSkus].map(s => s.toLowerCase()))
  const usedSkus = new Set<string>()
  const rows: PlannedRow[] = []
  const headings: string[] = []
  let heading = ''
  let newCount = 0, updateCount = 0, skipCount = 0

  const get = (r: ImportCell[], f: ImportField): ImportCell => {
    const i = cols[f]
    return i === undefined ? null : (r[i] ?? null)
  }
  const mappedIdx = Object.values(cols).filter((v): v is number => v !== undefined)

  for (let i = mapping.headerRow + 1; i < sheet.rows.length; i++) {
    const r = sheet.rows[i] ?? []
    const name = cellText(get(r, 'name'))
    if (!name) continue

    // A heading row: a name and nothing else of substance on the row.
    const othersEmpty = r.every((c, idx) => idx === cols.name || cellText(c) === '' || (!mappedIdx.includes(idx) && cellText(c) === ''))
    const noPrice = cellText(get(r, 'price')) === ''
    const noSku = cols.sku === undefined || cellText(get(r, 'sku')) === ''
    if (mapping.headingsAsCategories && noPrice && noSku && othersEmpty) {
      heading = headingCase(name)
      if (!headings.includes(heading)) headings.push(heading)
      continue
    }

    const priceCents = parsePriceCents(get(r, 'price'))
    if (priceCents === null) {
      rows.push({ row: i + 1, product: { sku: '', name, priceCents: 0 }, status: 'skip', reason: 'No price' })
      skipCount++
      continue
    }

    let sku = cellText(get(r, 'sku'))
    if (!sku) sku = slugify(name) || `item-${i + 1}`
    const key = sku.toLowerCase()
    if (usedSkus.has(key)) {
      rows.push({ row: i + 1, product: { sku, name, priceCents }, status: 'skip', reason: `Duplicate SKU ${sku} in the sheet` })
      skipCount++
      continue
    }
    usedSkus.add(key)

    const catCol = cellText(get(r, 'category'))
    const sub = cellText(get(r, 'subcategory'))
    const base = catCol || (mapping.headingsAsCategories ? heading : '')
    const category = [base, sub].filter(Boolean).join(' / ') || undefined
    const description = cellText(get(r, 'description')) || undefined
    const image = cellText(get(r, 'image'))
    const imageUrl = /^https?:\/\//i.test(image) ? image : undefined
    const inventory = parseStock(get(r, 'inventory'))

    const product: ShopProductInput = {
      sku: sku.slice(0, 80),
      name: name.slice(0, 200),
      priceCents,
      currency: opts.currency,
      ...(description ? { description: description.slice(0, 4000) } : {}),
      ...(category ? { category: category.slice(0, 160) } : {}),
      ...(inventory !== undefined ? { inventory } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      active: true,
    }

    if (existing.has(key)) {
      if (opts.updateExisting) { rows.push({ row: i + 1, product, status: 'update' }); updateCount++ }
      else { rows.push({ row: i + 1, product, status: 'skip', reason: 'Already in your shop' }); skipCount++ }
    } else {
      rows.push({ row: i + 1, product, status: 'new' })
      newCount++
    }
  }
  return { rows, newCount, updateCount, skipCount, headings }
}
