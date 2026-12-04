'use client'

import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabase'

// お店ごとの専用ページ（akiboard.jp/s/店舗コード）
// お店が Instagram のプロフィールや店頭のQRコードから案内する先。いまの空きがひと目で分かる。

const GENRE_ICONS: Record<string, string> = { izakaya: '🍺', bar: '🥂', other: '🍴', restaurant: '🍽', cafe: '☕', ramen: '🍜' }
const GENRE_NAMES: Record<string, string> = { izakaya: '居酒屋', bar: 'バー' }
const STATUS: Record<string, { label: string; color: string; bg: string }> = {
  open: { label: '◎ 余裕あり', color: '#15803d', bg: '#ecfdf3' },
  some: { label: '○ 空きあり', color: '#c2410c', bg: '#fff4e8' },
  few: { label: '△ 残りわずか', color: '#b91c1c', bg: '#fdeeee' },
  full: { label: 'ただいま満席', color: '#57534e', bg: '#f1ece5' },
}
const LEGACY: Record<string, [string, string]> = { t2: ['2名席', '卓'], t4: ['4名席', '卓'], t6: ['6名以上', '卓'], tc: ['カウンター', '席'] }
const HIDE_REPORTS = 2

function timeLabel(t?: string) {
  if (!t) return ''
  const [h, m] = t.split(':').map(Number)
  return h >= 24 ? `翌${h - 24}:${String(m).padStart(2, '0')}` : t
}
function updatedLabel(expiresAt?: string) {
  if (!expiresAt) return ''
  const mins = Math.max(0, Math.floor((Date.now() - (new Date(expiresAt).getTime() - 60 * 60 * 1000)) / 60000))
  return mins < 1 ? 'たった今 更新' : mins < 60 ? `${mins}分前に更新` : ''
}
function vacancies(tables: any): { label: string; n: number; unit: string }[] {
  if (Array.isArray(tables)) return tables.filter((t: any) => Number(t.n) > 0).map((t: any) => ({ label: t.label, n: Number(t.n), unit: t.unit }))
  if (tables && typeof tables === 'object') {
    return Object.entries(tables).filter(([, n]) => Number(n) > 0).map(([k, n]) => ({ label: LEGACY[k]?.[0] || k, n: Number(n), unit: LEGACY[k]?.[1] || '' }))
  }
  return []
}
function seatTypes(layout: any): string[] {
  const label = (s: any) => {
    const size = Number(s.size) || 1
    if (s.kind === 'counter') return size > 1 ? `カウンター${size}名` : 'カウンター'
    if (s.kind === 'zashiki') return `座敷${size}名`
    if (s.kind === 'koshitsu') return `個室${size}名`
    return `${size}名席`
  }
  if (Array.isArray(layout)) return layout.filter((s: any) => Number(s.count) > 0).map(label)
  if (layout && typeof layout === 'object') return Object.keys(LEGACY).filter(k => Number(layout[k]) > 0).map(k => LEGACY[k][0])
  return []
}
function routeHref(s: any, store: any) {
  const src = { ...store, ...(s || {}) }
  if (src.map_url) return src.map_url
  const q = src.address ? `${store?.name || ''} ${src.address}` : (src.lat && src.lng) ? `${src.lat},${src.lng}` : `${store?.name || ''} ${src.area || ''}`
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q.trim())}`
}
function once(key: string) {
  try {
    if (sessionStorage.getItem(key)) return false
    sessionStorage.setItem(key, '1')
  } catch {}
  return true
}

export default function StoreView({ code, store }: { code: string; store: any }) {
  const [live, setLive] = useState<any>(null)
  const [loaded, setLoaded] = useState(false)
  const [, tick] = useState(0)

  async function load() {
    const { data } = await supabase.from('live_statuses').select('*')
      .eq('store_code', code).gt('expires_at', new Date().toISOString()).neq('status', 'closed')
      .order('created_at', { ascending: false }).limit(1)
    const row = data && data[0]
    setLive(row && (row.full_reports ?? 0) < HIDE_REPORTS ? row : null)
    setLoaded(true)
  }

  useEffect(() => {
    if (!store) return
    load()
    if (once(`akiboard_page_${code}`)) supabase.rpc('log_page_view', { p_code: code }).then(() => {}, () => {})
    const t = setInterval(() => { load(); tick(n => n + 1) }, 60000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code])

  // 空きが出ているときは、お客さんの画面と同じ「表示」としても数える
  useEffect(() => {
    if (live && once(`akiboard_ev_view_${live.id}`)) supabase.rpc('log_event', { p_id: live.id, p_kind: 'view' }).then(() => {}, () => {})
  }, [live])

  function onRoute() {
    if (live && once(`akiboard_ev_route_${live.id}`)) supabase.rpc('log_event', { p_id: live.id, p_kind: 'route' }).then(() => {}, () => {})
  }

  const wrap: React.CSSProperties = { minHeight: '100vh', background: '#faf7f2', color: '#231d19', fontFamily: '"Hiragino Sans","Noto Sans JP",system-ui,sans-serif' }
  const inner: React.CSSProperties = { maxWidth: 520, margin: '0 auto', padding: '0 16px 40px' }
  const topBar = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 52 }}>
      <a href="/" style={{ fontWeight: 900, fontSize: 18, color: '#f97316', textDecoration: 'none' }}>AkiBoard</a>
      <a href="/" style={{ fontSize: 12, color: '#6f655d', textDecoration: 'none' }}>ほかの空いてるお店 ›</a>
    </div>
  )

  if (!store) return (
    <main style={wrap}><div style={inner}>
      {topBar}
      <div style={{ background: '#fff', borderRadius: 18, padding: 24, textAlign: 'center', marginTop: 20 }}>
        <div style={{ fontWeight: 800, marginBottom: 6 }}>お店が見つかりませんでした</div>
        <div style={{ fontSize: 13, color: '#6f655d', marginBottom: 16 }}>URLが変わったか、掲載を終えたお店かもしれません。</div>
        <a href="/" style={{ display: 'inline-block', background: '#f97316', color: '#fff', padding: '12px 18px', borderRadius: 12, fontWeight: 800, textDecoration: 'none' }}>いま空いているお店を見る</a>
      </div>
    </div></main>
  )

  const st = live ? STATUS[live.status] || STATUS.some : null
  const vac = live ? vacancies(live.tables) : []
  const types = seatTypes(store.layout)
  const genre = GENRE_NAMES[store.genre]

  return (
    <main style={wrap}>
      <div style={inner}>
        {topBar}

        <div style={{ background: '#fff', borderRadius: 20, overflow: 'hidden', border: '1px solid #ebe4da' }}>
          {store.photo_url
            ? <img src={store.photo_url} alt={store.name} style={{ width: '100%', height: 240, objectFit: 'cover', display: 'block' }}/>
            : <div style={{ height: 110, background: '#fff4e8', display: 'grid', placeItems: 'center', fontSize: 44 }}>{GENRE_ICONS[store.genre] || '🍴'}</div>}
          <div style={{ padding: '16px 18px 6px' }}>
            <h1 style={{ fontSize: 22, fontWeight: 900, margin: 0, lineHeight: 1.35 }}>{store.name}</h1>
            <div style={{ fontSize: 13, color: '#6f655d', marginTop: 4 }}>{[store.area, genre].filter(Boolean).join('・')}{store.access ? `　${store.access}` : ''}</div>
          </div>

          {/* いまの空き */}
          <div style={{ padding: '12px 18px 18px' }}>
            {!loaded ? (
              <div style={{ height: 120, borderRadius: 16, background: '#f6f2ec' }}/>
            ) : live && st ? (
              <div style={{ borderRadius: 16, background: st.bg, padding: '16px 16px 14px' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontSize: 13, color: '#6f655d' }}>いまの空き</span>
                  <span style={{ fontSize: 12, color: '#6f655d' }}>{updatedLabel(live.expires_at)}</span>
                </div>
                <div style={{ fontSize: 26, fontWeight: 900, color: st.color, margin: '2px 0 8px' }}>{st.label}</div>
                {live.status === 'full' ? (
                  <div style={{ fontSize: 14, color: '#57534e' }}>席が空いたら、ここに出ます。少し時間をおいて開き直してください。</div>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {vac.map((v, i) => (
                      <span key={i} style={{ background: '#fff', borderRadius: 999, padding: '6px 12px', fontSize: 15, fontWeight: 800, color: '#231d19' }}>
                        {v.label} <span style={{ color: st.color }}>{v.n}{v.unit}</span>
                      </span>
                    ))}
                  </div>
                )}
                <div style={{ fontSize: 13, color: '#57534e', marginTop: 10 }}>{timeLabel(live.from_time)}〜{timeLabel(live.to_time)} 受付</div>
                {live.memo && <div style={{ fontSize: 14, marginTop: 6 }}>{live.memo}</div>}
              </div>
            ) : (
              <div style={{ borderRadius: 16, background: '#f6f2ec', padding: 16 }}>
                <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 4 }}>いまは空き情報が出ていません</div>
                <div style={{ fontSize: 13, color: '#6f655d', lineHeight: 1.7 }}>席が空いたときに、お店がここでお知らせします。このページをホーム画面に追加しておくと、すぐ確かめられます。</div>
              </div>
            )}

            <a href={routeHref(live, store)} target="_blank" rel="noreferrer" onClick={onRoute}
              style={{ display: 'block', marginTop: 14, textAlign: 'center', background: '#f97316', color: '#fff', padding: 15, borderRadius: 14, fontSize: 16, fontWeight: 800, textDecoration: 'none' }}>
              📍 経路を見る（Googleマップ）
            </a>
          </div>
        </div>

        {(types.length > 0 || store.address) && (
          <div style={{ background: '#fff', borderRadius: 18, border: '1px solid #ebe4da', padding: '14px 18px', marginTop: 12, fontSize: 14 }}>
            {types.length > 0 && (
              <div style={{ marginBottom: store.address ? 12 : 0 }}>
                <div style={{ fontSize: 12, color: '#6f655d', marginBottom: 6 }}>席の種類</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {types.map((t, i) => <span key={i} style={{ border: '1px solid #ebe4da', borderRadius: 999, padding: '4px 10px', fontSize: 13 }}>{t}</span>)}
                </div>
              </div>
            )}
            {store.address && (
              <div>
                <div style={{ fontSize: 12, color: '#6f655d', marginBottom: 2 }}>住所</div>
                <div>{store.address}</div>
              </div>
            )}
          </div>
        )}

        <a href="/" style={{ display: 'block', marginTop: 12, background: '#fff', border: '1px solid #ebe4da', borderRadius: 18, padding: '14px 18px', textDecoration: 'none', color: '#231d19' }}>
          <div style={{ fontWeight: 800 }}>ほかに、いま空いているお店を見る ›</div>
          <div style={{ fontSize: 12, color: '#6f655d', marginTop: 2 }}>近くのお店の空き状況が、近い順に並びます。会員登録はいりません。</div>
        </a>

        <div style={{ fontSize: 11, color: '#a39a91', marginTop: 18, lineHeight: 1.7, textAlign: 'center' }}>
          空き状況はお店が出している目安です。予約はできません。<br/>
          <a href="https://www.officialaxia.com/akiboard/" style={{ color: '#a39a91' }}>お店の方へ：AkiBoard に掲載する</a>
        </div>
      </div>
    </main>
  )
}
