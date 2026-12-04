import type { Metadata } from 'next'
import StoreView from './StoreView'

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''

// お店の公開してよい情報を取る。public_store がまだない環境では、最後の公開内容から作る
async function getStore(code: string): Promise<any | null> {
  if (!/^[A-Za-z0-9-]{3,40}$/.test(code)) return null
  const headers = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }
  try {
    const res = await fetch(`${URL_}/rest/v1/rpc/public_store`, { method: 'POST', headers, body: JSON.stringify({ p_code: code }), cache: 'no-store' })
    if (res.ok) {
      const data = await res.json()
      if (data && data.name) return data
    }
  } catch {}
  try {
    const res = await fetch(`${URL_}/rest/v1/live_statuses?select=store_code,store_name,area,genre,photo_url,address,access,map_url,lat,lng&store_code=eq.${encodeURIComponent(code)}&order=created_at.desc&limit=1`, { headers, cache: 'no-store' })
    const rows = res.ok ? await res.json() : []
    const r = rows[0]
    if (r) return { code, name: r.store_name, area: r.area, genre: r.genre, photo_url: r.photo_url, address: r.address, access: r.access, map_url: r.map_url, lat: r.lat, lng: r.lng, layout: null }
  } catch {}
  return null
}

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params
  const store = await getStore(code)
  if (!store) return { title: 'お店が見つかりません', robots: { index: false } }
  const title = `${store.name}の今の空き状況`
  const description = `${store.area ? store.area + 'の' : ''}${store.name}が、いま空いている席をリアルタイムでお知らせしています。${store.access || ''}`
  return {
    title,
    description,
    alternates: { canonical: `/s/${store.code}` },
    openGraph: { title: `${title}｜AkiBoard`, description, url: `/s/${store.code}`, images: store.photo_url ? [{ url: store.photo_url }] : undefined },
    twitter: { card: store.photo_url ? 'summary_large_image' : 'summary', title: `${title}｜AkiBoard`, description },
  }
}

export default async function StorePublicPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const store = await getStore(code)
  return <StoreView code={code} store={store}/>
}
