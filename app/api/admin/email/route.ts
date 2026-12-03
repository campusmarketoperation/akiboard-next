import nodemailer from 'nodemailer'
import { createClient } from '@supabase/supabase-js'
import { serviceSupabase } from '@/lib/billing-server'

// 管理画面の「メールする」：AkiBoard の Gmail（akiboard.official@gmail.com）から、そのお店の登録メールアドレスへ送る。
// 送り先はお店の登録情報から取る（画面から任意のアドレスには送れない）。管理者だけが使える。
export async function POST(request: Request) {
  try {
    const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
    if (!token) return Response.json({ error: 'ログインし直してください' }, { status: 401 })
    const userClient = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } })
    const { data: u } = await userClient.auth.getUser(token)
    if (!u.user) return Response.json({ error: 'ログインし直してください' }, { status: 401 })

    const db = serviceSupabase()
    const { data: admin } = await db.from('admins').select('user_id').eq('user_id', u.user.id).maybeSingle()
    if (!admin) return Response.json({ error: '管理者だけが使えます' }, { status: 403 })

    const body = await request.json().catch(() => ({}))
    const code = String(body.store_code || '')
    const subject = String(body.subject || '').trim().slice(0, 120)
    const text = String(body.text || '').trim().slice(0, 4000)
    if (!code || !subject || !text) return Response.json({ error: '件名と本文を入れてください' }, { status: 400 })

    const { data: store } = await db.from('stores').select('code, name, email').eq('code', code).maybeSingle()
    if (!store?.email) return Response.json({ error: 'このお店にはメールアドレスが登録されていません' }, { status: 400 })

    const user = process.env.GMAIL_USER
    const pass = process.env.GMAIL_APP_PASSWORD
    if (!user || !pass) return Response.json({ error: 'メール送信の設定（Gmail）がまだです' }, { status: 500 })

    const transporter = nodemailer.createTransport({ service: 'gmail', auth: { user, pass } })
    await transporter.sendMail({
      from: `AkiBoard 運営 <${user}>`,
      to: store.email,
      replyTo: user,
      subject,
      text,
    })
    return Response.json({ sent: true, to: store.email })
  } catch (e: any) {
    console.error('admin email', e?.message)
    return Response.json({ error: '送れませんでした。時間をおいてもう一度お試しください' }, { status: 500 })
  }
}
