'use client'

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import st from './admin.module.css'

const PRICE = 1980 // 月額（税抜）
const GENRE_ICONS: Record<string, string> = { izakaya: '🍺', bar: '🥂', restaurant: '🍽', ramen: '🍜', cafe: '☕', other: '🍴' }
const GENRE_NAMES: Record<string, string> = { izakaya: '居酒屋', bar: 'バー', other: 'その他', restaurant: 'その他', ramen: 'その他', cafe: 'その他' }
const STATUS_TEXT: Record<string, string> = { open: '◎ 余裕あり', some: '○ 空きあり', few: '△ 残りわずか', full: 'ただいま満席' }
const LEGACY: Record<string, [string, string, number]> = { t2: ['2名席', '卓', 2], t4: ['4名席', '卓', 4], t6: ['6名以上', '卓', 6], tc: ['カウンター', '席', 1] }
const DAY = 86400000

type Tone = 'ok' | 'warn' | 'bad' | 'brand' | 'mute'
const TONE: Record<Tone, string> = { ok: st.tOk, warn: st.tWarn, bad: st.tBad, brand: st.tBrand, mute: st.tMute }
const BAR: Record<Tone, string> = { ok: '#16a34a', warn: '#f59e0b', bad: '#dc2626', brand: '#f97316', mute: '#cbbfb2' }

// ---- 表示用の小さな関数 ------------------------------------------------------
function md(d: string | Date) {
  const x = new Date(d)
  return `${x.getMonth() + 1}/${x.getDate()}`
}
function ago(d?: string | null) {
  if (!d) return 'まだなし'
  const days = Math.floor((Date.now() - new Date(d).getTime()) / DAY)
  if (days <= 0) return '今日'
  if (days === 1) return '昨日'
  if (days < 30) return `${days}日前`
  return md(d)
}
function seatLabel(s: any) {
  const size = Number(s.size) || 1
  if (s.kind === 'counter') return size > 1 ? `カウンター${size}名` : 'カウンター'
  if (s.kind === 'zashiki') return `座敷${size}名`
  if (s.kind === 'koshitsu') return `個室${size}名`
  return `${size}名席`
}
function seatUnit(s: any) {
  if (s.kind === 'counter') return (Number(s.size) || 1) > 1 ? '組' : '席'
  return s.kind === 'koshitsu' ? '部屋' : '卓'
}
// お店に登録されている席（新しい形の配列／以前の形）
function layoutRows(layout: any): { label: string; unit: string; count: number; seats: number }[] {
  if (Array.isArray(layout)) {
    return layout.filter((s: any) => Number(s.count) > 0)
      .map((s: any) => ({ label: seatLabel(s), unit: seatUnit(s), count: Number(s.count), seats: (Number(s.size) || 1) * Number(s.count) }))
  }
  if (layout && typeof layout === 'object') {
    return Object.entries(LEGACY).filter(([k]) => Number(layout[k]) > 0)
      .map(([k, [label, unit, size]]) => ({ label, unit, count: Number(layout[k]), seats: size * Number(layout[k]) }))
  }
  return []
}
// 公開中の空き
function vacText(tables: any) {
  if (Array.isArray(tables)) return tables.filter((t: any) => Number(t.n) > 0).map((t: any) => `${t.label}${t.n}${t.unit}`).join('・')
  if (tables && typeof tables === 'object') {
    return Object.entries(tables).filter(([, n]) => Number(n) > 0).map(([k, n]) => `${LEGACY[k]?.[0] || k}${n}${LEGACY[k]?.[1] || ''}`).join('・')
  }
  return ''
}
function minutesLeft(expiresAt: string) {
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 60000))
}

// 掲載料の状態
type Bill = { key: 'paid' | 'cancel' | 'trial' | 'expired' | 'pastdue' | 'none'; label: string; tone: Tone; days: number }
function billOf(b: any): Bill {
  if (!b) return { key: 'none', label: '—', tone: 'mute', days: 0 }
  const days = Math.ceil((new Date(b.trial_ends_at).getTime() - Date.now()) / DAY)
  const hasCard = ['active', 'trialing'].includes(b.subscription_status)
  if (b.subscription_status === 'past_due') return { key: 'pastdue', label: '支払いが止まっている', tone: 'bad', days }
  if (hasCard && b.cancel_at) return { key: 'cancel', label: `解約予定 ${md(b.cancel_at)}`, tone: 'mute', days }
  if (hasCard) return { key: 'paid', label: days > 0 ? `カード登録済み（${md(b.trial_ends_at)}から課金）` : '課金中', tone: 'ok', days }
  if (days > 0) return { key: 'trial', label: `無料 あと${days}日`, tone: days <= 14 ? 'warn' : 'brand', days }
  return { key: 'expired', label: '無料期間終了・未登録', tone: 'bad', days }
}

type Filter = 'all' | 'todo' | 'paid' | 'trial' | 'cancel' | 'expired'
type Sort = 'new' | 'trial' | 'views' | 'published'

export default function AdminPage() {
  const [authed, setAuthed] = useState(false)
  const [checking, setChecking] = useState(true)
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [passErr, setPassErr] = useState('')

  const [stores, setStores] = useState<any[]>([])
  const [billing, setBilling] = useState<Record<string, any>>({})
  const [recent, setRecent] = useState<any[]>([]) // 直近30日の公開
  const [events, setEvents] = useState<any[]>([]) // 直近30日の表示・経路
  const [loading, setLoading] = useState(true)
  const [loadedAt, setLoadedAt] = useState<Date | null>(null)

  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('new')
  const [search, setSearch] = useState('')
  const [openCode, setOpenCode] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<null | { title: string; body: string; ok: string; danger?: boolean; typeToConfirm?: string; run: () => Promise<void> }>(null)
  const [typed, setTyped] = useState('')
  const [toast, setToast] = useState('')
  const [mail, setMail] = useState<null | { code: string; name: string; to: string; subject: string; text: string; sending: boolean; err: string }>(null)
  const [mailed, setMailed] = useState<Record<string, string>>({})
  useEffect(() => {
    try { setMailed(JSON.parse(localStorage.getItem('akiboard_admin_mailed') || '{}')) } catch {}
  }, [])

  // 管理者かどうかは admins テーブル（RLSで本人の行だけ読める）で判定。
  // データの読み書き自体も RLS の is_admin() で守られている。
  async function checkAdmin(userId: string) {
    const { data } = await supabase.from('admins').select('user_id').eq('user_id', userId).maybeSingle()
    return !!data
  }

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      if (data.session && await checkAdmin(data.session.user.id)) {
        setAuthed(true)
        fetchAll()
      }
      setChecking(false)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!authed) return
    const channel = supabase
      .channel('admin-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_statuses' }, () => fetchRecent())
      .subscribe()
    const t = setInterval(() => fetchAll(true), 60000)
    return () => { supabase.removeChannel(channel); clearInterval(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 2600)
    return () => clearTimeout(t)
  }, [toast])

  async function fetchAll(quiet = false) {
    if (!quiet) setLoading(true)
    await Promise.all([fetchStores(), fetchRecent(), fetchEvents()])
    setLoading(false)
    setLoadedAt(new Date())
  }
  async function fetchStores() {
    const { data } = await supabase.from('stores').select('*').order('created_at', { ascending: false })
    if (data) setStores(data)
    const { data: b, error } = await supabase.from('store_billing').select('*')
    if (!error && b) setBilling(Object.fromEntries(b.map((r: any) => [r.store_code, r])))
  }
  async function fetchRecent() {
    const since = new Date(Date.now() - 30 * DAY).toISOString()
    const { data } = await supabase.from('live_statuses').select('*').gt('created_at', since).order('created_at', { ascending: false }).limit(3000)
    if (data) setRecent(data)
  }
  async function fetchEvents() {
    const since = new Date(Date.now() - 30 * DAY).toISOString()
    const { data, error } = await supabase.from('live_events').select('store_code, kind, created_at').gt('created_at', since).limit(20000)
    if (!error && data) setEvents(data)
  }

  // ---- 集計 ------------------------------------------------------------------
  const live = useMemo(() => recent.filter(r => r.status !== 'closed' && new Date(r.expires_at).getTime() > Date.now()), [recent])
  const liveByCode = useMemo(() => {
    const m: Record<string, any> = {}
    live.forEach(r => { if (!m[r.store_code]) m[r.store_code] = r })
    return m
  }, [live])

  const perStore = useMemo(() => {
    const m: Record<string, { lastPub: string | null; pubs30: number; views7: number; routes7: number; views30: number; routes30: number; history: any[] }> = {}
    const get = (c: string) => (m[c] ||= { lastPub: null, pubs30: 0, views7: 0, routes7: 0, views30: 0, routes30: 0, history: [] })
    recent.forEach(r => {
      const x = get(r.store_code)
      x.pubs30++
      if (!x.lastPub || r.created_at > x.lastPub) x.lastPub = r.created_at
      if (x.history.length < 6) x.history.push(r)
    })
    const week = Date.now() - 7 * DAY
    events.forEach(e => {
      const x = get(e.store_code)
      const inWeek = new Date(e.created_at).getTime() > week
      if (e.kind === 'view') { x.views30++; if (inWeek) x.views7++ }
      if (e.kind === 'route') { x.routes30++; if (inWeek) x.routes7++ }
    })
    return m
  }, [recent, events])

  const rows = useMemo(() => stores.map(s => {
    const bill = billOf(billing[s.code])
    const seats = layoutRows(s.layout)
    const ready = { photo: !!s.photo_url, place: !!(s.address || s.map_url), seats: seats.length > 0 }
    const stat = perStore[s.code] || { lastPub: null, pubs30: 0, views7: 0, routes7: 0, views30: 0, routes30: 0, history: [] }
    const ageDays = (Date.now() - new Date(s.created_at).getTime()) / DAY
    // やること：kind ごとに、押せる操作が決まる
    const todos: { text: string; tone: Tone; rank: number; kind: 'pay' | 'trial' | 'setup' | 'never' | 'full' }[] = []
    if (bill.key === 'pastdue') todos.push({ text: 'カードの支払いが止まっています', tone: 'bad', rank: 0, kind: 'pay' })
    if (bill.key === 'expired') todos.push({ text: '無料期間が終わり、空きを出せない状態です', tone: 'bad', rank: 1, kind: 'trial' })
    if (bill.key === 'trial' && bill.days <= 14) todos.push({ text: `無料期間があと${bill.days}日。カードはまだ登録されていません`, tone: 'warn', rank: 2, kind: 'trial' })
    const missing = [!ready.photo && '写真', !ready.place && '住所', !ready.seats && '席'].filter(Boolean)
    if (missing.length) todos.push({ text: `登録が途中です（${missing.join('・')}がまだ）`, tone: 'warn', rank: 3, kind: 'setup' })
    if (!stat.lastPub && ageDays >= 3) todos.push({ text: `登録から${Math.floor(ageDays)}日、まだ一度も空きを出していません`, tone: 'mute', rank: 4, kind: 'never' })
    const lv = liveByCode[s.code]
    if (lv && (lv.full_reports ?? 0) > 0) todos.push({ text: `公開中に「行ったら満席だった」が${lv.full_reports}件`, tone: 'bad', rank: 1, kind: 'full' })
    todos.sort((a, b) => a.rank - b.rank)
    return { s, bill, seats, ready, stat, todos, live: lv }
  }), [stores, billing, perStore, liveByCode])

  const kpi = useMemo(() => {
    const paid = rows.filter(r => r.bill.key === 'paid').length
    const trial = rows.filter(r => r.bill.key === 'trial').length
    const views7 = rows.reduce((a, r) => a + r.stat.views7, 0)
    const routes7 = rows.reduce((a, r) => a + r.stat.routes7, 0)
    const pubStores7 = rows.filter(r => r.stat.lastPub && Date.now() - new Date(r.stat.lastPub).getTime() < 7 * DAY).length
    return { paid, trial, views7, routes7, pubStores7 }
  }, [rows])

  // 1店につき1行。いちばん急ぐ理由で並べる
  const todoList = useMemo(() => rows.filter(r => r.todos.length).sort((a, b) => a.todos[0].rank - b.todos[0].rank), [rows])

  const counts: Record<Filter, number> = {
    all: rows.length,
    todo: rows.filter(r => r.todos.length).length,
    paid: rows.filter(r => r.bill.key === 'paid').length,
    trial: rows.filter(r => r.bill.key === 'trial').length,
    cancel: rows.filter(r => r.bill.key === 'cancel').length,
    expired: rows.filter(r => r.bill.key === 'expired' || r.bill.key === 'pastdue').length,
  }
  const q = search.trim()
  const listed = rows
    .filter(r => filter === 'all' || (filter === 'todo' ? r.todos.length > 0 : filter === 'expired' ? ['expired', 'pastdue'].includes(r.bill.key) : r.bill.key === filter))
    .filter(r => !q || [r.s.name, r.s.area, r.s.code, r.s.email, r.s.address].some((v: any) => v && String(v).includes(q)))
    .sort((a, b) => {
      if (sort === 'trial') return (a.bill.key === 'trial' ? a.bill.days : 9999) - (b.bill.key === 'trial' ? b.bill.days : 9999)
      if (sort === 'views') return b.stat.views7 - a.stat.views7
      if (sort === 'published') return String(b.stat.lastPub || '').localeCompare(String(a.stat.lastPub || ''))
      return String(b.s.created_at).localeCompare(String(a.s.created_at))
    })

  const open = openCode ? rows.find(r => r.s.code === openCode) : null

  // ---- 操作 ------------------------------------------------------------------
  function askExtend(code: string, name: string, days: number) {
    setConfirm({
      title: `無料期間を${days}日延ばしますか？`,
      body: `「${name}」の無料期間を延ばします。カード登録済みのお店は Stripe 側の請求日は変わりません。`,
      ok: `${days}日延ばす`,
      run: async () => {
        const b = billing[code]
        const base = Math.max(Date.now(), b ? new Date(b.trial_ends_at).getTime() : 0)
        const next = new Date(base + days * DAY).toISOString()
        const { error } = await supabase.from('store_billing').update({ trial_ends_at: next, updated_at: new Date().toISOString() }).eq('store_code', code)
        setToast(error ? '延ばせませんでした' : `無料期間を ${md(next)} まで延ばしました`)
        fetchStores()
      },
    })
  }
  function askStop(row: any, name: string) {
    setConfirm({
      title: '公開を止めますか？',
      body: `「${name}」の空き情報を、お客さんの画面から消します。`,
      ok: '公開を止める',
      danger: true,
      run: async () => {
        const { error } = await supabase.from('live_statuses').update({ status: 'closed' }).eq('id', row.id)
        setToast(error ? '止められませんでした' : '公開を止めました')
        fetchRecent()
      },
    })
  }
  function askDelete(s: any) {
    setTyped('')
    setConfirm({
      title: 'お店を削除しますか？',
      body: `「${s.name}」の登録と空き情報を消します。元に戻せません。続けるには店舗コード ${s.code} を入力してください。`,
      ok: '削除する',
      danger: true,
      typeToConfirm: s.code,
      run: async () => {
        await supabase.from('live_statuses').delete().eq('store_code', s.code)
        const { error } = await supabase.from('stores').delete().eq('id', s.id)
        setToast(error ? '削除できませんでした' : '削除しました')
        setOpenCode(null)
        fetchAll(true)
      },
    })
  }
  // お店ごとの状況に合わせたメールの下書き
  function draft(r: any, kind: 'trial' | 'setup' | 'never' | 'general') {
    const s = r.s
    const b = billing[s.code]
    const end = b ? `${new Date(b.trial_ends_at).getMonth() + 1}月${new Date(b.trial_ends_at).getDate()}日` : ''
    const head = `${s.name} ご担当者さま\n\nいつも AkiBoard をご利用いただき、ありがとうございます。AkiBoard 運営の谷屋です。\n\n`
    const foot = `\n\n店舗画面：https://www.akiboard.jp/store\nご不明な点は、このメールにそのままご返信ください。\n\n――――――――――\nAkiBoard 運営（AXIA）谷屋 海斗\nakiboard.official@gmail.com`
    if (kind === 'trial' && r.bill.key === 'expired') return {
      subject: '【AkiBoard】無料期間が終了しました',
      text: head + `無料期間が終わり、いまは空き情報を出せない状態になっています。\n続けてお使いいただく場合は、店舗画面の「カードを登録する」からお手続きください。掲載料は月1,980円（税抜）で、いつでも解約できます。` + foot,
    }
    if (kind === 'trial') return {
      subject: `【AkiBoard】無料期間は${end}までです`,
      text: head + `AkiBoard の無料期間は ${end} までです。\n続けてお使いいただく場合は、それまでに店舗画面の「カードを登録」からお手続きをお願いします。登録しても ${end} までは無料で、その後は月1,980円（税抜）です。いつでも解約できます。` + foot,
    }
    if (kind === 'setup') {
      const missing = [!r.ready.photo && 'お店の写真', !r.ready.place && '住所', !r.ready.seats && '席（何名席がいくつ、など）'].filter(Boolean).join('・')
      return {
        subject: '【AkiBoard】お店の情報の登録をお願いします',
        text: head + `${missing}がまだ登録されていません。\n店舗画面の「お店の情報」から入れていただくと、お客さんの画面で写真や「経路を見る」が出て、見てもらいやすくなります。\nお手伝いが必要でしたら、このメールにご返信ください。` + foot,
      }
    }
    if (kind === 'never') return {
      subject: '【AkiBoard】空きの出し方のご案内',
      text: head + `まだ一度も空き情報を出されていないようでしたので、ご案内です。\nキャンセルが出た日や予約の少ない日に、店舗画面で空いている席の数を入れて「公開する」を押すだけで、近くでお店を探している人の画面に出ます。2回目からは「前回と同じで公開する」を押すだけです。` + foot,
    }
    return { subject: '【AkiBoard】', text: head + foot }
  }
  function compose(r: any, kind: 'trial' | 'setup' | 'never' | 'general') {
    setMail({ code: r.s.code, name: r.s.name, to: r.s.email, ...draft(r, kind), sending: false, err: '' })
  }
  async function sendMail() {
    if (!mail || mail.sending) return
    setMail({ ...mail, sending: true, err: '' })
    const { data } = await supabase.auth.getSession()
    const res = await fetch('/api/admin/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token || ''}` },
      body: JSON.stringify({ store_code: mail.code, subject: mail.subject, text: mail.text }),
    }).catch(() => null)
    const json = res ? await res.json().catch(() => ({})) : {}
    if (!json.sent) { setMail({ ...mail, sending: false, err: json.error || '送れませんでした' }); return }
    const next = { ...mailed, [mail.code]: new Date().toISOString() }
    setMailed(next)
    try { localStorage.setItem('akiboard_admin_mailed', JSON.stringify(next)) } catch {}
    setMail(null)
    setToast(`${mail.name} にメールを送りました`)
  }

  async function doLogin() {
    setPassErr('')
    const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: pass })
    setPass('')
    if (error || !data.user) { setPassErr('メールアドレスまたはパスワードが違います'); return }
    if (!(await checkAdmin(data.user.id))) {
      await supabase.auth.signOut()
      setPassErr('管理者権限がありません')
      return
    }
    setAuthed(true)
    fetchAll()
  }
  async function doLogout() {
    await supabase.auth.signOut()
    setAuthed(false)
    setStores([])
    setRecent([])
  }

  // ---- 画面 ------------------------------------------------------------------
  if (checking) return <div className={st.page}><div className={st.loginWrap}><span className={st.small}>読み込み中...</span></div></div>

  if (!authed) return (
    <div className={st.page}>
      <div className={st.loginWrap}>
        <div className={st.login}>
          <h1>AkiBoard</h1>
          <p>運営の管理画面</p>
          <label htmlFor="ad-email">管理者メールアドレス</label>
          <input id="ad-email" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)}/>
          <label htmlFor="ad-pass">パスワード</label>
          <input id="ad-pass" type="password" autoComplete="current-password" value={pass} onChange={e => setPass(e.target.value)} onKeyDown={e => e.key === 'Enter' && doLogin()}/>
          <button onClick={doLogin}>ログイン</button>
          {passErr && <div className={st.err}>{passErr}</div>}
        </div>
      </div>
    </div>
  )

  const thumb = (s: any, big = false) => s.photo_url
    ? <img src={s.photo_url} alt="" className={st.thumb} style={big ? { width: 52, height: 52 } : undefined}/>
    : <span className={st.thumb}>{GENRE_ICONS[s.genre] || '🍴'}</span>

  return (
    <div className={st.page}>
      <header className={st.header}>
        <div className={st.headerInner}>
          <div className={st.brand}><b>AkiBoard</b><span>運営</span></div>
          <div className={st.headerActions}>
            {loadedAt && <span className={st.updated}>{loadedAt.getHours()}:{String(loadedAt.getMinutes()).padStart(2, '0')} 時点</span>}
            <button className={st.ghost} onClick={() => fetchAll()}>更新</button>
            <a className={`${st.ghost} ${st.hideNarrow}`} href="/" target="_blank" rel="noreferrer">お客さん画面</a>
            <button className={st.ghost} onClick={doLogout}>ログアウト</button>
          </div>
        </div>
      </header>

      <main className={st.main}>
        {/* 数字 */}
        <div className={st.kpis}>
          <div className={`${st.kpi} ${st.kpiMain}`}>
            <div className={st.label}>月の掲載料（カード登録済み）</div>
            <div className={`${st.value} ${st.num}`}>{(kpi.paid * PRICE).toLocaleString()}<small>円</small></div>
            <div className={st.note}>{kpi.paid}店 × {PRICE.toLocaleString()}円（税抜）</div>
          </div>
          <div className={st.kpi}>
            <div className={st.label}>掲載店</div>
            <div className={`${st.value} ${st.num}`}>{rows.length}<small>店</small></div>
            <div className={st.note}>無料期間中 {kpi.trial}店</div>
          </div>
          <div className={st.kpi}>
            <div className={st.label}>いま公開中</div>
            <div className={`${st.value} ${st.num}`} style={{ color: '#15803d' }}>{Object.keys(liveByCode).length}<small>店</small></div>
            <div className={st.note}>7日で{kpi.pubStores7}店が公開</div>
          </div>
          <div className={st.kpi}>
            <div className={st.label}>表示（7日）</div>
            <div className={`${st.value} ${st.num}`}>{kpi.views7.toLocaleString()}<small>回</small></div>
            <div className={st.note}>お客さんの画面に出た回数</div>
          </div>
          <div className={st.kpi}>
            <div className={st.label}>経路（7日）</div>
            <div className={`${st.value} ${st.num}`} style={{ color: '#c2410c' }}>{kpi.routes7.toLocaleString()}<small>回</small></div>
            <div className={st.note}>「経路を見る」が押された回数</div>
          </div>
        </div>

        {/* 要対応 */}
        <section className={st.section}>
          <div className={st.sectionHead}>
            <div><h2>やること</h2><p>連絡したほうがいいお店から順に並べています</p></div>
          </div>
          {loading ? <div className={st.empty}>読み込み中...</div> : todoList.length === 0 ? (
            <div className={st.allClear}>いま対応が必要なお店はありません</div>
          ) : (
            <div className={st.todo}>
              {todoList.slice(0, 12).map(r => {
                const top = r.todos[0]
                const kinds = r.todos.map(t => t.kind)
                const mailKind = kinds.includes('trial') ? 'trial' : kinds.includes('setup') ? 'setup' : kinds.includes('never') ? 'never' : 'general'
                return (
                  <div key={r.s.id} className={st.todoRow}>
                    <span className={st.todoBar} style={{ background: BAR[top.tone] }}/>
                    <div className={st.todoText}>
                      <b onClick={() => setOpenCode(r.s.code)}>{r.s.name}</b> <span className={st.code}>{r.s.code}</span>
                      {r.todos.map((t, i) => <div key={i}>{t.text}</div>)}
                      {mailed[r.s.code] && <div style={{ color: '#15803d', fontSize: 12 }}>{md(mailed[r.s.code])} にメール済み</div>}
                    </div>
                    <div className={st.todoActions}>
                      {kinds.includes('pay') && billing[r.s.code]?.stripe_customer_id && (
                        <a className={st.btn} target="_blank" rel="noreferrer" href={`https://dashboard.stripe.com/customers/${billing[r.s.code].stripe_customer_id}`}>Stripeで見る</a>
                      )}
                      {r.s.email && kinds.some(k => k !== 'full') && <button className={st.btn} onClick={() => compose(r, mailKind as any)}>メールする</button>}
                      {kinds.includes('trial') && <button className={st.btn} onClick={() => askExtend(r.s.code, r.s.name, 30)}>30日延ばす</button>}
                      <button className={`${st.btn} ${st.btnBrand}`} onClick={() => setOpenCode(r.s.code)}>開く</button>
                    </div>
                  </div>
                )
              })}
              {todoList.length > 12 && <div className={st.todoRow}><span/><div className={st.small}>ほか{todoList.length - 12}件は、下の一覧の「やることあり」で見られます</div><span/></div>}
            </div>
          )}
        </section>

        {/* 公開中 */}
        <section className={st.section}>
          <div className={st.sectionHead}>
            <div><h2>いま公開中</h2><p>お店が空きを出すと、すぐここに出ます</p></div>
          </div>
          {Object.keys(liveByCode).length === 0 ? (
            <div className={st.empty}>いま公開中のお店はありません</div>
          ) : (
            <div className={st.liveGrid}>
              {Object.values(liveByCode).map((l: any) => {
                const store = stores.find(s => s.code === l.store_code) || { name: l.store_name, genre: l.genre, photo_url: l.photo_url, code: l.store_code }
                const left = minutesLeft(l.expires_at)
                const tone: Tone = l.status === 'full' ? 'mute' : l.status === 'few' ? 'bad' : l.status === 'some' ? 'brand' : 'ok'
                return (
                  <div key={l.id} className={st.liveCard}>
                    <div className={st.liveTop} onClick={() => setOpenCode(l.store_code)}>
                      {thumb({ ...store, photo_url: store.photo_url || l.photo_url }, true)}
                      <div style={{ minWidth: 0 }}>
                        <div className={st.liveName}>{l.store_name}</div>
                        <div className={st.liveMeta}>{l.area}・{l.from_time}〜{l.to_time}</div>
                      </div>
                    </div>
                    <div className={st.liveBody}>
                      <span className={`${st.badge} ${TONE[tone]}`}>{STATUS_TEXT[l.status] || '空きあり'}</span>{' '}
                      {l.status !== 'full' && <span className={st.vac}>{vacText(l.tables) || '—'}</span>}
                      {(l.full_reports ?? 0) > 0 && <div style={{ marginTop: 6 }}><span className={`${st.badge} ${st.tBad}`}>満席だった報告 {l.full_reports}件</span></div>}
                      {l.memo && <div className={st.small} style={{ marginTop: 6 }}>{l.memo}</div>}
                    </div>
                    <div className={st.liveFoot}>
                      <span className={st.num}>あと{left}分で消える・表示{perStore[l.store_code]?.views7 ?? 0}</span>
                      <button className={`${st.btn} ${st.btnDanger}`} onClick={() => askStop(l, l.store_name)}>止める</button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* お店一覧 */}
        <section className={st.section}>
          <div className={st.sectionHead}>
            <div><h2>お店</h2><p>行を押すと、詳しい情報と操作が出ます</p></div>
          </div>
          <div className={st.toolbar}>
            <div className={st.chips}>
              {([['all', 'すべて'], ['todo', 'やることあり'], ['paid', 'カード登録済み'], ['trial', '無料期間中'], ['cancel', '解約予定'], ['expired', '止まっている']] as [Filter, string][]).map(([k, l]) => (
                <button key={k} className={`${st.chip} ${filter === k ? st.chipOn : ''}`} onClick={() => setFilter(k)}>{l}<b className={st.num}>{counts[k]}</b></button>
              ))}
            </div>
            <select className={st.select} value={sort} onChange={e => setSort(e.target.value as Sort)} aria-label="並べ替え">
              <option value="new">登録が新しい順</option>
              <option value="trial">無料の残りが少ない順</option>
              <option value="views">表示が多い順（7日）</option>
              <option value="published">最近公開した順</option>
            </select>
            <input className={st.search} value={search} onChange={e => setSearch(e.target.value)} placeholder="店名・エリア・コード・メールで探す"/>
          </div>

          {loading ? <div className={st.empty}>読み込み中...</div> : listed.length === 0 ? (
            <div className={st.empty}>{rows.length === 0 ? 'まだ登録されたお店はありません' : '当てはまるお店はありません'}</div>
          ) : (
            <div className={st.list}>
              <div className={st.listHead}><span>お店</span><span>掲載料</span><span>登録の状態</span><span>最後に公開</span><span>表示／経路（7日）</span><span/></div>
              {listed.map(r => (
                <div key={r.s.id} className={st.row} role="button" tabIndex={0} onClick={() => setOpenCode(r.s.code)} onKeyDown={e => e.key === 'Enter' && setOpenCode(r.s.code)}>
                  <div className={st.storeCell}>
                    {thumb(r.s)}
                    <div style={{ minWidth: 0 }}>
                      <div className={st.storeName}>{r.s.name} {r.live && <span className={`${st.badge} ${st.tOk}`}>公開中</span>}</div>
                      <div className={st.storeSub}><span className={st.code}>{r.s.code}</span>　{r.s.area || '—'}・{GENRE_NAMES[r.s.genre] || 'その他'}</div>
                    </div>
                  </div>
                  <div><span className={`${st.badge} ${TONE[r.bill.tone]}`}>{r.bill.label}</span></div>
                  <div className={st.ready}>
                    <span className={`${st.dot} ${r.ready.photo ? st.dotOn : ''}`}>写真</span>
                    <span className={`${st.dot} ${r.ready.place ? st.dotOn : ''}`}>住所</span>
                    <span className={`${st.dot} ${r.ready.seats ? st.dotOn : ''}`}>席</span>
                  </div>
                  <div className={st.small}><span className={st.cellLabel}>最後に公開</span>{ago(r.stat.lastPub)}</div>
                  <div className={`${st.small} ${st.num}`}><span className={st.cellLabel}>表示／経路</span>{r.stat.views7}／{r.stat.routes7}</div>
                  <div className={st.small} style={{ textAlign: 'right' }}>›</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      {/* お店の詳しい情報 */}
      {open && (
        <div className={st.overlay} onClick={() => setOpenCode(null)}>
          <aside className={st.panel} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`${open.s.name}の詳しい情報`}>
            <div className={st.panelHead}>
              <div><b>{open.s.name}</b> <span className={st.code}>{open.s.code}</span></div>
              <button className={st.close} onClick={() => setOpenCode(null)} aria-label="閉じる">×</button>
            </div>
            <div className={st.panelBody}>
              {open.s.photo_url && <img src={open.s.photo_url} alt="" className={st.hero}/>}

              <div className={st.box}>
                <h3>掲載料</h3>
                <div style={{ marginBottom: 10 }}><span className={`${st.badge} ${TONE[open.bill.tone]}`}>{open.bill.label}</span></div>
                <dl className={st.kv}>
                  <dt>無料期間</dt><dd>{billing[open.s.code] ? `${md(billing[open.s.code].trial_ends_at)} まで` : '—'}</dd>
                  {billing[open.s.code]?.cancel_at && <><dt>解約日</dt><dd>{md(billing[open.s.code].cancel_at)}</dd></>}
                  {billing[open.s.code]?.stripe_customer_id && <><dt>Stripe</dt><dd><a href={`https://dashboard.stripe.com/customers/${billing[open.s.code].stripe_customer_id}`} target="_blank" rel="noreferrer" style={{ color: '#c2410c' }}>お客さまの画面を開く</a></dd></>}
                </dl>
                <div className={st.actions} style={{ marginTop: 12 }}>
                  <button className={st.btn} onClick={() => askExtend(open.s.code, open.s.name, 30)}>無料を30日延ばす</button>
                  <button className={st.btn} onClick={() => askExtend(open.s.code, open.s.name, 90)}>90日延ばす</button>
                </div>
              </div>

              <div className={st.box}>
                <h3>反響</h3>
                <div className={st.stats3}>
                  <div><b className={st.num}>{open.stat.views7}</b><span>表示（7日）</span></div>
                  <div><b className={st.num} style={{ color: '#c2410c' }}>{open.stat.routes7}</b><span>経路（7日）</span></div>
                  <div><b className={st.num}>{open.stat.pubs30}</b><span>公開回数（30日）</span></div>
                </div>
                <div className={st.small} style={{ marginTop: 8, textAlign: 'center' }}>30日では 表示{open.stat.views30}回・経路{open.stat.routes30}回</div>
              </div>

              <div className={st.box}>
                <h3>お店の情報</h3>
                <dl className={st.kv}>
                  <dt>エリア</dt><dd>{open.s.area || '—'}・{GENRE_NAMES[open.s.genre] || 'その他'}</dd>
                  <dt>最寄り駅</dt><dd>{open.s.access || '—'}</dd>
                  <dt>住所</dt><dd>{open.s.address || '—'}</dd>
                  <dt>席</dt><dd>{open.seats.length ? `${open.seats.map(x => `${x.label}×${x.count}${x.unit}`).join('・')}（約${open.seats.reduce((a, x) => a + x.seats, 0)}席）` : '—'}</dd>
                  <dt>メール</dt><dd>{open.s.email ? <>{open.s.email}{' '}<button className={st.btn} style={{ marginLeft: 4 }} onClick={() => compose(open, open.todos.some((t: any) => t.kind === 'trial') ? 'trial' : open.todos.some((t: any) => t.kind === 'setup') ? 'setup' : open.todos.some((t: any) => t.kind === 'never') ? 'never' : 'general')}>メールする</button>{mailed[open.s.code] && <div style={{ color: '#15803d', fontSize: 12 }}>{md(mailed[open.s.code])} にメール済み</div>}</> : '—'}</dd>
                  <dt>登録日</dt><dd>{new Date(open.s.created_at).toLocaleDateString('ja-JP')}</dd>
                </dl>
                {(open.s.address || open.s.map_url) && (
                  <a className={st.btn} style={{ display: 'inline-block', marginTop: 12 }} target="_blank" rel="noreferrer"
                    href={open.s.map_url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${open.s.name} ${open.s.address}`)}`}>Googleマップで場所を見る</a>
                )}
              </div>

              <div className={st.box}>
                <h3>最近の公開</h3>
                {open.stat.history.length === 0 ? <div className={st.small}>直近30日の公開はありません</div> : (
                  <ul className={st.history}>
                    {open.stat.history.map((h: any) => (
                      <li key={h.id}>
                        <span>{md(h.created_at)} {new Date(h.created_at).getHours()}:{String(new Date(h.created_at).getMinutes()).padStart(2, '0')}</span>
                        <span style={{ color: '#6f655d', textAlign: 'right' }}>{h.status === 'full' ? 'ただいま満席' : (vacText(h.tables) || '—')}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {open.live && (
                  <div className={st.actions} style={{ marginTop: 10 }}>
                    <button className={`${st.btn} ${st.btnDanger}`} onClick={() => askStop(open.live, open.s.name)}>いまの公開を止める</button>
                  </div>
                )}
              </div>

              <div style={{ textAlign: 'right' }}>
                <button className={`${st.btn} ${st.btnDanger}`} onClick={() => askDelete(open.s)}>このお店を削除</button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {confirm && (
        <div className={st.dialogWrap} onClick={() => setConfirm(null)}>
          <div className={st.dialog} onClick={e => e.stopPropagation()} role="alertdialog" aria-modal="true">
            <h4>{confirm.title}</h4>
            <p>{confirm.body}</p>
            {confirm.typeToConfirm && <input value={typed} onChange={e => setTyped(e.target.value)} placeholder={confirm.typeToConfirm} aria-label="店舗コード"/>}
            <div className={st.dialogBtns}>
              <button onClick={() => setConfirm(null)}>やめる</button>
              <button
                disabled={!!confirm.typeToConfirm && typed.trim() !== confirm.typeToConfirm}
                onClick={async () => { const c = confirm; setConfirm(null); await c.run() }}
                style={{ background: confirm.danger ? '#c0262d' : '#231d19', color: '#fff', borderColor: 'transparent', opacity: confirm.typeToConfirm && typed.trim() !== confirm.typeToConfirm ? 0.4 : 1 }}>
                {confirm.ok}
              </button>
            </div>
          </div>
        </div>
      )}

      {mail && (
        <div className={st.dialogWrap} onClick={() => !mail.sending && setMail(null)}>
          <div className={st.dialog} style={{ maxWidth: 520 }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="メールを送る">
            <h4>{mail.name} にメールを送る</h4>
            <p>送り先：{mail.to}（akiboard.official@gmail.com から送ります。返信もそこに届きます）</p>
            <input value={mail.subject} onChange={e => setMail({ ...mail, subject: e.target.value })} aria-label="件名"/>
            <textarea value={mail.text} onChange={e => setMail({ ...mail, text: e.target.value })} aria-label="本文" rows={12}
              style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', border: '1px solid #ebe4da', borderRadius: 10, fontSize: 13, lineHeight: 1.7, marginBottom: 12, fontFamily: 'inherit' }}/>
            {mail.err && <div className={st.err} style={{ marginBottom: 10 }}>{mail.err}</div>}
            <div className={st.dialogBtns}>
              <button onClick={() => setMail(null)} disabled={mail.sending}>やめる</button>
              <button onClick={sendMail} disabled={mail.sending} style={{ background: '#f97316', color: '#fff', borderColor: 'transparent' }}>{mail.sending ? '送っています...' : 'この内容で送る'}</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={st.toast}>{toast}</div>}
    </div>
  )
}
