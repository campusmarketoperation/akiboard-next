import { stripe, serviceSupabase, storeFromRequest, siteOrigin } from '@/lib/billing-server'

// カード登録（Stripe Checkout）の画面を作って、そのURLを返す
export async function POST(request: Request) {
  try {
    const found = await storeFromRequest(request)
    if (!found) return Response.json({ error: 'ログインし直してください' }, { status: 401 })
    const priceId = process.env.STRIPE_PRICE_ID
    if (!priceId) return Response.json({ error: '料金の設定がまだです' }, { status: 500 })

    const db = serviceSupabase()
    const s = stripe()
    const { data: billing } = await db.from('store_billing').select('*').eq('store_code', found.store.code).maybeSingle()

    let customerId = billing?.stripe_customer_id as string | undefined
    if (!customerId) {
      const customer = await s.customers.create({
        email: found.email,
        name: found.store.name,
        metadata: { store_code: found.store.code },
      })
      customerId = customer.id
      await db.from('store_billing').upsert({ store_code: found.store.code, stripe_customer_id: customerId, updated_at: new Date().toISOString() })
    }

    // 無料期間中に登録した場合は、無料期間が終わる日まで請求しない（Stripeの決まりで48時間以上先のときだけ）
    const trialEnd = billing?.trial_ends_at ? Math.floor(new Date(billing.trial_ends_at).getTime() / 1000) : 0
    const useTrialEnd = trialEnd > Math.floor(Date.now() / 1000) + 48 * 3600

    const origin = siteOrigin(request)
    const session = await s.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      client_reference_id: found.store.code,
      line_items: [{ price: priceId, quantity: 1 }],
      subscription_data: {
        metadata: { store_code: found.store.code },
        ...(useTrialEnd ? { trial_end: trialEnd } : {}),
      },
      locale: 'ja',
      success_url: `${origin}/store?billing=success`,
      cancel_url: `${origin}/store?billing=cancel`,
    })
    return Response.json({ url: session.url })
  } catch (e) {
    console.error('checkout error', e)
    return Response.json({ error: 'カード登録の画面を開けませんでした' }, { status: 500 })
  }
}
