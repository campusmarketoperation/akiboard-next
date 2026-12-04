'use client'

import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const GENRE_ICONS: Record<string, string> = {izakaya:'🍺',restaurant:'🍽',bar:'🥂',ramen:'🍜',cafe:'☕',other:'🍴'}
const STATUS_LABELS: Record<string, string> = {open:'◎ 余裕あり',some:'○ 空きあり',few:'△ 残りわずか',full:'ただいま満席'}
const STATUS_COLORS: Record<string, string> = {open:'#22c55e',some:'#f97316',few:'#ef4444',full:'#888'}
const TABLE_LABELS: Record<string, string> = {t2:'2名席',t4:'4名席',t6:'6名以上',tc:'カウンター'}
const TABLE_UNITS: Record<string, string> = {t2:'卓',t4:'卓',t6:'卓',tc:'席'}

function calcDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLng = (lng2 - lng1) * Math.PI / 180
  const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng/2) * Math.sin(dLng/2)
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a))
}

function timeLabel(t?: string): string {
  if (!t) return ''
  const [h, m] = t.split(':').map(Number)
  return h >= 24 ? `翌${h - 24}:${String(m).padStart(2, '0')}` : t
}

// 公開・延長のたびに有効期限が「その時刻＋1時間」になるので、そこから最終更新からの分数を出す
const STALE_MIN = 30
const HIDE_REPORTS = 2
function minutesSinceUpdate(expiresAt?: string): number {
  if (!expiresAt) return 0
  return Math.max(0, Math.floor((Date.now() - (new Date(expiresAt).getTime() - 60 * 60 * 1000)) / 60000))
}
function updatedLabel(expiresAt?: string): string {
  if (!expiresAt) return ''
  const mins = minutesSinceUpdate(expiresAt)
  if (mins < 1) return 'たった今 更新'
  if (mins < 60) return `${mins}分前に更新`
  return ''
}
// お店向けの反響の記録。同じ人が同じ公開を何度見ても1回と数える
// 経路のリンク：お店が入れたURL → 住所 → 座標 → 店名とエリア、の順で作る（どのお店でも必ず出す）
function routeHref(s: any): string {
  if (s?.map_url) return s.map_url
  const q = s?.address ? `${s.store_name || ''} ${s.address}`
    : (s?.lat && s?.lng) ? `${s.lat},${s.lng}`
    : `${s?.store_name || ''} ${s?.area || ''}`
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q.trim())}`
}

function logEvent(id: string, kind: 'view' | 'route') {
  try {
    const key = `akiboard_ev_${kind}_${id}`
    if (sessionStorage.getItem(key)) return
    sessionStorage.setItem(key, '1')
  } catch {}
  supabase.rpc('log_event', { p_id: id, p_kind: kind }).then(() => {}, () => {})
}

function loadReported(): string[] {
  try { return JSON.parse(localStorage.getItem('akiboard_reported') || '[]') } catch { return [] }
}

function formatDistance(km: number): string {
  if (km < 1) return `${Math.round(km * 1000)}m`
  return `${km.toFixed(1)}km`
}

export default function Home() {
  const [stores, setStores] = useState<any[]>([])
  const [filter, setFilter] = useState('all')
  const [area, setArea] = useState('all')
  const [areas, setAreas] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [userLat, setUserLat] = useState<number|null>(null)
  const [userLng, setUserLng] = useState<number|null>(null)
  const [gpsStatus, setGpsStatus] = useState<'idle'|'loading'|'ok'|'denied'>('idle')
  const [sortByDistance, setSortByDistance] = useState(false)
  const [reported, setReported] = useState<string[]>([])
  const [reportMsg, setReportMsg] = useState<Record<string, string>>({})
  const [detail, setDetail] = useState<any>(null)

  // 詳しい画面は Esc でも閉じられる
  useEffect(() => {
    if (!detail) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDetail(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [detail])

  useEffect(() => {
    fetchStores()
    const channel = supabase
      .channel('live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_statuses' }, () => fetchStores())
      .subscribe()
    setReported(loadReported())
    // 時間切れになった店を消すため、1分ごとに読み直す
    const timer = setInterval(fetchStores, 60000)
    return () => { supabase.removeChannel(channel); clearInterval(timer) }
  }, [])

  async function fetchStores() {
    const now = new Date().toISOString()
    const { data } = await supabase
      .from('live_statuses')
      .select('*')
      .gt('expires_at', now)
      .neq('status', 'closed')
      .order('created_at', { ascending: false })
    if (data) {
      setStores(data)
      setAreas([...new Set(data.map((s: any) => s.area))])
    }
    setLoading(false)
  }

  async function reportFull(id: string) {
    if (reported.includes(String(id))) return
    const { error } = await supabase.rpc('report_full', { p_id: id })
    if (error) { setReportMsg(m => ({ ...m, [id]: '今は送れませんでした。時間をおいてお試しください' })); return }
    const next = [...reported, String(id)]
    setReported(next)
    try { localStorage.setItem('akiboard_reported', JSON.stringify(next.slice(-50))) } catch {}
    setReportMsg(m => ({ ...m, [id]: '報告ありがとうございます。お店にも伝わります' }))
    fetchStores()
  }

  function getLocation() {
    if (!navigator.geolocation) { setGpsStatus('denied'); return }
    setGpsStatus('loading')
    navigator.geolocation.getCurrentPosition(
      pos => {
        setUserLat(pos.coords.latitude)
        setUserLng(pos.coords.longitude)
        setGpsStatus('ok')
        setSortByDistance(true)
      },
      () => setGpsStatus('denied')
    )
  }

  function formatTables(tables: any) {
    if (!tables) return ''
    // 新しい形：お店ごとに決めた席 [{ label, unit, n }]
    if (Array.isArray(tables)) {
      return tables.filter((t: any) => Number(t.n) > 0).map((t: any) => `${t.label} ${t.n}${t.unit}`).join(' / ')
    }
    return Object.entries(tables)
      .filter(([, v]) => (v as number) > 0)
      .map(([k, v]) => `${TABLE_LABELS[k]} ${v}${TABLE_UNITS[k]}`)
      .join(' / ')
  }

  let filtered = stores.filter(s =>
    (filter === 'all' || s.genre === filter) &&
    (area === 'all' || s.area === area) &&
    (s.full_reports ?? 0) < HIDE_REPORTS
  )
  // 30分以上更新がないお店は下へ、満席のお店はいちばん下へ
  const rank = (s: any) => (s.status === 'full' ? 2 : minutesSinceUpdate(s.expires_at) >= STALE_MIN ? 1 : 0)
  filtered = [...filtered].sort((a, b) => rank(a) - rank(b))

  if (sortByDistance && userLat !== null && userLng !== null) {
    filtered = filtered
      .map(s => ({
        ...s,
        _distance: s.lat && s.lng ? calcDistance(userLat, userLng, s.lat, s.lng) : null
      }))
      .sort((a, b) => {
        const staleDiff = rank(a) - rank(b)
        if (staleDiff !== 0) return staleDiff
        if (a._distance === null) return 1
        if (b._distance === null) return -1
        return a._distance - b._distance
      })
  }

  const shownKey = filtered.map((x: any) => x.id).join(',')
  useEffect(() => {
    if (!shownKey) return
    shownKey.split(',').forEach(id => logEvent(id, 'view'))
  }, [shownKey])

  return (
    <div style={{fontFamily:'sans-serif',background:'#f5f4f0',minHeight:'100vh'}}>
      <header style={{background:'#fff',borderBottom:'1px solid rgba(0,0,0,0.08)',padding:'0 20px',position:'sticky',top:0,zIndex:100}}>
        <div style={{maxWidth:540,margin:'0 auto',display:'flex',alignItems:'center',justifyContent:'space-between',height:56}}>
          <h1 style={{fontSize:20,fontWeight:800,color:'#f97316',margin:0}}>AkiBoard</h1>
          <div style={{display:'flex',gap:8,alignItems:'center'}}>
            {gpsStatus === 'idle' && (
              <button onClick={getLocation} style={{fontSize:12,color:'#f97316',border:'1px solid #f97316',padding:'5px 12px',borderRadius:20,background:'none',cursor:'pointer'}}>📍 近い順</button>
            )}
            {gpsStatus === 'loading' && (
              <span style={{fontSize:12,color:'#888'}}>取得中...</span>
            )}
            {gpsStatus === 'ok' && (
              <button onClick={()=>setSortByDistance(v=>!v)} style={{fontSize:12,color:sortByDistance?'#fff':'#f97316',border:'1px solid #f97316',padding:'5px 12px',borderRadius:20,background:sortByDistance?'#f97316':'none',cursor:'pointer'}}>
                📍 近い順{sortByDistance ? ' ON' : ' OFF'}
              </button>
            )}
            {gpsStatus === 'denied' && (
              <span style={{fontSize:11,color:'#888'}}>GPS無効</span>
            )}
            <a href="https://www.officialaxia.com/akiboard/" style={{fontSize:12,color:'#888',border:'1px solid rgba(0,0,0,0.08)',padding:'5px 12px',borderRadius:20,textDecoration:'none'}}>店舗の方</a>
          </div>
        </div>
      </header>

      <div style={{maxWidth:540,margin:'0 auto',padding:20}}>
        <div style={{display:'flex',gap:8,marginBottom:8,overflowX:'auto',paddingBottom:4}}>
          {['all',...areas].map(a => (
            <button key={a} onClick={() => setArea(a)}
              style={{padding:'7px 14px',borderRadius:20,border:'1px solid',borderColor:area===a?'#f97316':'rgba(0,0,0,0.08)',background:area===a?'#f97316':'#fff',color:area===a?'#fff':'#888',fontSize:13,cursor:'pointer',whiteSpace:'nowrap'}}>
              {a === 'all' ? 'すべてのエリア' : a}
            </button>
          ))}
        </div>

        <div style={{display:'flex',gap:8,marginBottom:16,overflowX:'auto',paddingBottom:4}}>
          {[['all','すべて'],['izakaya','🍺 居酒屋'],['bar','🥂 バー']].map(([v,l]) => (
            <button key={v} onClick={() => setFilter(v)}
              style={{padding:'7px 14px',borderRadius:20,border:'1px solid',borderColor:filter===v?'#f97316':'rgba(0,0,0,0.08)',background:filter===v?'#f97316':'#fff',color:filter===v?'#fff':'#888',fontSize:13,cursor:'pointer',whiteSpace:'nowrap'}}>
              {l}
            </button>
          ))}
        </div>

        <div style={{fontSize:11,color:'#999',margin:'0 0 10px'}}>空き状況はお店が出している目安です。混み合う時間帯は変わることがあります。</div>

        {loading && <div style={{textAlign:'center',padding:40,color:'#888'}}>読み込み中...</div>}

        {!loading && filtered.length === 0 && (
          <div style={{textAlign:'center',padding:60,color:'#888'}}>
            <div style={{fontSize:40,marginBottom:12}}>🍺</div>
            <div style={{fontSize:16,fontWeight:700,marginBottom:8}}>現在空いているお店はありません</div>
            <div style={{fontSize:13,lineHeight:1.8}}>まだ始めたばかりで、掲載しているお店が少ない時間帯があります。<br/>時間をおいて、また開いてみてください。</div>
          </div>
        )}

        <div style={{display:'flex',flexDirection:'column',gap:12}}>
          {filtered.map((s: any) => (
            <div key={s.id} onClick={() => setDetail(s)} role="button" tabIndex={0} aria-label={`${s.store_name}の詳しい情報を見る`}
              onKeyDown={e => { if (e.key === 'Enter') setDetail(s) }}
              style={{cursor:'pointer',background:'#fff',borderRadius:18,border:'1px solid rgba(0,0,0,0.08)',overflow:'hidden',opacity:(s.status === 'full' || minutesSinceUpdate(s.expires_at) >= STALE_MIN) ? 0.55 : 1}}>
              {s.photo_url && (
                <div style={{width:'100%',height:160,overflow:'hidden'}}>
                  <img src={s.photo_url} alt={s.store_name} style={{width:'100%',height:'100%',objectFit:'cover'}}/>
                </div>
              )}
              <div style={{padding:18}}>
              <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:10}}>
                <div style={{width:46,height:46,borderRadius:12,background:'#fff7ed',display:'flex',alignItems:'center',justifyContent:'center',fontSize:22}}>
                  {GENRE_ICONS[s.genre] || '🍴'}
                </div>
                <div style={{flex:1}}>
                  <div style={{fontSize:16,fontWeight:700}}>{s.store_name}</div>
                  <div style={{fontSize:12,color:'#888',display:'flex',gap:8,alignItems:'center'}}>
                    <span>{s.area}</span>
                    {sortByDistance && s._distance !== null && (
                      <span style={{background:'#fff7ed',color:'#f97316',fontSize:11,fontWeight:600,padding:'2px 8px',borderRadius:20}}>
                        📍 {formatDistance(s._distance)}
                      </span>
                    )}
                  </div>
                </div>
                <div style={{fontSize:13,fontWeight:700,color:STATUS_COLORS[s.status]||'#22c55e'}}>
                  {STATUS_LABELS[s.status]||'空きあり'}
                </div>
              </div>
              {s.status === 'full' ? (
                <div style={{fontSize:13,color:'#888',fontWeight:700,marginBottom:6}}>いまは満席です。空きが出たらここに表示されます</div>
              ) : (
                <div style={{fontSize:13,color:'#f97316',fontWeight:700,marginBottom:6}}>
                  {formatTables(s.tables)}空き
                </div>
              )}
              {s.memo && <div style={{fontSize:12,color:'#888',marginBottom:8}}>{s.memo}</div>}
              {s.status !== 'full' && minutesSinceUpdate(s.expires_at) >= STALE_MIN && (
                <div style={{fontSize:12,color:'#92400e',background:'#fef3c7',borderRadius:8,padding:'4px 10px',marginBottom:8,display:'inline-block'}}>30分以上前の情報です。埋まっているかもしれません</div>
              )}
              {(s.full_reports ?? 0) > 0 && (
                <div style={{fontSize:12,color:'#b91c1c',background:'#fef2f2',borderRadius:8,padding:'4px 10px',marginBottom:8,display:'inline-block'}}>「満席だった」という報告が{s.full_reports}件あります</div>
              )}
              <div style={{display:'flex',alignItems:'center',justifyContent:'space-between'}}>
                <span style={{fontSize:12,color:'#888'}}>{timeLabel(s.from_time)}〜{timeLabel(s.to_time)} 受付{updatedLabel(s.expires_at) && <span style={{color:'#bbb',marginLeft:8}}>{updatedLabel(s.expires_at)}</span>}</span>
                {(
                  <a href={routeHref(s)} target="_blank" rel="noreferrer" onClick={e => { e.stopPropagation(); logEvent(s.id, 'route') }}
                    style={{background:'#f97316',color:'#fff',padding:'8px 16px',borderRadius:20,fontSize:13,fontWeight:700,textDecoration:'none'}}>
                    📍 経路を見る
                  </a>
                )}
              </div>
              <div style={{marginTop:10,display:'flex',justifyContent:'space-between',alignItems:'center'}} onClick={e => e.stopPropagation()}>
                <button onClick={() => setDetail(s)} style={{fontSize:12,color:'#f97316',fontWeight:700,background:'none',border:'none',cursor:'pointer',padding:0}}>お店の詳しい情報 ›</button>
                {reportMsg[s.id]
                  ? <span style={{fontSize:11,color:'#888'}}>{reportMsg[s.id]}</span>
                  : s.status !== 'full' && !reported.includes(String(s.id)) && (
                    <button onClick={() => reportFull(s.id)} style={{fontSize:11,color:'#999',background:'none',border:'none',textDecoration:'underline',cursor:'pointer',padding:0}}>行ったら満席だった</button>
                  )}
              </div>
              </div>
            </div>
          ))}
        </div>

        {detail && (
          <div onClick={() => setDetail(null)} style={{position:'fixed',inset:0,background:'rgba(20,16,12,0.55)',zIndex:50,display:'flex',alignItems:'flex-end',justifyContent:'center'}}>
            <div role="dialog" aria-modal="true" aria-label={`${detail.store_name}の詳しい情報`} onClick={e => e.stopPropagation()}
              style={{background:'#fff',width:'100%',maxWidth:560,maxHeight:'92vh',overflowY:'auto',borderRadius:'20px 20px 0 0',position:'relative'}}>
              <button onClick={() => setDetail(null)} aria-label="閉じる" style={{position:'absolute',top:10,right:10,zIndex:2,width:36,height:36,borderRadius:'50%',border:'none',background:'rgba(255,255,255,0.92)',fontSize:20,cursor:'pointer',boxShadow:'0 1px 4px rgba(0,0,0,0.15)'}}>×</button>
              {detail.photo_url ? (
                <img src={detail.photo_url} alt={detail.store_name} style={{width:'100%',height:260,objectFit:'cover',display:'block'}}/>
              ) : (
                <div style={{height:120,background:'#fff7ed',display:'flex',alignItems:'center',justifyContent:'center',fontSize:44}}>{GENRE_ICONS[detail.genre] || '🍴'}</div>
              )}
              <div style={{padding:'18px 20px 28px'}}>
                <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:12}}>
                  <div>
                    <div style={{fontSize:20,fontWeight:800,lineHeight:1.4}}>{detail.store_name}</div>
                    <div style={{fontSize:13,color:'#888',marginTop:2}}>{detail.area}</div>
                  </div>
                  <div style={{fontSize:14,fontWeight:700,color:STATUS_COLORS[detail.status]||'#22c55e',whiteSpace:'nowrap',marginTop:4}}>{STATUS_LABELS[detail.status]||'空きあり'}</div>
                </div>

                <div style={{marginTop:14,background:'#fff7ed',borderRadius:12,padding:'12px 14px'}}>
                  {detail.status === 'full'
                    ? <div style={{fontSize:14,fontWeight:700,color:'#666'}}>いまは満席です</div>
                    : <><div style={{fontSize:12,color:'#9a3412',marginBottom:2}}>いま空いている席</div><div style={{fontSize:15,fontWeight:800,color:'#c2410c',lineHeight:1.6}}>{formatTables(detail.tables)}</div></>}
                  <div style={{fontSize:12,color:'#7c5a3a',marginTop:4}}>{timeLabel(detail.from_time)}〜{timeLabel(detail.to_time)} 受付{updatedLabel(detail.expires_at) ? `　${updatedLabel(detail.expires_at)}` : ''}</div>
                  {detail.memo && <div style={{fontSize:13,color:'#444',marginTop:6}}>{detail.memo}</div>}
                </div>

                {Array.isArray(detail.tables) && detail.tables.length > 0 && (
                  <div style={{marginTop:18}}>
                    <div style={{fontSize:13,fontWeight:700,color:'#333',marginBottom:6}}>席の種類</div>
                    <div style={{display:'flex',flexWrap:'wrap',gap:6}}>
                      {detail.tables.map((t: any) => (
                        <span key={t.id} style={{fontSize:12,padding:'5px 10px',borderRadius:20,border:'1px solid rgba(0,0,0,0.1)',color:Number(t.n)>0?'#c2410c':'#999',background:Number(t.n)>0?'#fff7ed':'#fafafa'}}>
                          {t.label}{Number(t.n) > 0 ? `　空き${t.n}${t.unit}` : '　空きなし'}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {(detail.address || detail.access) && (
                  <div style={{marginTop:18}}>
                    <div style={{fontSize:13,fontWeight:700,color:'#333',marginBottom:6}}>場所</div>
                    {detail.access && <div style={{fontSize:14,color:'#333',marginBottom:2}}>{detail.access}</div>}
                    {detail.address && <div style={{fontSize:13,color:'#666'}}>{detail.address}</div>}
                  </div>
                )}

                {(
                  <a href={routeHref(detail)} target="_blank" rel="noreferrer"
                    onClick={() => logEvent(detail.id, 'route')}
                    style={{display:'block',marginTop:20,textAlign:'center',background:'#f97316',color:'#fff',padding:'14px',borderRadius:14,fontSize:16,fontWeight:800,textDecoration:'none'}}>
                    📍 経路を見る（Googleマップ）
                  </a>
                )}
                <a href={`/s/${detail.store_code}`} style={{display:'block',textAlign:'center',marginTop:10,fontSize:13,color:'#c2410c',fontWeight:700}}>このお店のページを開く（共有・ブックマーク用）</a>
                <div style={{fontSize:11,color:'#999',marginTop:12,lineHeight:1.7}}>空き状況はお店が出している目安です。予約はできません。直接お店へ向かってください。</div>
              </div>
            </div>
          </div>
        )}

        <section style={{marginTop:40,padding:'20px 4px',borderTop:'1px solid rgba(0,0,0,0.08)',color:'#666',fontSize:13,lineHeight:1.8}}>
          <h2 style={{fontSize:15,fontWeight:700,color:'#333',margin:'0 0 6px'}}>AkiBoardについて</h2>
          <p style={{margin:'0 0 8px'}}>AkiBoard（アキボード）は、梅田周辺の居酒屋・バーなどが「いま空いている席」をその場で出しているサービスです。予約なしで入れるお店を、近い順に探せます。会員登録はいりません。</p>
          <p style={{margin:0}}>
            <a href="https://www.officialaxia.com/akiboard/" style={{color:'#f97316'}}>お店の方へ（掲載について）</a>
            <span style={{margin:'0 8px',color:'#ccc'}}>|</span>
            <a href="https://www.officialaxia.com/" style={{color:'#888'}}>運営：AXIA</a>
          </p>
        </section>
      </div>
    </div>
  )
}
