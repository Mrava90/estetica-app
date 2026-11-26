/**
 * Conciliacion mensual automatica.
 *
 * El cron de Vercel corre todos los dias a las 22:00 ART. Solo trabaja si hoy
 * es el ULTIMO DIA OPERATIVO del mes segun el calendario (horarios, horarios
 * especiales, desbloqueos y bloqueos): concilia la planilla contra Mercado Pago
 * y manda el informe por mail. Si ese mes ya se mando, no repite.
 *
 * Manual (con el CRON_SECRET): ?mes=2026-11&hasta=2026-11-25&forzar=1
 *   forzar=1 → no mira el calendario ni si ya se mando.
 *   ver=1    → devuelve el HTML en vez de mandarlo.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { withCronLog } from '@/lib/cron-logger'
import { transporterLote } from '@/lib/mails'
import { conciliar, armarInforme, ultimoDiaOperativo, hoyAR } from '@/lib/conciliacion-mensual'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const DESTINO = 'ravamartin@gmail.com'

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 16) return NextResponse.json({ error: 'CRON_SECRET no configurado' }, { status: 500 })
  if (request.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const q = request.nextUrl.searchParams
  const forzar = q.get('forzar') === '1', ver = q.get('ver') === '1'
  const hoy = hoyAR()
  const mes = /^\d{4}-\d{2}$/.test(q.get('mes') || '') ? q.get('mes')! : hoy.slice(0, 7)
  const sb = createAdminClient()

  if (!forzar) {
    const ultimo = await ultimoDiaOperativo(sb, mes)
    if (ultimo !== hoy) return NextResponse.json({ ok: true, hoy, ultimoDiaOperativo: ultimo, motivo: 'hoy no es el último día operativo' })
    const { data: ya } = await sb.from('cron_logs').select('id').eq('cron_name', 'conciliacion-mensual').eq('status', 'success')
      .contains('details', { result: { mes, enviado: true } }).limit(1)
    if (ya?.length) return NextResponse.json({ ok: true, motivo: 'ya se mandó este mes' })
  }
  const hasta = /^\d{4}-\d{2}-\d{2}$/.test(q.get('hasta') || '') ? q.get('hasta')! : (hoy.startsWith(mes) ? hoy : await ultimoDiaOperativo(sb, mes) || hoy)

  try {
    const r = await conciliar(sb, mes, hasta)
    const inf = armarInforme(r)
    if (ver) return new NextResponse(inf.html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    const res = await withCronLog('conciliacion-mensual', async () => {
      const t = transporterLote()
      try {
        await t.sendMail({ from: `Ka Wirth Villa Ballester <${process.env.GMAIL_USER}>`, to: DESTINO, subject: inf.asunto, html: inf.html })
      } finally { t.close() }
      return { mes, hasta, enviado: true, alertas: inf.cantAlertas, ventas: r.totales.ventas }
    }, { mes, hasta, forzar })
    return NextResponse.json({ ok: true, ...res })
  } catch (err) {
    console.error('[cron conciliacion-mensual]', err)
    return NextResponse.json({ error: (err as Error).message }, { status: 500 })
  }
}
