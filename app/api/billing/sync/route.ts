import { stripe, serviceSupabase, storeFromRequest } from '@/lib/billing-server'

// Stripe のサブスクの今の状態（解約予定など）を store_billing にそろえる。
// Webhook を取りこぼしたときや、列を後から足したときのずれを直すため、店舗画面を開いたときに呼ぶ。
export async function POST(request: Request) {
  try {
    const found = await storeFromRequest(request)
    if (!found) return Response.json({ error: 'ログインし直してください' }, { status: 401 })
    const db = serviceSupabase()
    const { data: billing } = await db.from('store_billing').select('stripe_subscription_id').eq('store_code', found.store.code).maybeSingle()
    if (!billing?.stripe_subscription_id) return Response.json({ synced: false })

    const sub = (await stripe().subscriptions.retrieve(billing.stripe_subscription_id)) as any
    const cancelSec: number | null = sub.cancel_at ?? (sub.cancel_at_period_end ? (sub.trial_end ?? sub.items?.data?.[0]?.current_period_end ?? null) : null)
    const row = { subscription_status: sub.status, updated_at: new Date().toISOString() }
    const { error } = await db.from('store_billing')
      .update({ ...row, cancel_at: cancelSec ? new Date(cancelSec * 1000).toISOString() : null })
      .eq('store_code', found.store.code)
    if (error) await db.from('store_billing').update(row).eq('store_code', found.store.code)
    return Response.json({ synced: true })
  } catch (e: any) {
    // テスト環境で作ったサブスクなど、今の Stripe に見つからないときは何もしない
    console.error('billing sync', e?.message)
    return Response.json({ synced: false })
  }
}
