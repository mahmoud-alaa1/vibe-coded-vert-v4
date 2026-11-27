import { supabase } from './supabase'

/** Public VAPID key (safe to ship; the private key lives only in the Edge Function secrets). */
export const VAPID_PUBLIC_KEY =
  'BB88-NfqRWP7EsYW47xsF5nf3HdvX0bp-EvVLUdbQNE6mOvi0DqN3zukPIiHwPOewwHmD1Z7D4m_iCTYuGXQWQI'

export type PushState = 'unsupported' | 'needs-install' | 'denied' | 'off' | 'on'

const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const standalone = () =>
  (navigator as unknown as { standalone?: boolean }).standalone === true ||
  window.matchMedia('(display-mode: standalone)').matches
const b64ToBytes = (s: string) => {
  const p = '='.repeat((4 - (s.length % 4)) % 4)
  const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(r, (c) => c.charCodeAt(0))
}

export async function registerSW(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null
  try {
    return await navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js')
  } catch {
    return null
  }
}

export async function pushState(): Promise<PushState> {
  if (isIos() && !standalone()) return 'needs-install'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  return sub && Notification.permission === 'granted' ? 'on' : 'off'
}

/** Ask permission (must be called from a tap), subscribe this device and save its address for the signed-in user. */
export async function enablePush(): Promise<PushState> {
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off'
  const reg = (await registerSW()) ?? (await navigator.serviceWorker.ready)
  await navigator.serviceWorker.ready
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC_KEY) }))
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } }
  const { error } = await supabase.rpc('register_push', {
    p_endpoint: j.endpoint,
    p_p256dh: j.keys.p256dh,
    p_auth: j.keys.auth,
  })
  if (error) throw new Error(error.message)
  return 'on'
}

export async function disablePush(): Promise<PushState> {
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (sub) {
    await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
    await sub.unsubscribe()
  }
  return 'off'
}
