<script setup lang="ts">
/**
 * Live order queue panel (Mesa ordering).
 *
 * Stands in for the kitchen printer while a POS ticket is not available:
 * every placed order is texted to the phones listed here. Staff control
 * their own place from the text thread (YES, OUT, IN); this panel is the
 * owner's view of who is getting customer orders, and the way to add or
 * remove a phone.
 */
import { computed, onMounted, ref, useId, watch } from 'vue'
import { AlertTriangle, MessageSquareText, RefreshCw, Send, Trash2 } from 'lucide-vue-next'
import { contentClient, type OrderQueueMemberDTO, type OrderQueueStateDTO } from '../../platform/contentClient'
import { formatPhone, smsHref } from '../../platform/phone'
import ToggleInput from './inputs/ToggleInput.vue'
import { useToast } from '../composables/useToast'

const props = defineProps<{ siteId: string | null }>()

const toast = useToast()
const state = ref<OrderQueueStateDTO | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
const busy = ref<string | null>(null)
const phone = ref('')
const phoneId = useId()

const STATUS: Record<OrderQueueMemberDTO['status'], { label: string; badge: string }> = {
  active: { label: 'In the queue', badge: 'adm-badge--live' },
  invited: { label: 'Waiting on YES', badge: 'adm-badge--pending' },
  left: { label: 'Stepped out', badge: '' },
}

const members = computed(() => state.value?.members ?? [])
const activeCount = computed(() => members.value.filter(m => m.status === 'active').length)
const queuePage = computed(() => `${window.location.origin}/queue`)

/** The service's error text arrives wrapped in the client's "API POST … 400: {json}" line. */
function reason(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e)
  try {
    const body = JSON.parse(text.slice(text.indexOf('{'))) as { message?: string | string[] }
    return [body.message].flat().filter(Boolean).join(' ') || text
  } catch {
    return text
  }
}

async function run(key: string, work: () => Promise<OrderQueueStateDTO | void>, done?: string) {
  if (!props.siteId || busy.value) return
  busy.value = key
  try {
    const next = await work()
    if (next) state.value = next
    if (done) toast.success(done)
  } catch (e) {
    toast.error(reason(e))
  } finally {
    busy.value = null
  }
}

async function load() {
  if (!props.siteId) return
  loading.value = true
  error.value = null
  try {
    state.value = await contentClient.orderQueueState(props.siteId)
  } catch (e) {
    error.value = reason(e)
  } finally {
    loading.value = false
  }
}

const setEnabled = (enabled: boolean) => run('toggle', () => contentClient.orderQueueConfigure(props.siteId!, { enabled }))

function newCode() {
  if (!confirm('Make a new queue code? The old one stops working for new joins. Phones already in the queue stay in.')) return
  void run('code', () => contentClient.orderQueueConfigure(props.siteId!, { newCode: true }), 'New queue code is live.')
}

async function invite() {
  if (!phone.value.trim()) return
  await run('invite', async () => {
    const next = await contentClient.orderQueueInvite(props.siteId!, phone.value)
    phone.value = ''
    return next
  }, 'Invite sent. They join by replying YES.')
}

const remove = (m: OrderQueueMemberDTO) =>
  run(m.id, () => contentClient.orderQueueRemove(props.siteId!, m.id), `${formatPhone(m.phone)} removed.`)

const sendTest = () => run('test', async () => {
  const { sent } = await contentClient.orderQueueTest(props.siteId!)
  toast.success(`Test text sent to ${sent} phone${sent === 1 ? '' : 's'}.`)
})

const when = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

onMounted(load)
watch(() => props.siteId, load)
</script>

<template>
  <section class="adm-card oq">
    <div class="oq__head">
      <div>
        <h2 class="adm-h2">Live order texts</h2>
        <p class="adm-muted">
          Every online order is texted to your kitchen's phones the moment it is placed. Use it on its own,
          or while your point of sale is not printing tickets yet.
        </p>
      </div>
      <ToggleInput
        v-if="state"
        :model-value="state.enabled"
        label="Text new orders"
        :disabled="busy === 'toggle'"
        @update:model-value="setEnabled"
      />
    </div>

    <p v-if="error" class="adm-msg-err">{{ error }}</p>
    <p v-if="loading && !state" class="adm-muted">Loading…</p>

    <div v-if="state && !state.live" class="oq__warn">
      <AlertTriangle :size="14" />
      <span>Texting is not set up on the server yet, so nothing can be sent. Apotome Labs has to add the texting number first.</span>
    </div>

    <template v-if="state?.enabled && state.live && state.number">
      <dl class="oq__meta">
        <div>
          <dt>Queue number</dt>
          <dd><a :href="smsHref(state.number, state.code ?? undefined)">{{ formatPhone(state.number) }}</a></dd>
        </div>
        <div>
          <dt>Queue code</dt>
          <dd class="oq__code">
            {{ state.code }}
            <button type="button" class="oq__icon" title="Make a new code" aria-label="Make a new queue code" :disabled="busy === 'code'" @click="newCode">
              <RefreshCw :size="13" />
            </button>
          </dd>
        </div>
        <div>
          <dt>Staff page</dt>
          <dd><a :href="queuePage" target="_blank" rel="noopener">{{ queuePage.replace(/^https?:\/\//, '') }}</a></dd>
        </div>
      </dl>

      <p class="oq__how">
        Staff text the code to the queue number, or enter it on the staff page. They reply <strong>YES</strong> once to join.
        After that the same thread is their switch: <strong>OUT</strong> to stop getting orders, <strong>IN</strong> to start again.
        Share the code only with people who should see customer orders.
      </p>

      <form class="oq__invite" @submit.prevent="invite">
        <label :for="phoneId">Add a phone</label>
        <div class="oq__invite-row">
          <input :id="phoneId" v-model="phone" class="adm-input" type="tel" inputmode="tel" autocomplete="off" placeholder="(719) 000-0000" maxlength="30" />
          <button type="submit" class="adm-btn adm-btn--primary" :disabled="busy === 'invite' || !phone.trim()">
            <MessageSquareText :size="14" /> {{ busy === 'invite' ? 'Sending…' : 'Text an invite' }}
          </button>
        </div>
      </form>

      <ul v-if="members.length" class="oq__list">
        <li v-for="m in members" :key="m.id" class="oq__row">
          <span class="oq__phone">{{ formatPhone(m.phone) }}</span>
          <span class="adm-badge" :class="STATUS[m.status].badge">{{ STATUS[m.status].label }}</span>
          <span class="oq__note">
            <span v-if="m.lastError" class="adm-msg-warn" :title="m.lastError">Last order text did not go out: {{ m.lastError }}</span>
            <template v-else-if="m.lastOrderTextAt">Last order texted {{ when(m.lastOrderTextAt) }}</template>
            <template v-else-if="m.status === 'active' && m.joinedAt">Joined {{ when(m.joinedAt) }}</template>
          </span>
          <button type="button" class="oq__icon" :aria-label="`Remove ${formatPhone(m.phone)}`" title="Remove" :disabled="busy === m.id" @click="remove(m)">
            <Trash2 :size="14" />
          </button>
        </li>
      </ul>
      <p v-else class="adm-muted oq__empty">Nobody is in the queue yet.</p>

      <div class="oq__actions">
        <button type="button" class="adm-btn adm-btn--ghost adm-btn--sm" :disabled="busy === 'test' || !activeCount" @click="sendTest">
          <Send :size="14" /> {{ busy === 'test' ? 'Sending…' : 'Send a test text' }}
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.oq__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
.oq__head .adm-muted { margin: 0.25rem 0 0; max-width: 56ch; }

.oq__warn {
  display: flex; align-items: center; gap: 0.5rem;
  margin: 0.9rem 0 0;
  padding: 0.6rem 0.8rem;
  border: 1px solid var(--adm-warn);
  border-radius: var(--adm-radius);
  background: color-mix(in srgb, var(--adm-warn) 10%, transparent);
  font-size: 0.85rem;
}

.oq__meta { display: flex; flex-wrap: wrap; gap: 1.5rem 2.25rem; margin: 1.1rem 0 0; }
.oq__meta dt {
  font-family: var(--adm-font-mono);
  font-size: 0.6rem; letter-spacing: 0.14em; text-transform: uppercase;
  color: var(--adm-text-subtle);
}
.oq__meta dd { margin: 0.2rem 0 0; font-size: 0.95rem; }
.oq__code { display: flex; align-items: center; gap: 0.4rem; font-family: var(--adm-font-mono); font-size: 1.05rem; letter-spacing: 0.12em; }

.oq__how { margin: 1rem 0 0; max-width: 68ch; font-size: 0.85rem; line-height: 1.55; color: var(--adm-text-muted); }
.oq__how strong { color: var(--adm-text); font-weight: 600; }

.oq__invite { display: grid; gap: 0.3rem; margin: 1.25rem 0 0; font-size: 0.8rem; color: var(--adm-text-subtle); }
.oq__invite-row { display: flex; align-items: stretch; gap: 0.6rem; flex-wrap: wrap; }
.oq__invite-row .adm-input { width: 13rem; }

.oq__list { list-style: none; margin: 1rem 0 0; padding: 0; }
.oq__row {
  display: grid; grid-template-columns: 9.5rem auto 1fr auto; align-items: center; gap: 0.85rem;
  padding: 0.6rem 0;
  border-top: 1px solid var(--adm-border-soft);
}
.oq__phone { font-variant-numeric: tabular-nums; }
.oq__note { min-width: 0; font-size: 0.8rem; color: var(--adm-text-subtle); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oq__empty { margin: 1rem 0 0; font-size: 0.85rem; }

.oq__icon {
  display: grid; place-items: center;
  width: 1.8rem; height: 1.8rem; flex-shrink: 0;
  background: transparent; border: 1px solid transparent;
  border-radius: var(--adm-radius-sm);
  color: var(--adm-text-muted); cursor: pointer;
}
.oq__icon:hover:not(:disabled) { color: var(--adm-text); border-color: var(--adm-border); }
.oq__icon:disabled { opacity: 0.5; cursor: default; }

.oq__actions { margin-top: 1rem; }

@media (max-width: 640px) {
  .oq__row { grid-template-columns: 1fr auto auto; }
  .oq__note { grid-column: 1 / -1; order: 1; white-space: normal; }
}
</style>
