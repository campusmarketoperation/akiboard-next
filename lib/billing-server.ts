import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'

// サーバー側だけで使う。秘密の値は Vercel の環境変数に入れる（コードには書かない）
export function stripe() {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY が設定されていません')
  return new Stripe(key)
}

export function serviceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('SUPABASE_SERVICE_ROLE_KEY が設定されていません')
  return createClient(url, key, { auth: { persistSession: false } })
}

// リクエストのログイン情報から、そのお店を特定する（RLSで本人のお店しか読めない）
export async function storeFromRequest(request: Request) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!token) return null
  const userClient = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  })
  const { data: userData } = await userClient.auth.getUser(token)
  if (!userData.user) return null
  const { data: store } = await userClient.from('stores').select('code, name, email').eq('owner_id', userData.user.id).maybeSingle()
  if (!store) return null
  return { store, email: userData.user.email || store.email || undefined }
}

export function siteOrigin(request: Request) {
  return process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin
}
