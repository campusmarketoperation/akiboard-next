import type Stripe from 'stripe'
import { stripe, serviceSupabase } from '@/lib/billing-server'

// Stripe からの通知。サブスクの状態を store_billing に反映する
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  const sig = request.headers.get('stripe-signature')
  if (!secret || !sig) return new Response('missing signature', { status: 400 })

  const body = await request.text()
  let event: Stripe.Event
  try {
    event = await stripe().webhooks.constructEventAsync(body, sig, secret)
  } catch {
    return new Response('invalid signature', { status: 400 })
  }

  const db = serviceSupabase()
  const now = new Date().toISOString()

  if (event.type === 'checkout.session.completed') {
    const s = event.data.object as Stripe.Checkout.Session
    const code = s.client_reference_id
    if (code) {
      await db.from('store_billing').upsert({
        store_code: code,
        stripe_customer_id: typeof s.customer === 'string' ? s.customer : s.customer?.id,
        stripe_subscription_id: typeof s.subscription === 'string' ? s.subscription : s.subscription?.id,
        subscription_status: 'active',
        updated_at: now,
      })
    }
  }

  if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
    const sub = event.data.object as Stripe.Subscription
    const code = sub.metadata?.store_code
    if (code) {
      // 解約ボタンを押すと、期間の終わりまでは status が trialing/active のまま、cancel_at に終了日が入る
      const s = sub as any
      const cancelSec: number | null = s.cancel_at ?? (s.cancel_at_period_end ? (s.trial_end ?? s.items?.data?.[0]?.current_period_end ?? null) : null)
      const row = {
        stripe_subscription_id: sub.id,
        stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
        subscription_status: event.type === 'customer.subscription.deleted' ? 'canceled' : sub.status,
        updated_at: now,
      }
      const { error } = await db.from('store_billing')
        .update({ ...row, cancel_at: cancelSec ? new Date(cancelSec * 1000).toISOString() : null })
        .eq('store_code', code)
      // cancel_at 列をまだ追加していない環境でも、状態だけは反映する
      if (error) await db.from('store_billing').update(row).eq('store_code', code)
    }
  }

  return Response.json({ received: true })
}
