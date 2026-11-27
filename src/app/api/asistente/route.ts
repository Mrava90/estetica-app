/**
 * Asistente interno (chat con Gemini). Solo el usuario del local (kwballester) y el administrador.
 * POST { historial: [{ rol: 'user'|'model', texto }] } → { texto, acciones, consultas }
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { preguntar, USUARIOS_ASISTENTE, type Mensaje } from '@/lib/asistente'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email || !USUARIOS_ASISTENTE.includes(user.email)) return NextResponse.json({ error: 'Sin acceso' }, { status: 403 })
  const b = await request.json().catch(() => null)
  const historial: Mensaje[] = Array.isArray(b?.historial)
    ? b.historial.filter((m: Mensaje) => (m?.rol === 'user' || m?.rol === 'model') && typeof m.texto === 'string' && m.texto.trim())
    : []
  if (!historial.length || historial[historial.length - 1].rol !== 'user') return NextResponse.json({ error: 'Falta la pregunta' }, { status: 400 })
  try {
    const r = await preguntar(historial, request.nextUrl.origin)
    console.log('[asistente]', user.email, JSON.stringify(historial[historial.length - 1].texto.slice(0, 200)), r.consultas.join(','))
    return NextResponse.json(r)
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 })
  }
}
