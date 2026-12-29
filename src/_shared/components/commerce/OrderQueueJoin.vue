<script setup lang="ts">
/**
 * The staff page for the live order queue: ask for the invite text, or step
 * out, with the kitchen's queue code. Once the invite thread exists on their
 * phone that thread does both jobs (YES, OUT, IN), so this page is mostly the
 * way in the first time.
 */
import { computed, onMounted, ref } from 'vue'
import { apiClient } from '../../platform/apiClient'
import { DEMO_MODE, PLATFORM_SLUG } from '../../platform/config'
import { formatPhone, smsHref } from '../../platform/phone'
import type { OrderQueueInfoDTO } from '../../platform/contentClient'

const slug = PLATFORM_SLUG || (DEMO_MODE ? 'demo' : '')

const info = ref<OrderQueueInfoDTO | null>(null)
const loading = ref(true)
const phone = ref('')
const code = ref('')
const busy = ref<'join' | 'leave' | null>(null)
const error = ref<string | null>(null)
const result = ref<'invited' | 'active' | 'left' | null>(null)

const number = computed(() => info.value?.number ?? '')
const ready = computed(() => phone.value.replace(/\D/g, '').length >= 10 && code.value.trim().length >= 6)

/** The service's error text arrives wrapped in the client's "API POST … 403: {json}" line. */
function reason(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e)
  try {
    const body = JSON.parse(text.slice(text.indexOf('{'))) as { message?: string | string[] }
    return [body.message].flat().filter(Boolean).join(' ') || text
  } catch {
    return text
  }
}

async function submit(action: 'join' | 'leave') {
  if (!ready.value || busy.value) return
  busy.value = action
  error.value = null
  result.value = null
  try {
    const payload = { siteSlug: slug, phone: phone.value, code: code.value }
    result.value = action === 'join' ? (await apiClient.orderQueueRequest(payload)).status : (await apiClient.orderQueueLeave(payload)).status
  } catch (e) {
    error.value = reason(e)
  } finally {
    busy.value = null
  }
}

onMounted(async () => {
  try {
    info.value = await apiClient.orderQueueInfo(slug)
  } catch {
    info.value = null
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <section class="ap-section ap-queue" aria-labelledby="ap-queue-title">
    <div class="ap-container ap-queue__wrap">
      <h1 id="ap-queue-title">Live order texts</h1>

      <p v-if="loading" class="ap-queue__lede">Loading…</p>
      <p v-else-if="!info?.open" class="ap-queue__lede">
        The live order queue is not switched on for this site right now. Check with your manager.
      </p>

      <template v-else>
        <p class="ap-queue__lede">
          For staff at {{ info.name }}. Join the queue and every online order is texted to your phone the moment it is placed.
        </p>

        <form class="ap-queue__form" @submit.prevent="submit('join')">
          <label class="ap-field">
            <span>Your mobile number</span>
            <input v-model="phone" class="ap-input" type="tel" inputmode="tel" autocomplete="tel" required maxlength="30" />
          </label>
          <label class="ap-field">
            <span>Queue code</span>
            <input v-model="code" class="ap-input ap-queue__code" required maxlength="16" autocomplete="off" autocapitalize="characters" spellcheck="false" />
          </label>
          <p class="ap-queue__hint">Your manager has the code. It keeps customer orders with the kitchen.</p>
          <div class="ap-queue__actions">
            <button type="submit" class="ap-btn" :disabled="!ready || !!busy">{{ busy === 'join' ? 'Sending…' : 'Text me the invite' }}</button>
            <button type="button" class="ap-btn ap-btn--ghost" :disabled="!ready || !!busy" @click="submit('leave')">
              {{ busy === 'leave' ? 'Working…' : 'Take me off the queue' }}
            </button>
          </div>
        </form>

        <p v-if="error" class="ap-queue__error" role="alert">{{ error }}</p>
        <div v-else-if="result" class="ap-queue__result" role="status">
          <template v-if="result === 'invited'">
            <strong>Check your phone.</strong>
            Reply YES to the text from {{ formatPhone(number) }} and you are in.
          </template>
          <template v-else-if="result === 'active'">
            <strong>You are already in the queue.</strong>
            Orders arrive in your thread with {{ formatPhone(number) }}.
          </template>
          <template v-else>
            <strong>You are off the queue.</strong>
            No more order texts until you join again.
          </template>
        </div>

        <div class="ap-queue__thread">
          <h2>After that, use the text thread</h2>
          <ul>
            <li><strong>OUT</strong> stops the order texts when your shift ends.</li>
            <li><strong>IN</strong> starts them again. No code needed.</li>
            <li><strong>STOP</strong> blocks every text from this number. <strong>START</strong> undoes it.</li>
          </ul>
          <p>
            Rather start from your phone? Text the queue code to
            <a :href="smsHref(number, code.trim().toUpperCase() || undefined)">{{ formatPhone(number) }}</a>.
            Message and data rates may apply.
          </p>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.ap-queue__wrap { max-width: 560px; }
.ap-queue h1 { margin: 0 0 0.6rem; font-size: clamp(1.7rem, 3.6vw, 2.4rem); line-height: 1.15; }
.ap-queue__lede { margin: 0 0 1.75rem; color: var(--ap-ink-muted); line-height: 1.55; }

.ap-queue__hint { margin: -0.5rem 0 1rem; font-size: 0.82rem; color: var(--ap-ink-muted); }
.ap-queue__code { font-family: var(--ap-font-mono, monospace); letter-spacing: 0.14em; text-transform: uppercase; }
.ap-queue__actions { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 0.5rem; }
.ap-queue__actions .ap-btn:disabled { opacity: 0.5; cursor: default; }

.ap-queue__error { margin: 1.25rem 0 0; color: var(--ap-danger, #b00020); }
.ap-queue__result { margin: 1.25rem 0 0; padding: 0.9rem 1.1rem; border: 1px solid var(--ap-line); border-radius: var(--ap-radius, 10px); background: var(--ap-surface); line-height: 1.5; }
.ap-queue__result strong { display: block; }

.ap-queue__thread { margin-top: 2.25rem; padding-top: 1.5rem; border-top: 1px solid var(--ap-line); font-size: 0.93rem; line-height: 1.55; }
.ap-queue__thread h2 { margin: 0 0 0.6rem; font-size: 1.05rem; }
.ap-queue__thread ul { margin: 0 0 1rem; padding-left: 1.1rem; display: grid; gap: 0.3rem; }
.ap-queue__thread p { margin: 0; color: var(--ap-ink-muted); }
</style>
