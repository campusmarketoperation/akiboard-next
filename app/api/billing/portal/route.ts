import { stripe, serviceSupabase, storeFromRequest, siteOrigin } from '@/lib/billing-server'

// カードの変更・解約・領収書（Stripeのカスタマーポータル）
export async function POST(request: Request) {
  try {
    const found = await storeFromRequest(request)
    if (!found) return Response.json({ error: 'ログインし直してください' }, { status: 401 })
    const { data: billing } = await serviceSupabase().from('store_billing').select('stripe_customer_id').eq('store_code', found.store.code).maybeSingle()
    if (!billing?.stripe_customer_id) return Response.json({ error: 'まだカードが登録されていません' }, { status: 400 })
    const session = await stripe().billingPortal.sessions.create({
      customer: billing.stripe_customer_id,
      return_url: `${siteOrigin(request)}/store`,
      locale: 'ja',
    })
    return Response.json({ url: session.url })
  } catch (e) {
    console.error('portal error', e)
    return Response.json({ error: 'お支払いの管理画面を開けませんでした' }, { status: 500 })
  }
}
