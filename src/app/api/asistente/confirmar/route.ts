/**
 * Ejecuta una acción propuesta por el asistente y confirmada en pantalla (anotar gasto, registrar seña).
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isStaffUser } from '@/lib/constants'
import { confirmarAccion, type Accion } from '@/lib/asistente'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email || !isStaffUser(user)) return NextResponse.json({ error: 'Sin acceso' }, { status: 403 })
  const b = await request.json().catch(() => null)
  const a = b?.accion as Accion | undefined
  if (!a || (a.tipo !== 'gasto' && a.tipo !== 'sena')) return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })
  try {
    return NextResponse.json({ ok: true, resultado: await confirmarAccion(a, user.email) })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
}
