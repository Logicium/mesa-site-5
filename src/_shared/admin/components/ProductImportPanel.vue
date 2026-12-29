<script setup lang="ts">
/**
 * Import products from a spreadsheet: pick the file, confirm which column
 * is which, see exactly what will be created or updated, then import.
 * Works with the messy real thing (stockist order forms, several sheets, a
 * title row, prices in three currencies, heading rows between sections).
 */
import { computed, reactive, ref, watch } from 'vue'
import { contentClient, type ShopProductDTO } from '../../platform/contentClient'
import {
  IMPORT_FIELDS, detectHeaderRow, guessMapping, headersOf, planImport,
  type ImportField, type ImportMapping, type ImportPlan, type ImportSheet,
} from '../../platform/productImport'
import OverlayPanel from './OverlayPanel.vue'
import { useToast } from '../composables/useToast'

const props = defineProps<{
  modelValue: boolean
  siteId: string
  currency: string
  products: ShopProductDTO[]
}>()
const emit = defineEmits<{ 'update:modelValue': [v: boolean]; imported: [result: { created: number; updated: number; skipped: number }] }>()
const toast = useToast()

const open = computed({ get: () => props.modelValue, set: v => emit('update:modelValue', v) })

const fileEl = ref<HTMLInputElement | null>(null)
const fileName = ref('')
const parsing = ref(false)
const importing = ref(false)
const error = ref<string | null>(null)
const sheets = ref<ImportSheet[]>([])
const sheetIndex = ref(0)
const mapping = reactive<ImportMapping>({ headerRow: 0, columns: {}, headingsAsCategories: true })
const updateExisting = ref(false)
const showSkipped = ref(false)

const sheet = computed(() => sheets.value[sheetIndex.value] ?? null)
const headers = computed(() => (sheet.value ? headersOf(sheet.value.rows, mapping.headerRow) : []))
const columnOptions = computed(() => headers.value.map((h, i) => ({ value: i, label: h })))

const plan = computed<ImportPlan | null>(() => {
  if (!sheet.value || mapping.columns.name === undefined || mapping.columns.price === undefined) return null
  return planImport(sheet.value, mapping, {
    currency: props.currency,
    existingSkus: props.products.map(p => p.sku),
    updateExisting: updateExisting.value,
  })
})
const willImport = computed(() => plan.value?.rows.filter(r => r.status !== 'skip') ?? [])
const preview = computed(() => willImport.value.slice(0, 8))
const skipped = computed(() => plan.value?.rows.filter(r => r.status === 'skip') ?? [])

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result ?? ''))
    fr.onerror = () => reject(fr.error ?? new Error('Could not read the file'))
    fr.readAsDataURL(file)
  })
}

function reset() {
  sheets.value = []
  sheetIndex.value = 0
  fileName.value = ''
  error.value = null
  mapping.headerRow = 0
  mapping.columns = {}
  showSkipped.value = false
}

async function onPick(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  parsing.value = true
  error.value = null
  try {
    const base64 = (await readAsDataUrl(file)).split(',')[1] ?? ''
    const res = await contentClient.shopImportParse(props.siteId, file.name, base64)
    sheets.value = res.sheets
    fileName.value = file.name
    pickSheet(0)
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    parsing.value = false
    if (fileEl.value) fileEl.value.value = ''
  }
}

/** Fresh guesses whenever the sheet (or header row) changes. */
function pickSheet(i: number) {
  sheetIndex.value = i
  const s = sheets.value[i]
  if (!s) return
  mapping.headerRow = detectHeaderRow(s.rows)
  mapping.columns = guessMapping(headersOf(s.rows, mapping.headerRow), props.currency)
}
watch(() => mapping.headerRow, () => {
  if (sheet.value) mapping.columns = guessMapping(headers.value, props.currency)
})

function setColumn(field: ImportField, value: string) {
  const next = { ...mapping.columns }
  if (value === '') delete next[field]
  else next[field] = Number(value)
  mapping.columns = next
}

const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: props.currency }).format(cents / 100)

async function runImport() {
  if (!plan.value || !willImport.value.length) return
  importing.value = true
  error.value = null
  try {
    const result = await contentClient.shopImportProducts(props.siteId, willImport.value.map(r => r.product), updateExisting.value)
    toast.success(`Imported ${result.created} new product${result.created === 1 ? '' : 's'}${result.updated ? `, updated ${result.updated}` : ''}.`)
    emit('imported', result)
    reset()
    open.value = false
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <OverlayPanel v-model="open" title="Import products from a spreadsheet" width="min(920px, calc(100vw - 2rem))">
    <div class="imp">
      <!-- Step 1: the file -->
      <section class="imp__step">
        <div class="imp__row">
          <div>
            <h3 class="imp__h">1. Your spreadsheet</h3>
            <p class="imp__hint">Excel or CSV. An inventory list, a stockist order form, a price list: anything with one product per row.</p>
          </div>
          <label class="adm-btn adm-btn--primary adm-btn--sm imp__pick">
            {{ parsing ? 'Reading…' : (fileName ? 'Choose another' : 'Choose file') }}
            <input ref="fileEl" type="file" accept=".xlsx,.xls,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden :disabled="parsing" @change="onPick" />
          </label>
        </div>
        <p v-if="fileName" class="imp__file">{{ fileName }}<span v-if="sheet"> · {{ sheet.rows.length }} rows</span><span v-if="sheet?.truncated"> (first 5,000 shown)</span></p>
        <p v-if="error" class="adm-msg-err">{{ error }}</p>
      </section>

      <template v-if="sheet">
        <!-- Step 2: which sheet, which columns -->
        <section class="imp__step">
          <h3 class="imp__h">2. Columns</h3>
          <div class="imp__grid">
            <label v-if="sheets.length > 1" class="adm-field">
              <span>Sheet</span>
              <select class="adm-input" :value="sheetIndex" @change="pickSheet(Number(($event.target as HTMLSelectElement).value))">
                <option v-for="(s, i) in sheets" :key="s.name" :value="i">{{ s.name }} ({{ s.rows.length }})</option>
              </select>
            </label>
            <label class="adm-field">
              <span>Header row</span>
              <input class="adm-input" type="number" min="1" :max="sheet.rows.length" :value="mapping.headerRow + 1" @change="mapping.headerRow = Math.max(0, Number(($event.target as HTMLInputElement).value) - 1)" />
            </label>
          </div>
          <div class="imp__grid imp__grid--fields">
            <label v-for="f in IMPORT_FIELDS" :key="f.key" class="adm-field" :title="f.hint">
              <span>{{ f.label }}<em v-if="f.required"> required</em></span>
              <select class="adm-input" :value="mapping.columns[f.key] ?? ''" @change="setColumn(f.key, ($event.target as HTMLSelectElement).value)">
                <option value="">{{ f.required ? 'Pick a column' : 'Not in this sheet' }}</option>
                <option v-for="c in columnOptions" :key="c.value" :value="c.value">{{ c.label }}</option>
              </select>
            </label>
          </div>
          <div class="imp__options">
            <label class="imp__check"><input v-model="mapping.headingsAsCategories" type="checkbox" /> Treat rows that only carry a name as section headings, and use them as the category for the rows below</label>
            <label class="imp__check"><input v-model="updateExisting" type="checkbox" /> Update products that already exist (matched by SKU), instead of skipping them</label>
          </div>
          <p v-if="plan?.headings.length" class="imp__hint">Headings found: {{ plan.headings.slice(0, 8).join(', ') }}<span v-if="plan.headings.length > 8"> and {{ plan.headings.length - 8 }} more</span></p>
        </section>

        <!-- Step 3: what will happen -->
        <section class="imp__step">
          <h3 class="imp__h">3. Preview</h3>
          <p v-if="!plan" class="imp__hint">Pick the name and price columns to see the preview.</p>
          <template v-else>
            <p class="imp__counts">
              <strong>{{ plan.newCount }}</strong> new<template v-if="plan.updateCount"> · <strong>{{ plan.updateCount }}</strong> updated</template><template v-if="plan.skipCount"> · {{ plan.skipCount }} skipped</template>
            </p>
            <table v-if="preview.length" class="imp__table">
              <thead><tr><th>SKU</th><th>Name</th><th>Category</th><th>Price</th><th>Stock</th><th /></tr></thead>
              <tbody>
                <tr v-for="r in preview" :key="r.row">
                  <td class="imp__mono">{{ r.product.sku }}</td>
                  <td>{{ r.product.name }}</td>
                  <td class="imp__muted">{{ r.product.category || '' }}</td>
                  <td>{{ money(r.product.priceCents) }}</td>
                  <td class="imp__muted">{{ r.product.inventory === undefined ? 'unlimited' : r.product.inventory }}</td>
                  <td><span class="adm-badge" :class="r.status === 'update' ? 'adm-badge--warn' : 'adm-badge--ok'">{{ r.status }}</span></td>
                </tr>
              </tbody>
            </table>
            <p v-if="willImport.length > preview.length" class="imp__hint">and {{ willImport.length - preview.length }} more.</p>
            <p v-if="!willImport.length" class="imp__hint">Nothing to import with these settings.</p>
            <div v-if="skipped.length" class="imp__skipped">
              <button type="button" class="adm-btn adm-btn--ghost adm-btn--sm" @click="showSkipped = !showSkipped">
                {{ showSkipped ? 'Hide' : 'Show' }} skipped rows ({{ skipped.length }})
              </button>
              <ul v-if="showSkipped">
                <li v-for="r in skipped.slice(0, 40)" :key="r.row"><span class="imp__mono">Row {{ r.row }}</span> {{ r.product.name }} <span class="imp__muted">· {{ r.reason }}</span></li>
                <li v-if="skipped.length > 40" class="imp__muted">and {{ skipped.length - 40 }} more</li>
              </ul>
            </div>
          </template>
        </section>
      </template>
    </div>

    <template #footer>
      <div class="imp__footer">
        <span class="imp__hint">Photos are not imported; add them to each product after.</span>
        <div class="imp__actions">
          <button type="button" class="adm-btn adm-btn--ghost" @click="open = false">Cancel</button>
          <button type="button" class="adm-btn adm-btn--primary" :disabled="importing || !willImport.length" @click="runImport">
            {{ importing ? 'Importing…' : `Import ${willImport.length || ''} product${willImport.length === 1 ? '' : 's'}` }}
          </button>
        </div>
      </div>
    </template>
  </OverlayPanel>
</template>

<style scoped>
.imp { display: grid; gap: 1.4rem; }
.imp__step { display: grid; gap: 0.7rem; }
.imp__row { display: flex; justify-content: space-between; gap: 1rem; align-items: flex-start; flex-wrap: wrap; }
.imp__h { margin: 0; font-size: 0.98rem; }
.imp__hint { margin: 0; font-size: 0.82rem; color: var(--adm-text-muted); }
.imp__file { margin: 0; font-size: 0.85rem; }
.imp__pick { cursor: pointer; flex-shrink: 0; }
.imp__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 0.6rem 0.9rem; }
.imp__grid .adm-field { margin: 0; }
.imp__grid .adm-field > span { font-size: 0.78rem; color: var(--adm-text-muted); }
.imp__grid .adm-field > span em { font-style: normal; color: var(--adm-accent-deep); }
.imp__options { display: grid; gap: 0.4rem; }
.imp__check { display: flex; gap: 0.5rem; align-items: flex-start; font-size: 0.85rem; color: var(--adm-text); }
.imp__check input { margin-top: 0.2rem; }
.imp__counts { margin: 0; font-size: 0.9rem; }
.imp__table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
.imp__table th, .imp__table td { text-align: left; padding: 0.4rem 0.5rem; border-bottom: 1px solid var(--adm-border); vertical-align: top; }
.imp__table th { font-size: 0.72rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--adm-text-muted); font-weight: 600; }
.imp__mono { font-family: var(--adm-font-mono, monospace); font-size: 0.8rem; }
.imp__muted { color: var(--adm-text-muted); }
.imp__skipped ul { list-style: none; margin: 0.5rem 0 0; padding: 0; display: grid; gap: 0.25rem; font-size: 0.82rem; }
.imp__footer { display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap; }
.imp__actions { display: flex; gap: 0.5rem; }
</style>
