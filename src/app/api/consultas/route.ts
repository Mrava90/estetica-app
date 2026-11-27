/**
 * Consultas rápidas del panel del calendario (sin IA): turnos, clientas, horarios libres,
 * señas pendientes, cobros de Mercado Pago, ventas, precios y el manual de uso.
 * GET ?tipo=<consulta>&<parámetros>. Solo personal del local.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isStaffUser } from '@/lib/constants'
import { ejecutar } from '@/lib/asistente'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const TIPOS = ['buscar_clienta', 'turnos_del_dia', 'turnos_libres', 'senas_pendientes', 'cobros_mercadopago', 'ventas_planilla', 'servicios_precios', 'consultar_manual']

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!isStaffUser(user)) return NextResponse.json({ error: 'Sin acceso' }, { status: 403 })
  const q = request.nextUrl.searchParams
  const tipo = q.get('tipo') || ''
  if (!TIPOS.includes(tipo)) return NextResponse.json({ error: 'Consulta inválida' }, { status: 400 })
  const p: Record<string, string> = {}
  for (const [k, v] of q.entries()) if (k !== 'tipo' && v.trim()) p[k] = v.trim().slice(0, 100)
  try {
    return NextResponse.json({ resultado: await ejecutar(tipo, p, request.nextUrl.origin, []) })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
