import type { Metadata } from 'next'
import QRCode from 'qrcode'
import PrintButton from './PrintButton'

export const metadata: Metadata = { title: '店頭用ポップ', robots: { index: false, follow: false } }

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''

async function storeName(code: string): Promise<string> {
  try {
    const res = await fetch(`${URL_}/rest/v1/rpc/public_store`, {
      method: 'POST', cache: 'no-store',
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_code: code }),
    })
    const d = res.ok ? await res.json() : null
    if (d?.name) return d.name
  } catch {}
  return ''
}

// 店頭・入口・レジ横に貼る A5 のポップ（ブラウザの印刷でそのまま出せる）
export default async function Poster({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const safe = /^[A-Za-z0-9-]{3,40}$/.test(code) ? code : ''
  const url = `https://www.akiboard.jp/s/${safe}`
  const name = safe ? await storeName(safe) : ''
  const svg = safe ? await QRCode.toString(url, { type: 'svg', margin: 0, color: { dark: '#231d19', light: '#ffffff' } }) : ''
  return (
    <main className="poster-root">
      <style>{`
        @page { size: A5; margin: 0 }
        body { margin: 0; background: #e9e4dc }
        .poster-root { min-height: 100vh; display: grid; place-items: center; padding: 20px 0; font-family: "Hiragino Sans","Noto Sans JP",system-ui,sans-serif; color: #231d19 }
        .sheet { width: 148mm; height: 210mm; background: #fff; box-sizing: border-box; padding: 14mm 12mm 10mm; display: flex; flex-direction: column; align-items: center; text-align: center; box-shadow: 0 6px 24px rgba(0,0,0,.12) }
        .brand { font-weight: 900; color: #f97316; font-size: 15pt; letter-spacing: .02em }
        .lead { font-size: 11pt; color: #6f655d; margin-top: 3mm }
        .title { font-size: 25pt; font-weight: 900; line-height: 1.3; margin: 5mm 0 2mm }
        .name { font-size: 13pt; font-weight: 700; margin-bottom: 7mm }
        .qr { width: 72mm; height: 72mm; padding: 4mm; border: 1.2mm solid #f97316; border-radius: 6mm; box-sizing: content-box }
        .qr svg { width: 100%; height: 100%; display: block }
        .how { font-size: 11pt; line-height: 1.7; margin-top: 7mm }
        .note { margin-top: auto; font-size: 8.5pt; color: #8a8178; line-height: 1.6 }
        .tools { margin: 14px 0 0; text-align: center }
        .tools button { padding: 10px 18px; border: none; border-radius: 10px; background: #231d19; color: #fff; font-size: 14px; font-weight: 700; cursor: pointer }
        @media print { body { background: #fff } .poster-root { padding: 0; display: block } .sheet { box-shadow: none } .tools { display: none } }
      `}</style>
      <div>
        <div className="sheet">
          <div className="brand">AkiBoard</div>
          <div className="lead">予約なしで入れるか、先に確かめられます</div>
          <div className="title">この店の<br/>いまの空き状況</div>
          {name && <div className="name">{name}</div>}
          {svg ? <div className="qr" dangerouslySetInnerHTML={{ __html: svg }}/> : <div className="qr"/>}
          <div className="how">スマホのカメラで読み取ると、<br/>いま空いている席が見られます</div>
          <div className="note">空き状況はお店が出している目安です。会員登録はいりません。<br/>{url.replace('https://', '')}</div>
        </div>
        <div className="tools"><PrintButton/></div>
      </div>
    </main>
  )
}
