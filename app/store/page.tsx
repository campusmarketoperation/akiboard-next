'use client'

import emailjs from '@emailjs/browser'
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'

const GENRES: [string, string][] = [['izakaya','居酒屋'],['bar','バー'],['other','その他']]
const AREA_SUGGESTIONS = ['梅田','北新地','中崎町','福島','天満','難波','心斎橋']
const FROM_TIMES = ['11:00','12:00','13:00','14:00','15:00','16:00','17:00','17:30','18:00','18:30','19:00','19:30','20:00','20:30','21:00','21:30','22:00','22:30','23:00','24:00']
const TO_TIMES = ['14:00','15:00','16:00','17:00','18:00','19:00','20:00','21:00','22:00','22:30','23:00','23:30','24:00','25:00','26:00','27:00','28:00','29:00']
// ---- お店の席 ---------------------------------------------------------------
// お店ごとに「何名の、どんな席が、いくつあるか」を自由に決められる
type SeatKind = 'table' | 'counter' | 'zashiki' | 'koshitsu'
type Seat = { id: string; kind: SeatKind; size: number; count: number }
type Vac = Record<string, number> // 席の id → いま空いている数
const KINDS: [SeatKind, string][] = [['table', 'テーブル'], ['counter', 'カウンター'], ['zashiki', '座敷'], ['koshitsu', '個室']]
// 以前の固定の席（2名席・4名席・6名以上・カウンター）
const LEGACY: Record<string, [SeatKind, number]> = { t2: ['table', 2], t4: ['table', 4], t6: ['table', 6], tc: ['counter', 1] }

function seatLabel(s: Seat) {
  if (s.kind === 'counter') return s.size > 1 ? `カウンター${s.size}名` : 'カウンター'
  if (s.kind === 'zashiki') return `座敷${s.size}名`
  if (s.kind === 'koshitsu') return `個室${s.size}名`
  return `${s.size}名席`
}
function seatUnit(s: Seat) {
  if (s.kind === 'counter') return s.size > 1 ? '組' : '席'
  return s.kind === 'koshitsu' ? '部屋' : '卓'
}
function seatsPer(s: Seat) {
  return Math.max(1, s.size || 1)
}
function toNum(v: any, max = 200) {
  const n = parseInt(String(v ?? '').replace(/[０-９]/g, d => String('０１２３４５６７８９'.indexOf(d))).replace(/[^0-9]/g, ''), 10)
  return n > 0 ? Math.min(n, max) : 0
}
function cleanSeat(s: any): Seat {
  const kind: SeatKind = KINDS.some(([k]) => k === s?.kind) ? s.kind : 'table'
  return { id: String(s?.id || newId()), kind, size: Math.max(1, toNum(s?.size, 50) || (kind === 'counter' ? 1 : 2)), count: toNum(s?.count) }
}
function newId() {
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}
// 保存されている席（新しい形の配列／以前の形のオブジェクト）を、席の一覧にそろえる
function normalizeLayout(raw: any): Seat[] {
  if (Array.isArray(raw)) return raw.map(cleanSeat).filter(s => s.count > 0)
  if (raw && typeof raw === 'object') {
    return Object.entries(LEGACY)
      .map(([id, [kind, size]]) => ({ id, kind, size, count: toNum(raw[id]) }))
      .filter(s => s.count > 0)
  }
  return []
}
function hasLayout(raw: any) {
  return normalizeLayout(raw).length > 0
}
function capacityOf(items: Seat[]) {
  return items.reduce((a, s) => a + seatsPer(s) * s.count, 0)
}
const DEFAULT_LAYOUT: Seat[] = [
  { id: 't2', kind: 'table', size: 2, count: 0 },
  { id: 't4', kind: 'table', size: 4, count: 0 },
  { id: 'tc', kind: 'counter', size: 1, count: 0 },
]
function editorItems(raw: any): Seat[] {
  const items = normalizeLayout(raw)
  return items.length ? items : DEFAULT_LAYOUT.map(s => ({ ...s }))
}
function cleanLayout(items: Seat[]): Seat[] {
  return items.map(cleanSeat).filter(s => s.count > 0)
}
// 公開中の空き（新しい形の配列／以前の形のオブジェクト）を「id → 数」にそろえる
function toVac(raw: any): Vac {
  if (Array.isArray(raw)) return Object.fromEntries(raw.map((r: any) => [String(r.id), toNum(r.n)]))
  if (raw && typeof raw === 'object') return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, toNum(v)]))
  return {}
}
function anyVac(v: Vac) {
  return Object.values(v).some(n => n > 0)
}
// お客さんの画面に出す形（ラベルと単位も一緒に保存する）
function liveTables(v: Vac, items: Seat[]) {
  return items.map(s => ({ id: s.id, label: seatLabel(s), unit: seatUnit(s), size: seatsPer(s), n: Math.min(v[s.id] || 0, s.count) }))
}
// 空いている席の数（だいたい）
function freeOf(v: Vac, items: Seat[]) {
  if (items.length) return items.reduce((a, s) => a + seatsPer(s) * (v[s.id] || 0), 0)
  return Object.entries(v).reduce((a, [k, n]) => a + (LEGACY[k] ? (LEGACY[k][0] === 'counter' ? 1 : LEGACY[k][1]) : 2) * n, 0)
}
// お店の席の合計に対して、いま何割空いているかで「余裕あり／空きあり／残りわずか」を決める。
// 20席の店で8席空きなら余裕あり、80席の店で8席空きなら残りわずか、になる。
function statusFromVac(v: Vac, items: Seat[]): 'open' | 'some' | 'few' {
  const cap = capacityOf(items)
  const free = freeOf(v, items)
  if (cap > 0) {
    const r = free / cap
    return r >= 0.3 ? 'open' : r >= 0.12 ? 'some' : 'few'
  }
  return free >= 10 ? 'open' : free >= 4 ? 'some' : 'few'
}
function vacSummary(v: Vac, items: Seat[]) {
  if (items.length) return items.filter(s => (v[s.id] || 0) > 0).map(s => `${seatLabel(s)}${v[s.id]}${seatUnit(s)}`).join('・')
  return Object.entries(v).filter(([, n]) => n > 0).map(([k, n]) => k).join('・')
}
const STATUS_TEXT: Record<string, string> = { open: '◎ 余裕あり', some: '○ 空きあり', few: '△ 残りわずか', full: 'ただいま満席' }
function timeLabel(t: string) {
  const [h, m] = t.split(':').map(Number)
  return h >= 24 ? `翌${h - 24}:${String(m).padStart(2, '0')}` : t
}

// 住所 → 緯度経度。日本の住所に強い国土地理院を先に使い、だめなら OpenStreetMap
async function geocode(address: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const res = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(address)}`)
    const data = await res.json()
    const c = data?.[0]?.geometry?.coordinates
    if (c && c.length === 2) return { lat: Number(c[1]), lng: Number(c[0]) }
  } catch {}
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(address)}&format=json&limit=1`, { headers: { 'Accept-Language': 'ja' } })
    const data = await res.json()
    if (data.length > 0) return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) }
  } catch {}
  return null
}

// GoogleマップのURLを入れていなくても、店名と住所から「経路を見る」のリンクを作る
function routeUrl(st: any): string {
  if (st?.mapUrl) return st.mapUrl
  const q = [st?.name, st?.address].filter(Boolean).join(' ')
  if (st?.address) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`
  if (st?.lat && st?.lng) return `https://www.google.com/maps/search/?api=1&query=${st.lat},${st.lng}`
  return ''
}

// お店の席を決める欄：種類・人数・数を1行ずつ。行は増やしたり消したりできる
function SeatEditor({ value, onChange }: { value: Seat[]; onChange: (v: Seat[]) => void }) {
  const total = capacityOf(cleanLayout(value))
  const set = (i: number, patch: Partial<Seat>) => onChange(value.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const box = { padding: '8px 6px', border: '1px solid rgba(0,0,0,0.12)', borderRadius: 8, fontSize: 15, background: '#fff' } as const
  return (
    <div>
      {value.map((s, i) => (
        <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <select value={s.kind} onChange={e => set(i, { kind: e.target.value as SeatKind, size: e.target.value === 'counter' ? 1 : (s.kind === 'counter' && s.size === 1 ? 2 : s.size) })}
            aria-label="席の種類" style={{ ...box, flex: '1 1 auto', minWidth: 0 }}>
            {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <span style={{ display: 'flex', alignItems: 'center', gap: 2, flex: 'none' }}>
            <input type="number" inputMode="numeric" min={1} value={s.size || ''} onChange={e => set(i, { size: toNum(e.target.value, 50) })}
              aria-label={`${seatLabel(s)}の人数`} style={{ ...box, width: 46, textAlign: 'right' }}/>
            <span style={{ fontSize: 12, color: '#666' }}>名</span>
          </span>
          <span style={{ fontSize: 12, color: '#999', flex: 'none' }}>×</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 2, flex: 'none' }}>
            <input type="number" inputMode="numeric" min={0} value={s.count || ''} placeholder="0" onChange={e => set(i, { count: toNum(e.target.value) })}
              aria-label={`${seatLabel(s)}の数`} style={{ ...box, width: 50, textAlign: 'right' }}/>
            <span style={{ fontSize: 12, color: '#666', width: 26 }}>{seatUnit(s)}</span>
          </span>
          <button onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`${seatLabel(s)}を消す`}
            style={{ flex: 'none', width: 30, height: 30, border: 'none', background: 'none', color: '#bbb', fontSize: 18, cursor: 'pointer' }}>×</button>
        </div>
      ))}
      <button onClick={() => onChange([...value, { id: newId(), kind: 'table', size: 2, count: 0 }])}
        style={{ background: 'none', border: '1px dashed #f97316', color: '#f97316', borderRadius: 10, padding: '8px 12px', fontSize: 13, fontWeight: 700, cursor: 'pointer', width: '100%' }}>
        ＋ 席の種類を足す
      </button>
      <div style={{ fontSize: 12, color: total > 0 ? '#555' : '#aaa', marginTop: 6 }}>
        {total > 0 ? `合計 約${total}席` : '例：「テーブル 2名 × 4卓」「カウンター 1名 × 8席」「個室 6名 × 1部屋」'}
      </div>
    </div>
  )
}

// お店の専用ページ（akiboard.jp/s/店舗コード）を、お店のお客さんに教えるためのカード
function ShareCard({ code, name }: { code: string; name: string }) {
  const url = `https://www.akiboard.jp/s/${code}`
  const [open, setOpen] = useState(false)
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!open || qr) return
    import('qrcode').then(m => m.toDataURL(url, { width: 600, margin: 1, color: { dark: '#231d19', light: '#ffffff' } })).then(setQr).catch(() => {})
  }, [open, qr, url])
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch {}
  }
  return (
    <div style={{background:'#fff',borderRadius:14,border:'1px solid rgba(0,0,0,0.08)',padding:'12px 14px',marginBottom:14}}>
      <button onClick={()=>setOpen(!open)} aria-expanded={open} style={{width:'100%',display:'flex',justifyContent:'space-between',alignItems:'center',background:'none',border:'none',padding:0,cursor:'pointer',textAlign:'left'}}>
        <span>
          <span style={{display:'block',fontSize:13,fontWeight:700,color:'#333'}}>お店のページをお客さんに教える</span>
          <span style={{display:'block',fontSize:11,color:'#888',marginTop:2}}>Instagram のプロフィールや店頭のQRから、いまの空きを見てもらえます</span>
        </span>
        <span style={{fontSize:18,color:'#f97316',flex:'none',marginLeft:8}}>{open ? '−' : '＋'}</span>
      </button>
      {open && (
        <div style={{marginTop:12}}>
          <div style={{display:'flex',gap:6}}>
            <input readOnly value={url} onFocus={e=>e.currentTarget.select()} aria-label="お店のページのURL"
              style={{flex:1,minWidth:0,padding:'9px 10px',border:'1px solid rgba(0,0,0,0.12)',borderRadius:10,fontSize:13,background:'#faf7f2'}}/>
            <button onClick={copy} style={{flex:'none',padding:'0 14px',background:'#f97316',color:'#fff',border:'none',borderRadius:10,fontSize:13,fontWeight:700,cursor:'pointer'}}>{copied ? 'コピーしました' : 'コピー'}</button>
          </div>
          <ol style={{fontSize:12,color:'#555',lineHeight:1.8,margin:'10px 0 0',paddingLeft:18}}>
            <li>Instagram の「プロフィールを編集」→「リンク」に貼ると、フォロワーがいつでも空きを見られます。</li>
            <li>「今日空いてます」の投稿やストーリーズにも、このリンクを添えてください。</li>
            <li>店頭や入口にQRを貼っておくと、通りがかった人が空きを確かめられます。</li>
          </ol>
          <div style={{display:'flex',alignItems:'center',gap:12,marginTop:12}}>
            {qr ? <img src={qr} alt={`${name}のページのQRコード`} style={{width:96,height:96,borderRadius:8,border:'1px solid #eee'}}/> : <div style={{width:96,height:96,borderRadius:8,background:'#f5f4f0'}}/>}
            <div style={{display:'flex',flexDirection:'column',gap:6,flex:1}}>
              <a href={`/s/${code}/poster`} target="_blank" rel="noreferrer" style={{textAlign:'center',padding:'9px 10px',background:'#231d19',color:'#fff',borderRadius:10,fontSize:13,fontWeight:700,textDecoration:'none'}}>店頭用のポップを印刷する</a>
              {qr && <a href={qr} download={`akiboard-${code}-qr.png`} style={{textAlign:'center',padding:'8px 10px',border:'1px solid rgba(0,0,0,0.12)',color:'#444',borderRadius:10,fontSize:12,textDecoration:'none'}}>QRの画像を保存</a>}
              <a href={`/s/${code}`} target="_blank" rel="noreferrer" style={{textAlign:'center',fontSize:12,color:'#f97316'}}>お客さんからの見え方を確かめる</a>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default function StorePage() {
  const [screen, setScreen] = useState<'loading'|'login'|'register'|'verify'|'complete'|'app'>('loading')
  const [session, setSession] = useState<any>(null)
  const [liveStatus, setLiveStatus] = useState<any>(null)
  const [tables, setTables] = useState<Vac>({})
  const [fromTime, setFromTime] = useState('21:00')
  const [toTime, setToTime] = useState('25:00')
  const [memo, setMemo] = useState('')
  const [issuedCode, setIssuedCode] = useState('')
  const [tab, setTab] = useState<'publish'|'register'>('publish')
  const [timerMin, setTimerMin] = useState(60)
  const [publishing, setPublishing] = useState(false)
  const [lastValues, setLastValues] = useState<{ tables: Vac; fromTime: string; toTime: string; memo: string } | null>(null)
  const [undoRow, setUndoRow] = useState<any>(null)
  const [showHomeTip, setShowHomeTip] = useState(false)
  const [billing, setBilling] = useState<any>(undefined) // undefined=読み込み中, null=請求テーブル未設定
  const [billingBusy, setBillingBusy] = useState(false)
  const [billingMsg, setBillingMsg] = useState('')
  const [stats, setStats] = useState<{ todayView: number; todayRoute: number; weekView: number; weekRoute: number; weekPage?: number } | null>(null)
  const [publishErr, setPublishErr] = useState('')

  // ログインフォーム（Supabase Auth：メールアドレス＋パスワード）
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPass, setLoginPass] = useState('')
  const [loginErr, setLoginErr] = useState('')
  const [busy, setBusy] = useState(false)

  // 新規登録フォーム
  const [regName, setRegName] = useState('')
  const [regArea, setRegArea] = useState('')
  const [signupLayout, setSignupLayout] = useState<Seat[]>(() => editorItems(null))
  const [regEmail, setRegEmail] = useState('')
  const [regPass, setRegPass] = useState('')
  const [regPass2, setRegPass2] = useState('')
  const [regErr, setRegErr] = useState('')

  // 店舗情報編集フォーム
  const [regStoreName, setRegStoreName] = useState('')
  const [regStoreArea, setRegStoreArea] = useState('')
  const [regAccess, setRegAccess] = useState('')
  const [regMapUrl, setRegMapUrl] = useState('')
  const [regAddress, setRegAddress] = useState('')
  const [photoUrl, setPhotoUrl] = useState('')
  const [regGenre, setRegGenre] = useState('izakaya')
  const [regLayout, setRegLayout] = useState<Seat[]>(() => editorItems(null))
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoMsg, setPhotoMsg] = useState('')
  const [saveNotice, setSaveNotice] = useState(false)
  const [infoErr, setInfoErr] = useState('')
  const [layoutDraft, setLayoutDraft] = useState<Seat[]>(() => editorItems(null))
  const [seatsMsg, setSeatsMsg] = useState('')
  const [geocoding, setGeocoding] = useState(false)

  useEffect(() => {
    // ページを開いたとき、ログイン済みなら店舗情報を読み込む
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) loadStore(data.session.user)
      else setScreen('login')
    })
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setSession(null)
        setLiveStatus(null)
        setScreen('login')
      }
    })
    return () => { sub.subscription.unsubscribe() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!session || !liveStatus) return
    const t = setInterval(() => fetchStats(session.code), 60000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.code, liveStatus?.id])

  useEffect(() => {
    if (!session) return
    const q = new URLSearchParams(window.location.search).get('billing')
    if (q === 'success') {
      setBillingMsg('カードの登録ありがとうございます。反映まで少しお待ちください')
      const timers = [2000, 5000, 10000].map(ms => setTimeout(() => fetchBilling(session.code), ms))
      window.history.replaceState(null, '', '/store')
      return () => timers.forEach(clearTimeout)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.code])

  useEffect(() => {
    try {
      const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone
      if (!standalone && !localStorage.getItem('akiboard_home_tip')) setShowHomeTip(true)
    } catch {}
  }, [])

  useEffect(() => {
    if (!liveStatus) return
    const interval = setInterval(() => {
      const remaining = Math.ceil((new Date(liveStatus.expires_at).getTime() - Date.now()) / 60000)
      setTimerMin(Math.max(0, remaining))
    }, 30000)
    const remaining = Math.ceil((new Date(liveStatus.expires_at).getTime() - Date.now()) / 60000)
    setTimerMin(Math.max(0, remaining))
    return () => clearInterval(interval)
  }, [liveStatus])

  async function fetchLiveStatus(code: string, store?: any) {
    const now = new Date().toISOString()
    const { data } = await supabase
      .from('live_statuses')
      .select('*')
      .eq('store_code', code)
      .gt('expires_at', now)
      .neq('status', 'closed')
      .order('created_at', { ascending: false })
      .limit(1)
    const row = data && data.length > 0 ? data[0] : null
    setLiveStatus(row)
    // 公開中の内容が古い住所・経路のままなら、お店の情報に合わせて直す
    if (row && store) {
      const url = routeUrl(store)
      const stale = (url && row.map_url !== url) || (store.lat && !row.lat) || (store.address && 'address' in row && row.address !== store.address)
      if (stale) {
        const base = { map_url: url || row.map_url, lat: store.lat || null, lng: store.lng || null }
        const res = await supabase.from('live_statuses').update({ ...base, address: store.address || null, access: store.access || null }).eq('id', row.id).select().single()
        const fixed = res.error ? (await supabase.from('live_statuses').update(base).eq('id', row.id).select().single()).data : res.data
        if (fixed) setLiveStatus(fixed)
      }
    }
  }

  // 前回公開した内容を、入力欄に最初から入れておく
  async function loadLastValues(code: string) {
    const { data } = await supabase
      .from('live_statuses')
      .select('tables, from_time, to_time, memo')
      .eq('store_code', code)
      .order('created_at', { ascending: false })
      .limit(5)
    // 「満席」だけを出した回は席の数が0なので飛ばす
    const last = data && (data.find((d: any) => anyVac(toVac(d.tables))) || data[0])
    if (!last) return
    const t = toVac(last.tables)
    setTables(t)
    if (last.from_time) setFromTime(last.from_time)
    if (last.to_time) setToTime(last.to_time)
    setMemo(last.memo || '')
    if (anyVac(t)) {
      setLastValues({ tables: t, fromTime: last.from_time || fromTime, toTime: last.to_time || toTime, memo: last.memo || '' })
    }
  }

  function generateCode() {
    return 'AKIB-' + Math.floor(1000 + Math.random() * 9000)
  }

  function applyStore(row: any) {
    const s = { code: row.code, name: row.name, area: row.area, genre: row.genre || 'izakaya', mapUrl: row.map_url, access: row.access, address: row.address, lat: row.lat, lng: row.lng, storePhotoUrl: row.photo_url, seats: row.seats ?? null, layout: row.layout ?? null }
    setSession(s)
    setRegLayout(editorItems(row.layout))
    setLayoutDraft(editorItems(row.layout))
    setRegStoreName(row.name || '')
    setRegStoreArea(row.area || '')
    setRegAccess(row.access || '')
    setRegMapUrl(row.map_url || '')
    setRegAddress(row.address || '')
    setPhotoUrl(row.photo_url || '')
    setRegGenre(GENRES.some(([v]) => v === row.genre) ? row.genre : (row.genre ? 'other' : 'izakaya'))
    fetchLiveStatus(row.code, s)
    // 住所はあるのに位置がまだ取れていないお店は、ここで取り直す（近い順の並べ替えに使う）
    if (row.address && !row.lat) {
      geocode(row.address).then(async pos => {
        if (!pos) return
        await supabase.from('stores').update({ lat: pos.lat, lng: pos.lng }).eq('code', row.code)
        setSession((prev: any) => (prev && prev.code === row.code ? { ...prev, ...pos } : prev))
        fetchLiveStatus(row.code, { ...s, ...pos })
      })
    }
    fetchBilling(row.code)
    fetchStats(row.code)
    loadLastValues(row.code)
  }

  // ログイン中ユーザーの店舗を取得。なければ（1）旧方式の店舗を引き継ぐ、（2）新規作成する
  async function loadStore(user: any) {
    const { data: own } = await supabase.from('stores').select('*').eq('owner_id', user.id).maybeSingle()
    if (own) { applyStore(own); setScreen('app'); return }

    const { data: claimed } = await supabase.rpc('claim_store_by_email')
    if (claimed && claimed.length > 0) { applyStore(claimed[0]); setScreen('app'); return }

    const meta = user.user_metadata || {}
    if (!meta.store_name) {
      setLoginErr('店舗情報が見つかりません。新規登録からやり直してください')
      await supabase.auth.signOut()
      return
    }
    for (let i = 0; i < 5; i++) {
      const code = generateCode()
      const { data: created, error } = await supabase.from('stores').insert({
        code, name: meta.store_name, area: meta.area, email: user.email, genre: 'izakaya', owner_id: user.id
      }).select().single()
      if (!error && created) {
        const layout = normalizeLayout(meta.layout)
        if (layout.length) {
          const seats = capacityOf(layout)
          await supabase.from('stores').update({ layout, seats }).eq('code', code)
          created.layout = layout
          created.seats = seats
        }
        applyStore(created)
        setIssuedCode(code)
        emailjs.init('M8Uh82xbEBhX85YRa')
        emailjs.send('service_zfi6l4c', 'template_a0upj4b', {
          to_email: user.email,
          store_name: meta.store_name,
          store_code: code,
        }).catch(e => console.warn('メール送信エラー:', e))
        setScreen('complete')
        return
      }
      if (error && error.code !== '23505') { // 23505 = 店舗コードの重複 → 別のコードで再試行
        setLoginErr('店舗の作成に失敗しました: ' + error.message)
        setScreen('login')
        return
      }
    }
    setLoginErr('店舗の作成に失敗しました。もう一度お試しください')
    setScreen('login')
  }

  async function doLogin() {
    setBusy(true)
    setLoginErr('')
    const { data, error } = await supabase.auth.signInWithPassword({ email: loginEmail.trim(), password: loginPass })
    setBusy(false)
    if (error || !data.user) {
      setLoginErr(error?.message?.includes('Email not confirmed')
        ? 'メール確認がまだ完了していません。届いたメールのリンクを開いてください'
        : 'メールアドレスまたはパスワードが違います')
      return
    }
    setLoginPass('')
    await loadStore(data.user)
  }

  async function doRegister() {
    if (!regName || !regArea) { setRegErr('店舗名とエリアを入力してください'); return }
    if (cleanLayout(signupLayout).length === 0) { setRegErr('お店の席（2名席が何卓、など）を入れてください'); return }
    if (!regEmail.includes('@')) { setRegErr('正しいメールアドレスを入力してください'); return }
    if (regPass.length < 8) { setRegErr('パスワードは8文字以上にしてください'); return }
    if (regPass !== regPass2) { setRegErr('パスワードが一致しません'); return }

    setBusy(true)
    const { data, error } = await supabase.auth.signUp({
      email: regEmail.trim(),
      password: regPass,
      options: {
        data: { store_name: regName, area: regArea, layout: cleanLayout(signupLayout) },
        emailRedirectTo: `${window.location.origin}/store`,
      },
    })
    setBusy(false)
    if (error) { setRegErr('登録に失敗しました: ' + error.message); return }
    setRegPass('')
    setRegPass2('')
    setRegErr('')

    if (data.session && data.user) {
      // メール確認が不要な設定の場合はそのまま店舗を作成
      await loadStore(data.user)
    } else {
      // メール確認が必要な設定の場合：確認後にログインすると店舗が作成される
      setScreen('verify')
    }
  }

  async function doLogout() {
    await supabase.auth.signOut()
    setSession(null)
    setLiveStatus(null)
    setScreen('login')
  }

  function freshFields() {
    const fields: Record<string, any> = { expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() }
    if (liveStatus && 'full_reports' in liveStatus) fields.full_reports = 0
    // 公開したあとに住所などを直していても、延長や席の変更のときに最新にする
    const url = routeUrl(session)
    if (url) fields.map_url = url
    return fields
  }

  // お客さんの詳しい画面に出す住所・最寄り駅も一緒に保存する（列がまだない環境では、それ以外だけ保存）
  async function insertLive(row: Record<string, any>) {
    const extra = { address: session?.address || null, access: session?.access || null }
    const res = await supabase.from('live_statuses').insert({ ...row, ...extra }).select().single()
    if (res.error && /address|access/.test(res.error.message || '')) {
      return await supabase.from('live_statuses').insert(row).select().single()
    }
    return res
  }

  async function publish(v?: { tables: Vac; fromTime: string; toTime: string; memo: string }) {
    if (!session || publishing) return
    if (blocked) { setPublishErr('無料期間が終わっています。カードを登録すると公開できます'); return }
    if (!hasLayout(session.layout)) { setPublishErr('先に、上の「お店の席」を入れてください'); return }
    const t = v ? v.tables : tables
    if (Object.values(t).every(n => n === 0)) { setPublishErr('空いている席を1つ以上入れてください'); return }
    setPublishing(true)
    setPublishErr('')
    const { data, error } = await insertLive({
      store_code: session.code,
      store_name: session.name,
      area: session.area,
      genre: session.genre || 'izakaya',
      map_url: routeUrl(session),
      lat: session.lat || null,
      lng: session.lng || null,
      photo_url: session.storePhotoUrl || null,
      tables: liveTables(t, seatItems()),
      from_time: v ? v.fromTime : fromTime,
      to_time: v ? v.toTime : toTime,
      memo: v ? v.memo : memo,
      status: statusFromVac(t, seatItems()),
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    })
    setPublishing(false)
    if (!error && data) {
      setLiveStatus(data)
      setUndoRow(null)
      setLastValues({ tables: t, fromTime: v ? v.fromTime : fromTime, toTime: v ? v.toTime : toTime, memo: v ? v.memo : memo })
    } else setPublishErr('公開できませんでした。通信状況を確認して、もう一度押してください')
  }

  // 公開中に席が埋まったら −、増えたら ＋。0になったら自動で公開をやめる
  async function adjustLive(key: string, d: number) {
    if (!liveStatus) return
    const cur = toVac(liveStatus.tables)
    const next: Vac = { ...cur, [key]: Math.max(0, Math.min(maxFor(key), (cur[key] || 0) + d)) }
    if (Object.values(next).every(n => n === 0)) { await closeLive(); return }
    const rows = liveTables(next, seatItems())
    setLiveStatus({ ...liveStatus, tables: rows, status: statusFromVac(next, seatItems()) })
    const { data } = await supabase.from('live_statuses')
      .update({ tables: rows, status: statusFromVac(next, seatItems()), ...freshFields() })
      .eq('id', liveStatus.id).select().single()
    if (data) setLiveStatus(data)
  }

  async function extendTimer() {
    if (!liveStatus) return
    const { data } = await supabase.from('live_statuses')
      .update(freshFields())
      .eq('id', liveStatus.id).select().single()
    if (data) setLiveStatus(data)
  }

  async function closeLive() {
    if (!liveStatus) return
    const prev = liveStatus
    setLiveStatus(null)
    setUndoRow(prev)
    setTimeout(() => setUndoRow((u: any) => (u && u.id === prev.id ? null : u)), 8000)
    await supabase.from('live_statuses').update({ status: 'closed' }).eq('id', prev.id)
  }

  // ただいま満席：お客さんの画面には「満席」と出して、空いたらすぐ戻せるようにする
  async function setFull() {
    if (!liveStatus) return
    setLiveStatus({ ...liveStatus, status: 'full' })
    const { data, error } = await supabase.from('live_statuses')
      .update({ status: 'full', ...freshFields() }).eq('id', liveStatus.id).select().single()
    if (data) setLiveStatus(data)
    else if (error) { setPublishErr('切り替えられませんでした。もう一度押してください'); fetchLiveStatus(liveStatus.store_code) }
  }

  // 公開していないときに「ただいま満席」とだけ出す
  async function publishFull() {
    if (!session || publishing) return
    if (blocked) { setPublishErr('無料期間が終わっています。カードを登録すると公開できます'); return }
    if (!hasLayout(session.layout)) { setPublishErr('先に、上の「お店の席」を入れてください'); return }
    setPublishing(true)
    setPublishErr('')
    const { data } = await insertLive({
      store_code: session.code,
      store_name: session.name,
      area: session.area,
      genre: session.genre || 'izakaya',
      map_url: routeUrl(session),
      lat: session.lat || null,
      lng: session.lng || null,
      photo_url: session.storePhotoUrl || null,
      tables: liveTables({}, seatItems()),
      from_time: fromTime,
      to_time: toTime,
      memo: '',
      status: 'full',
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    })
    setPublishing(false)
    if (data) setLiveStatus(data)
    else setPublishErr('出せませんでした。通信状況を確認して、もう一度押してください')
  }

  // 満席 → 席が空いた。席の数が残っていればそのまま空きありに戻す。なければ入力画面へ
  async function reopenFromFull() {
    if (!liveStatus) return
    const t = toVac(liveStatus.tables)
    if (!anyVac(t)) {
      const id = liveStatus.id
      setLiveStatus(null)
      await supabase.from('live_statuses').update({ status: 'closed' }).eq('id', id)
      return
    }
    const st = statusFromVac(t, seatItems())
    setLiveStatus({ ...liveStatus, status: st })
    const { data } = await supabase.from('live_statuses')
      .update({ status: st, ...freshFields() }).eq('id', liveStatus.id).select().single()
    if (data) setLiveStatus(data)
  }

  async function undoClose() {
    if (!undoRow) return
    const prev = undoRow
    setUndoRow(null)
    const t = toVac(prev.tables)
    const fields: Record<string, any> = { status: statusFromVac(t, seatItems()), expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() }
    if ('full_reports' in prev) fields.full_reports = 0
    const { data } = await supabase.from('live_statuses').update(fields).eq('id', prev.id).select().single()
    if (data) setLiveStatus(data)
  }

  // お客さんの画面で表示された回数・経路を開いた回数（今日と直近7日）
  async function fetchStats(code: string) {
    const jstNow = new Date(Date.now() + 9 * 3600 * 1000)
    const todayStart = new Date(Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate()) - 9 * 3600 * 1000).toISOString()
    const weekStart = new Date(Date.now() - 7 * 86400 * 1000).toISOString()
    const count = async (kind: string, since: string) => {
      const { count, error } = await supabase.from('live_events').select('id', { count: 'exact', head: true })
        .eq('store_code', code).eq('kind', kind).gte('created_at', since)
      if (error) throw error
      return count || 0
    }
    try {
      const [todayView, todayRoute, weekView, weekRoute, weekPage] = await Promise.all([
        count('view', todayStart), count('route', todayStart), count('view', weekStart), count('route', weekStart),
        count('page', weekStart).catch(() => 0),
      ])
      setStats({ todayView, todayRoute, weekView, weekRoute, weekPage })
    } catch {
      setStats(null)
    }
  }

  async function fetchBilling(code: string, sync = true) {
    const { data, error } = await supabase.from('store_billing').select('*').eq('store_code', code).maybeSingle()
    setBilling(error ? null : data)
    if (['active', 'trialing', 'past_due'].includes(data?.subscription_status)) setBillingMsg('')
    // カード登録済みのお店は、Stripe 側の最新の状態（解約したかどうか等）に合わせ直す
    if (sync && data?.stripe_subscription_id) {
      const { data: auth } = await supabase.auth.getSession()
      const res = await fetch('/api/billing/sync', { method: 'POST', headers: { Authorization: `Bearer ${auth.session?.access_token || ''}` } }).catch(() => null)
      const json = res ? await res.json().catch(() => ({})) : {}
      if (json.synced) fetchBilling(code, false)
    }
  }

  // Stripeのカード登録画面・お支払い管理画面を開く
  async function openBilling(kind: 'checkout' | 'portal') {
    if (billingBusy) return
    setBillingBusy(true)
    setBillingMsg('')
    const { data } = await supabase.auth.getSession()
    const res = await fetch(`/api/billing/${kind}`, { method: 'POST', headers: { Authorization: `Bearer ${data.session?.access_token || ''}` } })
    const json = await res.json().catch(() => ({}))
    if (json.url) { window.location.href = json.url; return }
    setBillingBusy(false)
    setBillingMsg(json.error || 'うまく開けませんでした。もう一度お試しください')
  }

  // スマホの写真は大きいので、横1200pxのJPEGに縮めてから送る
  async function shrinkImage(file: File): Promise<Blob> {
    try {
      const bmp = await createImageBitmap(file)
      const scale = Math.min(1, 1200 / bmp.width)
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(bmp.width * scale)
      canvas.height = Math.round(bmp.height * scale)
      canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.82))
      return blob || file
    } catch {
      return file
    }
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !session) return
    setPhotoBusy(true)
    setPhotoMsg('')
    const blob = await shrinkImage(file)
    const path = `${session.code}/${Date.now()}.jpg`
    const { error } = await supabase.storage.from('store-photos').upload(path, blob, { contentType: 'image/jpeg' })
    if (error) {
      console.error('photo upload', error)
      setPhotoBusy(false)
      setPhotoMsg('写真を送れませんでした。もう一度お試しください')
      return
    }
    const { data } = supabase.storage.from('store-photos').getPublicUrl(path)
    setPhotoUrl(data.publicUrl)
    await supabase.from('stores').update({ photo_url: data.publicUrl }).eq('code', session.code)
    setSession({ ...session, storePhotoUrl: data.publicUrl })
    // 公開中なら、お客さんの画面の写真もすぐ差し替える
    if (liveStatus) {
      const { data: row } = await supabase.from('live_statuses').update({ photo_url: data.publicUrl }).eq('id', liveStatus.id).select().single()
      if (row) setLiveStatus(row)
    }
    setPhotoBusy(false)
    setPhotoMsg('写真を登録しました')
    setTimeout(() => setPhotoMsg(''), 3000)
  }

  async function saveSeats() {
    if (!session) return
    const layout = cleanLayout(layoutDraft)
    const seats = capacityOf(layout)
    if (seats <= 0) { setSeatsMsg('どれか1つ以上、数を入れてください'); return }
    setSeatsMsg('')
    const { error } = await supabase.from('stores').update({ layout, seats }).eq('code', session.code)
    if (error) { setSeatsMsg('保存できませんでした。時間をおいてもう一度お試しください'); return }
    setSession({ ...session, layout, seats })
    setRegLayout(editorItems(layout))
    setPublishErr('')
  }

  async function saveStoreInfo() {
    if (!session) return
    setInfoErr('')
    if (cleanLayout(regLayout).length === 0) { setInfoErr('お店の席（2名席が何卓、など）を入れてください'); return }
    if (!regAddress.trim() && !regMapUrl.trim()) { setInfoErr('住所を入力してください'); return }
    setGeocoding(true)

    let lat = session.lat || null
    let lng = session.lng || null

    if (regAddress) {
      const pos = await geocode(regAddress)
      if (pos) { lat = pos.lat; lng = pos.lng }
    }

    await supabase.from('stores').update({
      name: regStoreName,
      area: regStoreArea,
      genre: regGenre,
      access: regAccess,
      map_url: regMapUrl,
      address: regAddress,
      lat, lng,
    }).eq('code', session.code)
    const layout = cleanLayout(regLayout)
    const seats = capacityOf(layout)
    // 席の列をまだ追加していない環境でも、ほかの項目は保存できるように別で送る
    const { error: seatsErr } = await supabase.from('stores').update({ layout, seats }).eq('code', session.code)
    if (seatsErr) setInfoErr('お店の席を保存できませんでした。時間をおいてもう一度お試しください')

    const next = { ...session, name: regStoreName, area: regStoreArea, genre: regGenre, mapUrl: regMapUrl, access: regAccess, address: regAddress, lat, lng, ...(seatsErr ? {} : { layout, seats }) }
    setSession(next)
    // 公開中なら、お客さんの画面の店名・場所もすぐ直す
    if (liveStatus) {
      const base = { store_name: next.name, area: next.area, genre: next.genre, map_url: routeUrl(next), lat: next.lat, lng: next.lng }
      const res = await supabase.from('live_statuses').update({ ...base, address: next.address || null, access: next.access || null }).eq('id', liveStatus.id).select().single()
      const row = res.error ? (await supabase.from('live_statuses').update(base).eq('id', liveStatus.id).select().single()).data : res.data
      if (row) setLiveStatus(row)
    }
    setGeocoding(false)
    setSaveNotice(true)
    setTimeout(() => setSaveNotice(false), 3000)
  }

  function seatItems() {
    return normalizeLayout(session?.layout)
  }

  // 登録した席の数より多くは出せないようにする（席を登録していなければ20まで）
  function maxFor(key: string) {
    const it = seatItems().find(s => s.id === key)
    return it ? it.count : 0
  }
  const visibleRows: [string, string, string][] = seatItems().map(s => [s.id, seatLabel(s), seatUnit(s)])

  function changeTable(key: string, d: number) {
    setTables(prev => ({ ...prev, [key]: Math.max(0, Math.min(maxFor(key), (prev[key] || 0) + d)) }))
  }

  const trialEnds = billing?.trial_ends_at ? new Date(billing.trial_ends_at) : null
  const trialDaysLeft = trialEnds ? Math.ceil((trialEnds.getTime() - Date.now()) / 86400000) : 0
  const subscribed = ['active', 'trialing', 'past_due'].includes(billing?.subscription_status)
  // 請求テーブルがまだない（null）・読み込み中（undefined）は止めない
  const blocked = !!billing && !subscribed && trialDaysLeft <= 0
  const endLabel = trialEnds ? `${trialEnds.getMonth() + 1}月${trialEnds.getDate()}日` : ''
  const cancelAt = billing?.cancel_at ? new Date(billing.cancel_at) : null
  const cancelLabel = cancelAt ? `${cancelAt.getMonth() + 1}月${cancelAt.getDate()}日` : ''

  const counter = (k: string, l: string, u: string, val: number, onMinus: () => void, onPlus: () => void) => (
    <div key={k} style={{display:'flex',alignItems:'center',gap:12,padding:'8px 0',borderBottom:'1px solid rgba(0,0,0,0.05)'}}>
      <span style={{fontSize:15,fontWeight:600,flex:1}}>{l}</span>
      <button onClick={onMinus} aria-label={`${l}を1つ減らす`} style={{width:52,height:52,borderRadius:14,border:'1px solid rgba(0,0,0,0.1)',background:'#f5f4f0',fontSize:26,cursor:'pointer',touchAction:'manipulation'}}>−</button>
      <span style={{fontSize:26,fontWeight:800,color:val>0?'#f97316':'#ccc',minWidth:40,textAlign:'center'}}>{val}</span>
      <button onClick={onPlus} aria-label={`${l}を1つ増やす`} style={{width:52,height:52,borderRadius:14,border:'1px solid rgba(0,0,0,0.1)',background:'#f5f4f0',fontSize:26,cursor:'pointer',touchAction:'manipulation'}}>+</button>
      <span style={{fontSize:13,color:'#888',width:18}}>{u}</span>
    </div>
  )

  if (screen === 'loading') return (
    <div style={{display:'flex',alignItems:'center',justifyContent:'center',minHeight:'100vh',background:'#f5f4f0',color:'#888',fontSize:13}}>読み込み中...</div>
  )

  if (screen === 'verify') return (
    <div style={{display:'flex',alignItems:'center',justifyContent:'center',minHeight:'100vh',background:'#f5f4f0',padding:24}}>
      <div style={{background:'#fff',borderRadius:18,border:'1px solid rgba(0,0,0,0.08)',padding:'32px 28px',width:'100%',maxWidth:380,textAlign:'center'}}>
        <div style={{fontSize:40,marginBottom:12}}>📩</div>
        <div style={{fontSize:20,fontWeight:800,color:'#f97316',marginBottom:12}}>確認メールを送信しました</div>
        <div style={{fontSize:13,color:'#888',marginBottom:24,lineHeight:1.8}}>{regEmail} に届いたメールのリンクを開いてから、<br/>ログインしてください。ログインすると店舗コードが発行されます。</div>
        <button onClick={()=>{setLoginEmail(regEmail);setScreen('login')}} style={{width:'100%',padding:13,background:'#f97316',color:'#fff',border:'none',borderRadius:10,fontSize:15,fontWeight:700,cursor:'pointer'}}>ログイン画面へ</button>
      </div>
    </div>
  )

  if (screen === 'login') return (
    <div style={{display:'flex',alignItems:'center',justifyContent:'center',minHeight:'100vh',background:'#f5f4f0',padding:24}}>
      <div style={{background:'#fff',borderRadius:18,border:'1px solid rgba(0,0,0,0.08)',padding:'32px 28px',width:'100%',maxWidth:380}}>
        <div style={{fontSize:22,fontWeight:800,color:'#f97316',textAlign:'center',marginBottom:6}}>AkiBoard</div>
        <div style={{fontSize:13,color:'#888',textAlign:'center',marginBottom:28}}>店舗管理画面</div>
        <label style={{fontSize:12,color:'#888',display:'block',marginBottom:6}}>メールアドレス</label>
        <input type="email" autoComplete="email" value={loginEmail} onChange={e=>setLoginEmail(e.target.value)} placeholder="store@example.com"
          style={{width:'100%',padding:'11px 14px',border:'1px solid rgba(0,0,0,0.08)',borderRadius:10,fontSize:14,marginBottom:14,boxSizing:'border-box'}}/>
        <label style={{fontSize:12,color:'#888',display:'block',marginBottom:6}}>パスワード</label>
        <input type="password" autoComplete="current-password" value={loginPass} onChange={e=>setLoginPass(e.target.value)} placeholder="パスワードを入力"
          onKeyDown={e=>e.key==='Enter'&&doLogin()}
          style={{width:'100%',padding:'11px 14px',border:'1px solid rgba(0,0,0,0.08)',borderRadius:10,fontSize:14,marginBottom:14,boxSizing:'border-box'}}/>
        <button onClick={doLogin} disabled={busy} style={{width:'100%',padding:13,background:busy?'#ccc':'#f97316',color:'#fff',border:'none',borderRadius:10,fontSize:15,fontWeight:700,cursor:busy?'not-allowed':'pointer'}}>{busy ? 'ログイン中...' : 'ログイン'}</button>
        <div style={{fontSize:11,color:'#888',textAlign:'center',marginTop:10,lineHeight:1.7}}>以前「店舗コード＋パスワード」で登録した店舗は、<br/>同じメールアドレスで新規登録すると引き継がれます。</div>
        {loginErr && <div style={{color:'#ef4444',fontSize:12,textAlign:'center',marginTop:10}}>{loginErr}</div>}
        <div style={{textAlign:'center',marginTop:20,paddingTop:20,borderTop:'1px solid rgba(0,0,0,0.08)'}}>
          <div style={{fontSize:12,color:'#888',marginBottom:12}}>初めてご利用の方はこちら</div>
          <button onClick={()=>setScreen('register')} style={{width:'100%',padding:13,background:'#f5f4f0',color:'#1a1a1a',border:'1px solid rgba(0,0,0,0.08)',borderRadius:10,fontSize:14,cursor:'pointer'}}>新規登録する</button>
        </div>
      </div>
    </div>
  )

  if (screen === 'register') return (
    <div style={{display:'flex',alignItems:'center',justifyContent:'center',minHeight:'100vh',background:'#f5f4f0',padding:24}}>
      <div style={{background:'#fff',borderRadius:18,border:'1px solid rgba(0,0,0,0.08)',padding:'32px 28px',width:'100%',maxWidth:380}}>
        <datalist id="area-list">{AREA_SUGGESTIONS.map(a=><option key={a} value={a}/>)}</datalist>
        <div style={{fontSize:22,fontWeight:800,color:'#f97316',textAlign:'center',marginBottom:20}}>新規登録</div>
        {([['店舗名','text',regName,setRegName,'例：居酒屋 むらさき'],['エリア','text',regArea,setRegArea,'例：梅田'],['メールアドレス','email',regEmail,setRegEmail,'store@example.com'],['パスワード（8文字以上）','password',regPass,setRegPass,''],['パスワード（確認）','password',regPass2,setRegPass2,'']] as [string,string,string,any,string][]).map(([label,type,val,setter,ph]) => (
          <div key={label}>
            <label style={{fontSize:12,color:'#888',display:'block',marginBottom:6}}>{label}</label>
            <input type={type} value={val} onChange={e=>setter(e.target.value)} placeholder={ph} list={label==='エリア'?'area-list':undefined}
              style={{width:'100%',padding:'11px 14px',border:'1px solid rgba(0,0,0,0.08)',borderRadius:10,fontSize:14,marginBottom:14,boxSizing:'border-box'}}/>
          </div>
        ))}
        <div style={{marginBottom:16}}>
          <label style={{fontSize:12,color:'#888',display:'block',marginBottom:6}}>お店の席（だいたいで大丈夫です）</label>
          <SeatEditor value={signupLayout} onChange={setSignupLayout}/>
        </div>
        <button onClick={doRegister} disabled={busy} style={{width:'100%',padding:13,background:busy?'#ccc':'#f97316',color:'#fff',border:'none',borderRadius:10,fontSize:15,fontWeight:700,cursor:busy?'not-allowed':'pointer'}}>{busy ? '登録中...' : '登録して店舗コードを取得する'}</button>
        <div style={{fontSize:11,color:'#888',textAlign:'center',marginTop:10,lineHeight:1.8}}>
          登録から3ヶ月間は無料です。続けて使う場合は月1,980円（税抜）。<br/>
          登録すると<a href="https://www.officialaxia.com/akiboard/terms/" target="_blank" rel="noopener" style={{color:'#f97316'}}>掲載店利用規約</a>と<a href="https://www.officialaxia.com/privacy/" target="_blank" rel="noopener" style={{color:'#f97316'}}>プライバシーポリシー</a>に同意したことになります。
        </div>
        {regErr && <div style={{color:'#ef4444',fontSize:12,textAlign:'center',marginTop:10}}>{regErr}</div>}
        <div style={{textAlign:'center',marginTop:16}}>
          <button onClick={()=>setScreen('login')} style={{background:'none',border:'none',color:'#888',fontSize:13,cursor:'pointer'}}>← ログインに戻る</button>
        </div>
      </div>
    </div>
  )

  if (screen === 'complete') return (
    <div style={{display:'flex',alignItems:'center',justifyContent:'center',minHeight:'100vh',background:'#f5f4f0',padding:24}}>
      <div style={{background:'#fff',borderRadius:18,border:'1px solid rgba(0,0,0,0.08)',padding:'32px 28px',width:'100%',maxWidth:380,textAlign:'center'}}>
        <div style={{fontSize:40,marginBottom:12}}>🎉</div>
        <div style={{fontSize:22,fontWeight:800,color:'#f97316',marginBottom:8}}>登録完了！</div>
        <div style={{fontSize:13,color:'#888',marginBottom:24}}>あなたの店舗コードをメモしてください</div>
        <div style={{background:'#fff7ed',border:'2px solid #f97316',borderRadius:10,padding:20,marginBottom:20}}>
          <div style={{fontSize:12,color:'#f97316',marginBottom:6}}>店舗コード</div>
          <div style={{fontSize:28,fontWeight:800,color:'#f97316',letterSpacing:'0.1em'}}>{issuedCode}</div>
        </div>
        <div style={{fontSize:12,color:'#888',marginBottom:24,lineHeight:1.8}}>次回からはメールアドレスとパスワードでログインできます。<br/>店舗コードはお問い合わせ時にお使いください。</div>
        <button onClick={()=>setScreen('app')} style={{width:'100%',padding:14,background:'#f97316',color:'#fff',border:'none',borderRadius:10,fontSize:15,fontWeight:700,cursor:'pointer'}}>管理画面に進む →</button>
      </div>
    </div>
  )

  return (
    <div style={{fontFamily:'sans-serif',background:'#f5f4f0',minHeight:'100vh'}}>
      <datalist id="area-list">{AREA_SUGGESTIONS.map(a=><option key={a} value={a}/>)}</datalist>
      <header style={{background:'#fff',borderBottom:'1px solid rgba(0,0,0,0.08)',padding:'0 20px',position:'sticky',top:0,zIndex:100}}>
        <div style={{maxWidth:540,margin:'0 auto',display:'flex',alignItems:'center',justifyContent:'space-between',height:56}}>
          <div>
            <span style={{fontSize:18,fontWeight:800,color:'#f97316'}}>AkiBoard</span>
            <span style={{fontSize:11,color:'#888',marginLeft:6}}>店舗管理</span>
          </div>
          <div style={{display:'flex',gap:8,alignItems:'center'}}>
            <a href="/" style={{fontSize:12,color:'#f97316',border:'1px solid #f97316',padding:'5px 12px',borderRadius:20,textDecoration:'none'}}>お客さん画面 →</a>
            <button onClick={doLogout} style={{fontSize:12,color:'#888',background:'none',border:'none',cursor:'pointer'}}>ログアウト</button>
          </div>
        </div>
      </header>

      <div style={{maxWidth:540,margin:'0 auto',borderBottom:'1px solid rgba(0,0,0,0.08)',background:'#fff',display:'flex',padding:'0 20px'}}>
        {(['publish','register'] as const).map(t => (
          <button key={t} onClick={()=>setTab(t)}
            style={{padding:'13px 20px',fontSize:13,fontWeight:500,color:tab===t?'#f97316':'#888',border:'none',background:'none',cursor:'pointer',borderBottom:tab===t?'2px solid #f97316':'2px solid transparent',marginBottom:-1}}>
            {t === 'publish' ? '空きを出す' : 'お店の情報'}
          </button>
        ))}
      </div>

      <div style={{maxWidth:540,margin:'0 auto',padding:20}}>
        {tab === 'publish' && (
          <>
            {billing && (
              blocked ? (
                <div style={{background:'#fff',border:'2px solid #f97316',borderRadius:18,padding:20,marginBottom:14,textAlign:'center'}}>
                  <div style={{fontSize:16,fontWeight:800,marginBottom:6}}>無料期間が終わりました</div>
                  <div style={{fontSize:13,color:'#666',lineHeight:1.8,marginBottom:14}}>続けて空きを出すには、カードの登録をお願いします。<br/>掲載料は月1,980円（税抜）です。いつでも解約できます。</div>
                  <button onClick={()=>openBilling('checkout')} disabled={billingBusy} style={{width:'100%',padding:16,background:'#f97316',color:'#fff',border:'none',borderRadius:14,fontSize:16,fontWeight:800,cursor:'pointer'}}>{billingBusy ? '開いています...' : 'カードを登録する'}</button>
                </div>
              ) : subscribed ? (
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,fontSize:12,color:cancelAt?'#555':'#15803d',background:cancelAt?'#f5f4f0':'#f0fdf4',border:`1px solid ${cancelAt?'rgba(0,0,0,0.08)':'#bbf7d0'}`,borderRadius:12,padding:'8px 12px',marginBottom:14}}>
                  <span>{billing.subscription_status === 'past_due' ? 'お支払いが確認できていません。カードを確認してください' : cancelAt ? `解約済み（${cancelLabel}まで使えます。それ以降の請求はありません）` : (trialDaysLeft > 0 ? `カード登録済み（${endLabel}までは無料）` : 'カード登録済み')}</span>
                  <button onClick={()=>openBilling('portal')} disabled={billingBusy} style={{flex:'none',background:'none',border:'none',color:cancelAt?'#555':'#15803d',textDecoration:'underline',fontSize:12,cursor:'pointer'}}>{cancelAt ? '解約を取り消す' : 'お支払いの管理'}</button>
                </div>
              ) : (
                <div style={{background:trialDaysLeft<=7?'#fff7ed':'#fff',border:`1px solid ${trialDaysLeft<=7?'#fdba74':'rgba(0,0,0,0.08)'}`,borderRadius:14,padding:'12px 14px',marginBottom:14,display:'flex',alignItems:'center',gap:12}}>
                  <div style={{flex:1,fontSize:12,color:'#555',lineHeight:1.7}}>
                    <b style={{color:'#333',fontSize:13}}>無料期間 あと{trialDaysLeft}日（{endLabel}まで）</b><br/>
                    続けて使うには、それまでにカードを登録してください。登録しても{endLabel}までは無料です。
                  </div>
                  <button onClick={()=>openBilling('checkout')} disabled={billingBusy} style={{flex:'none',padding:'10px 12px',background:trialDaysLeft<=7?'#f97316':'#1a1a1a',color:'#fff',border:'none',borderRadius:10,fontSize:12,fontWeight:700,cursor:'pointer'}}>{billingBusy ? '開いています...' : 'カードを登録'}</button>
                </div>
              )
            )}
            {billingMsg && <div style={{fontSize:12,color:'#555',background:'#f5f4f0',borderRadius:10,padding:'8px 12px',marginBottom:14,textAlign:'center'}}>{billingMsg}</div>}

            {stats && (
              <div style={{background:'#fff',borderRadius:14,border:'1px solid rgba(0,0,0,0.08)',padding:'12px 14px',marginBottom:14}}>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',marginBottom:8}}>
                  <span style={{fontSize:13,fontWeight:700,color:'#333'}}>お客さんの反響</span>
                  <span style={{fontSize:11,color:'#999'}}>直近7日：表示 {stats.weekView}回・経路 {stats.weekRoute}回・お店のページ {stats.weekPage ?? 0}回</span>
                </div>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}}>
                  <div style={{background:'#fff7ed',borderRadius:10,padding:'10px 12px'}}>
                    <div style={{fontSize:11,color:'#9a3412'}}>今日、お客さんの画面に出た回数</div>
                    <div style={{fontSize:24,fontWeight:800,color:'#f97316'}}>{stats.todayView}<span style={{fontSize:12,fontWeight:600,marginLeft:2}}>回</span></div>
                  </div>
                  <div style={{background:'#f0fdf4',borderRadius:10,padding:'10px 12px'}}>
                    <div style={{fontSize:11,color:'#15803d'}}>今日、経路を開いた人</div>
                    <div style={{fontSize:24,fontWeight:800,color:'#16a34a'}}>{stats.todayRoute}<span style={{fontSize:12,fontWeight:600,marginLeft:2}}>人</span></div>
                  </div>
                </div>
              </div>
            )}

            {session && <ShareCard code={session.code} name={session.name}/>}

            {showHomeTip && (
              <div style={{background:'#fff7ed',border:'1px solid #fed7aa',borderRadius:14,padding:'12px 14px',marginBottom:14,fontSize:12,color:'#9a3412',lineHeight:1.7,position:'relative'}}>
                <b>ホーム画面に追加しておくと、次からすぐ開けます。</b><br/>
                iPhone：下の共有ボタン →「ホーム画面に追加」　Android：右上の︙ →「ホーム画面に追加」
                <button onClick={()=>{setShowHomeTip(false);try{localStorage.setItem('akiboard_home_tip','1')}catch{}}} aria-label="閉じる" style={{position:'absolute',top:6,right:8,background:'none',border:'none',fontSize:16,color:'#9a3412',cursor:'pointer'}}>×</button>
              </div>
            )}

            {session && !hasLayout(session.layout) && (
              <div style={{background:'#fff7ed',borderRadius:14,border:'1.5px solid #fdba74',padding:'14px',marginBottom:14}}>
                <div style={{fontSize:13,color:'#333',fontWeight:700,marginBottom:4}}>お店の席を入れてください</div>
                <div style={{fontSize:12,color:'#666',lineHeight:1.7,marginBottom:10}}>2名席が何卓、カウンターが何席、のように入れてください。だいたいで大丈夫です。空きを出すときは、ここで入れた種類だけが出ます。</div>
                <SeatEditor value={layoutDraft} onChange={setLayoutDraft}/>
                <button onClick={saveSeats} style={{width:'100%',marginTop:10,padding:12,background:'#f97316',color:'#fff',border:'none',borderRadius:10,fontSize:14,fontWeight:700,cursor:'pointer'}}>保存</button>
                {seatsMsg && <div style={{fontSize:12,color:'#ef4444',marginTop:8}}>{seatsMsg}</div>}
              </div>
            )}
            {!session?.address && !session?.mapUrl && (
              <div style={{background:'#fff7ed',borderRadius:14,border:'1.5px solid #fdba74',padding:'12px 14px',marginBottom:14,display:'flex',alignItems:'center',gap:12}}>
                <div style={{flex:1,fontSize:12,color:'#666',lineHeight:1.7}}><b style={{color:'#333'}}>お店の住所がまだありません</b><br/>住所がないと、お客さんの画面に「経路を見る」が出ません。</div>
                <button onClick={()=>setTab('register')} style={{flex:'none',padding:'10px 14px',background:'#f97316',color:'#fff',border:'none',borderRadius:10,fontSize:13,fontWeight:700,cursor:'pointer'}}>住所を入れる</button>
              </div>
            )}
            {!photoUrl && (
              <div style={{background:'#fff',borderRadius:14,border:'1px solid rgba(0,0,0,0.08)',padding:'12px 14px',marginBottom:14,display:'flex',alignItems:'center',gap:12}}>
                <div style={{flex:1,fontSize:12,color:'#666',lineHeight:1.7}}><b style={{color:'#333'}}>お店の写真がまだありません</b><br/>写真があると、お客さんの画面で目に留まりやすくなります。</div>
                <input type="file" accept="image/*" onChange={handlePhotoUpload} style={{display:'none'}} id="photo-input-quick"/>
                <label htmlFor="photo-input-quick" style={{flex:'none',padding:'10px 14px',background:'#f97316',color:'#fff',borderRadius:10,fontSize:13,fontWeight:700,cursor:'pointer'}}>{photoBusy ? '送信中...' : '写真を選ぶ'}</label>
              </div>
            )}
            {photoMsg && !photoUrl && <div style={{fontSize:12,color:'#ef4444',textAlign:'center',marginBottom:10}}>{photoMsg}</div>}

            {liveStatus && liveStatus.status === 'full' ? (
              <div style={{background:'#fff',borderRadius:18,border:'1px solid rgba(0,0,0,0.08)',overflow:'hidden',marginBottom:16}}>
                <div style={{background:'#f5f4f0',padding:'12px 18px',display:'flex',alignItems:'center',justifyContent:'space-between'}}>
                  <div style={{display:'flex',alignItems:'center',gap:8,fontSize:15,fontWeight:700,color:'#555'}}>
                    <div style={{width:9,height:9,borderRadius:'50%',background:'#999'}}/>「ただいま満席」と表示中
                  </div>
                  <span style={{fontSize:12,fontWeight:600,color:'#666',background:'#ebe9e3',padding:'4px 10px',borderRadius:20}}>あと{timerMin}分</span>
                </div>
                <div style={{padding:'14px 18px 18px'}}>
                  <div style={{fontSize:13,color:'#666',lineHeight:1.8,marginBottom:12}}>お客さんの画面では、いちばん下に「ただいま満席」と出ています。席が空いたら下のボタンを押してください。</div>
                  <button onClick={reopenFromFull} style={{width:'100%',padding:17,background:'#f97316',color:'#fff',border:'none',borderRadius:14,fontSize:16,fontWeight:800,cursor:'pointer'}}>
                    {anyVac(toVac(liveStatus.tables)) ? '席が空いた・空きありに戻す' : '席が空いた・席の数を入れる'}
                  </button>
                  <button onClick={extendTimer} style={{width:'100%',marginTop:8,padding:12,background:'none',border:'1px solid rgba(0,0,0,0.1)',borderRadius:12,fontSize:14,color:'#666',cursor:'pointer'}}>まだ満席（1時間延長）</button>
                  <button onClick={closeLive} style={{width:'100%',marginTop:8,padding:12,background:'none',border:'none',fontSize:13,color:'#999',textDecoration:'underline',cursor:'pointer'}}>表示をやめる</button>
                </div>
              </div>
            ) : liveStatus ? (
              <div style={{background:'#fff',borderRadius:18,border:'1px solid rgba(0,0,0,0.08)',overflow:'hidden',marginBottom:16}}>
                <div style={{background:'#f0fdf4',padding:'12px 18px',display:'flex',alignItems:'center',justifyContent:'space-between'}}>
                  <div style={{display:'flex',alignItems:'center',gap:8,fontSize:15,fontWeight:700,color:'#15803d'}}>
                    <div style={{width:9,height:9,borderRadius:'50%',background:'#22c55e'}}/>公開中
                    <span style={{fontSize:13,fontWeight:600,color:'#16a34a'}}>{STATUS_TEXT[liveStatus.status] || ''}</span>
                  </div>
                  <span style={{fontSize:12,fontWeight:600,color:timerMin<=15?'#dc2626':'#16a34a',background:timerMin<=15?'#fef2f2':'#dcfce7',padding:'4px 10px',borderRadius:20}}>あと{timerMin}分</span>
                </div>
                <div style={{padding:'14px 18px 18px'}}>
                  {(liveStatus.full_reports ?? 0) > 0 && (
                    <div style={{background:'#fef2f2',border:'1px solid #fecaca',borderRadius:10,padding:'10px 12px',fontSize:13,color:'#b91c1c',lineHeight:1.7,marginBottom:12}}>
                      お客さんから「行ったら満席だった」という報告が{liveStatus.full_reports}件ありました。埋まっていたら席を−で減らすか「公開をやめる」を、まだ空いていれば「まだ空いてます」を押してください。2件になると自動で非表示になります。
                    </div>
                  )}
                  <div style={{fontSize:12,color:'#888',marginBottom:4}}>残りの空き　席が埋まったら − を押してください（0になると自動で公開をやめます）</div>
                  {visibleRows.map(([k,l,u]) => counter(k, l, u, toVac(liveStatus.tables)[k] || 0, () => adjustLive(k,-1), () => adjustLive(k,1)))}
                  <button onClick={extendTimer} style={{width:'100%',marginTop:14,padding:15,background:'#f0fdf4',color:'#16a34a',border:'1.5px solid #86efac',borderRadius:12,fontSize:15,fontWeight:700,cursor:'pointer'}}>まだ空いてます（1時間延長）</button>
                  <button onClick={setFull} style={{width:'100%',marginTop:8,padding:14,background:'#fff',border:'1.5px solid #d4d4d4',borderRadius:12,fontSize:15,fontWeight:700,color:'#444',cursor:'pointer'}}>ただいま満席にする</button>
                  <button onClick={closeLive} style={{width:'100%',marginTop:8,padding:12,background:'none',border:'1px solid rgba(0,0,0,0.1)',borderRadius:12,fontSize:14,color:'#666',cursor:'pointer'}}>今日はもう出さない・公開をやめる</button>
                </div>
              </div>
            ) : (
              <>
                {lastValues && (
                  <div style={{background:'#fff',borderRadius:18,border:'1.5px solid #fdba74',padding:18,marginBottom:14}}>
                    <div style={{fontSize:12,color:'#888',marginBottom:6}}>前回と同じ内容</div>
                    <div style={{fontSize:15,fontWeight:700,marginBottom:2}}>{vacSummary(lastValues.tables, seatItems())}</div>
                    <div style={{fontSize:13,color:'#666',marginBottom:14}}>{timeLabel(lastValues.fromTime)}〜{timeLabel(lastValues.toTime)} 受付{lastValues.memo ? `／${lastValues.memo}` : ''}</div>
                    <button onClick={()=>publish(lastValues)} disabled={publishing || blocked} style={{width:'100%',padding:18,background:(publishing||blocked)?'#ccc':'#f97316',color:'#fff',border:'none',borderRadius:16,fontSize:17,fontWeight:800,cursor:publishing?'not-allowed':'pointer'}}>{publishing ? '公開中...' : '前回と同じで公開する'}</button>
                  </div>
                )}
                <div style={{background:'#fff',borderRadius:18,border:'1px solid rgba(0,0,0,0.08)',padding:18,marginBottom:14}}>
                  <div style={{fontSize:13,fontWeight:700,color:'#555',marginBottom:6}}>{lastValues ? '内容を変えて出す' : '今の空きを出す'}</div>
                  {visibleRows.map(([k,l,u]) => counter(k, l, u, tables[k] || 0, () => changeTable(k,-1), () => changeTable(k,1)))}
                  <details style={{marginTop:12}}>
                    <summary style={{fontSize:13,color:'#666',cursor:'pointer',padding:'6px 0'}}>受付時間・メモ（{timeLabel(fromTime)}〜{timeLabel(toTime)}{memo ? '・メモあり' : ''}）</summary>
                    <div style={{display:'flex',gap:8,alignItems:'center',margin:'10px 0 12px'}}>
                      <select value={fromTime} onChange={e=>setFromTime(e.target.value)} style={{flex:1,padding:'12px 13px',border:'1px solid rgba(0,0,0,0.1)',borderRadius:10,fontSize:15}}>
                        {FROM_TIMES.map(t=><option key={t} value={t}>{timeLabel(t)}</option>)}
                      </select>
                      <span style={{color:'#888'}}>〜</span>
                      <select value={toTime} onChange={e=>setToTime(e.target.value)} style={{flex:1,padding:'12px 13px',border:'1px solid rgba(0,0,0,0.1)',borderRadius:10,fontSize:15}}>
                        {TO_TIMES.map(t=><option key={t} value={t}>{timeLabel(t)}</option>)}
                      </select>
                    </div>
                    <textarea value={memo} onChange={e=>setMemo(e.target.value)} placeholder="ひとことメモ（例：個室あり・飲み放題プランあり）"
                      style={{width:'100%',padding:'10px 13px',border:'1px solid rgba(0,0,0,0.1)',borderRadius:10,fontSize:15,minHeight:64,resize:'vertical',boxSizing:'border-box'}}/>
                  </details>
                  <button onClick={()=>publish()} disabled={publishing || blocked} style={{width:'100%',marginTop:14,padding:17,background:(publishing||blocked)?'#ccc':(lastValues?'#1a1a1a':'#f97316'),color:'#fff',border:'none',borderRadius:16,fontSize:16,fontWeight:700,cursor:publishing?'not-allowed':'pointer'}}>{publishing ? '公開中...' : 'この内容で公開する'}</button>
                  <button onClick={publishFull} disabled={publishing || blocked} style={{width:'100%',marginTop:8,padding:12,background:'none',border:'1px solid rgba(0,0,0,0.12)',borderRadius:14,fontSize:14,color:'#555',cursor:'pointer'}}>空きはないけど「ただいま満席」と出す</button>
                  <div style={{fontSize:11,color:'#888',textAlign:'center',marginTop:8}}>公開から1時間たつと自動で非公開になります。まだ空いていれば延長できます。</div>
                  {publishErr && <div style={{color:'#ef4444',fontSize:12,textAlign:'center',marginTop:8}}>{publishErr}</div>}
                </div>
              </>
            )}

            {undoRow && (
              <div role="status" style={{position:'fixed',left:16,right:16,bottom:'calc(16px + env(safe-area-inset-bottom))',maxWidth:508,margin:'0 auto',background:'#1a1a1a',color:'#fff',borderRadius:14,padding:'12px 16px',display:'flex',alignItems:'center',justifyContent:'space-between',fontSize:14,zIndex:200}}>
                公開をやめました
                <button onClick={undoClose} style={{background:'none',border:'none',color:'#fdba74',fontWeight:700,fontSize:14,cursor:'pointer'}}>元に戻す</button>
              </div>
            )}
          </>
        )}

        {tab === 'register' && (
          <div>
            <div style={{background:'#fff',borderRadius:18,border:'1px solid rgba(0,0,0,0.08)',padding:20,marginBottom:14}}>
              <div style={{fontSize:11,fontWeight:500,color:'#888',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:14}}>基本情報</div>
              {([['店舗名',regStoreName,setRegStoreName,'例：居酒屋 むらさき'],['エリア',regStoreArea,setRegStoreArea,'例：梅田'],['最寄り駅・徒歩分数',regAccess,setRegAccess,'例：梅田駅 徒歩2分']] as [string,string,any,string][]).map(([label,val,setter,ph]) => (
                <div key={label} style={{marginBottom:14}}>
                  <label style={{fontSize:12,color:'#888',display:'block',marginBottom:6}}>{label}</label>
                  <input value={val} onChange={e=>setter(e.target.value)} placeholder={ph} list={label==='エリア'?'area-list':undefined}
                    style={{width:'100%',padding:'10px 13px',border:'1px solid rgba(0,0,0,0.08)',borderRadius:10,fontSize:14,boxSizing:'border-box'}}/>
                </div>
              ))}
              <div style={{marginBottom:14}}>
                <label style={{fontSize:12,color:'#888',display:'block',marginBottom:6}}>ジャンル</label>
                <select value={regGenre} onChange={e=>setRegGenre(e.target.value)} style={{width:'100%',padding:'10px 13px',border:'1px solid rgba(0,0,0,0.08)',borderRadius:10,fontSize:14,background:'#fff'}}>
                  {GENRES.map(([v,l])=><option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div style={{marginBottom:14}}>
                <label style={{fontSize:12,color:'#888',display:'block',marginBottom:6}}>お店の席（だいたいで大丈夫です）</label>
                <SeatEditor value={regLayout} onChange={setRegLayout}/>
                <div style={{fontSize:11,color:'#888',marginTop:4,lineHeight:1.6}}>必須。空きを出す画面には、ここで入れた種類だけが出ます。「余裕あり／空きあり／残りわずか」もお店の大きさに合わせて決めます。</div>
              </div>
              <div style={{marginBottom:0}}>
                <label style={{fontSize:12,color:'#888',display:'block',marginBottom:6}}>住所</label>
                <input value={regAddress} onChange={e=>setRegAddress(e.target.value)} placeholder="例：大阪府大阪市北区梅田1-1-1"
                  style={{width:'100%',padding:'10px 13px',border:'1px solid rgba(0,0,0,0.08)',borderRadius:10,fontSize:14,boxSizing:'border-box'}}/>
                <div style={{fontSize:11,color:'#888',marginTop:4,lineHeight:1.6}}>必須。お客さんの画面の「経路を見る」（Googleマップ）と、近い順の並べ替えに使います。</div>
                {(regAddress || regMapUrl) && (
                  <a href={routeUrl({ name: regStoreName, address: regAddress, mapUrl: regMapUrl })} target="_blank" rel="noreferrer"
                    style={{display:'inline-block',marginTop:8,fontSize:12,color:'#f97316',fontWeight:700}}>Googleマップで場所を確かめる</a>
                )}
                <details style={{marginTop:12}}>
                  <summary style={{fontSize:12,color:'#888',cursor:'pointer'}}>場所がずれるときは、GoogleマップのURLを入れる</summary>
                  <div style={{fontSize:11,color:'#888',lineHeight:1.7,margin:'8px 0'}}>Googleマップでお店を開き、「共有」→「リンクをコピー」で出てくるURLを貼ってください。入れると、こちらが優先されます。</div>
                  <input value={regMapUrl} onChange={e=>setRegMapUrl(e.target.value)} placeholder="https://maps.app.goo.gl/xxxx"
                    style={{width:'100%',padding:'10px 13px',border:'1px solid rgba(0,0,0,0.08)',borderRadius:10,fontSize:14,boxSizing:'border-box'}}/>
                </details>
              </div>
            </div>

            <div style={{background:'#fff',borderRadius:18,border:'1px solid rgba(0,0,0,0.08)',padding:20,marginBottom:14}}>
              <div style={{fontSize:13,fontWeight:700,color:'#555',marginBottom:4}}>お店の写真</div>
              <div style={{fontSize:12,color:'#888',marginBottom:12}}>お客さんの画面で、お店の名前の上に大きく出ます。外観や料理、店内の写真がおすすめです。</div>
              <input type="file" accept="image/*" onChange={handlePhotoUpload} style={{display:'none'}} id="photo-input"/>
              {photoUrl && (
                <div style={{marginBottom:10}}>
                  <img src={photoUrl} style={{width:'100%',height:180,borderRadius:12,objectFit:'cover',display:'block'}} alt="登録しているお店の写真"/>
                </div>
              )}
              <label htmlFor="photo-input" style={{display:'block',width:'100%',padding:14,background:'#f5f4f0',border:'1.5px dashed rgba(0,0,0,0.15)',borderRadius:12,textAlign:'center',fontSize:14,color:'#555',cursor:'pointer',boxSizing:'border-box'}}>
                {photoBusy ? '写真を送っています...' : photoUrl ? '写真を変える' : '＋ 写真を選ぶ'}
              </label>
              {photoMsg && <div style={{fontSize:12,color:photoMsg.includes('できません')||photoMsg.includes('ませんでした')?'#ef4444':'#15803d',marginTop:8,textAlign:'center'}}>{photoMsg}</div>}
            </div>

            <button onClick={saveStoreInfo} disabled={geocoding} style={{width:'100%',padding:14,background:geocoding?'#ccc':'#1a1a1a',color:'#fff',border:'none',borderRadius:18,fontSize:15,fontWeight:700,cursor:geocoding?'not-allowed':'pointer'}}>
              {geocoding ? 'GPS座標を取得中...' : 'この内容で保存する'}
            </button>
            {infoErr && <div style={{color:'#ef4444',fontSize:12,textAlign:'center',marginTop:12}}>{infoErr}</div>}
            {saveNotice && <div style={{background:'#f0fdf4',border:'1px solid #bbf7d0',borderRadius:10,padding:'12px 16px',fontSize:13,color:'#15803d',textAlign:'center',marginTop:12}}>✓ 保存しました</div>}
          </div>
        )}
      </div>
    </div>
  )
}
