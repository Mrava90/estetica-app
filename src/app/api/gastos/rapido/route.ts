/**
 * Gasto rápido (pantalla /gasto).
 *  GET  → últimos gastos anotados + salidas de Mercado Pago que no están en la planilla
 *  POST → anota un gasto en la pestaña Gastos real de la Nueva Agenda
 * Solo personal del local (sesión de la app).
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isStaffUser } from '@/lib/constants'
import { anotarGasto, ultimosGastos, salidasMPSinAnotar, BLOQUES, type Bloque } from '@/lib/gasto-rapido'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function usuario() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return isStaffUser(user) ? user : null
}

export async function GET() {
  if (!(await usuario())) return NextResponse.json({ error: 'Solo personal' }, { status: 403 })
  const [ultimos, salidas] = await Promise.allSettled([ultimosGastos(10), salidasMPSinAnotar(10)])
  return NextResponse.json({
    ultimos: ultimos.status === 'fulfilled' ? ultimos.value : [],
    salidasMP: salidas.status === 'fulfilled' ? salidas.value : [],
    error: ultimos.status === 'rejected' ? String(ultimos.reason?.message || ultimos.reason) : null,
  })
}

export async function POST(request: NextRequest) {
  const user = await usuario()
  if (!user) return NextResponse.json({ error: 'Solo personal' }, { status: 403 })
  const b = await request.json().catch(() => null)
  if (!b || !(b.bloque in BLOQUES)) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  try {
    const r = await anotarGasto({ bloque: b.bloque as Bloque, desc: String(b.desc || ''), monto: Number(b.monto), medio: String(b.medio || ''), fecha: b.fecha, quien: user.email })
    return NextResponse.json({ ok: true, ...r })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
}
