'use client'
/**
 * Asistente interno (chat) — pensado para el celular del local (usuario kwballester).
 * Las respuestas salen de consultas a la app, Mercado Pago y la planilla; anotar algo
 * siempre pide confirmar con un botón.
 */
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'

type Accion =
  | { tipo: 'gasto'; bloque: 'local' | 'adelanto'; desc: string; monto: number; medio: string; fecha: string }
  | { tipo: 'sena'; citaId: string; monto: number; medio: string; detalle: string }
type Msg = { rol: 'user' | 'model'; texto: string; acciones?: (Accion & { estado?: 'ok' | 'cancelada' | 'error'; nota?: string })[] }

const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-AR')
const GUARDADO = 'asistente-chat'
const SUGERENCIAS = ['¿Qué turnos hay hoy?', '¿Quiénes no definieron la seña de diciembre?', '¿Cuánto entró hoy por Mercado Pago?', '¿Qué horarios libres hay mañana para Soft Gel?']

export default function AsistentePage() {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [texto, setTexto] = useState('')
  const [pensando, setPensando] = useState(false)
  const fin = useRef<HTMLDivElement>(null)

  useEffect(() => { try { const g = sessionStorage.getItem(GUARDADO); if (g) setMsgs(JSON.parse(g)) } catch { /* sin storage */ } }, [])
  useEffect(() => {
    try { sessionStorage.setItem(GUARDADO, JSON.stringify(msgs.slice(-40))) } catch { /* sin storage */ }
    fin.current?.scrollIntoView({ behavior: 'smooth' })
  }, [msgs, pensando])

  async function enviar(t = texto) {
    const pregunta = t.trim()
    if (!pregunta || pensando) return
    const nuevos: Msg[] = [...msgs, { rol: 'user', texto: pregunta }]
    setMsgs(nuevos); setTexto(''); setPensando(true)
    try {
      const r = await fetch('/api/asistente', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ historial: nuevos.map(m => ({ rol: m.rol, texto: m.texto })) }) })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'Error')
      setMsgs([...nuevos, { rol: 'model', texto: j.texto || '(sin respuesta)', acciones: j.acciones }])
    } catch (e) {
      setMsgs([...nuevos, { rol: 'model', texto: '⚠️ ' + (e as Error).message }])
    }
    setPensando(false)
  }

  async function resolver(i: number, k: number, confirmar: boolean) {
    const a = msgs[i].acciones![k]
    const marcar = (estado: 'ok' | 'cancelada' | 'error', nota?: string) =>
      setMsgs(prev => prev.map((m, x) => x !== i ? m : { ...m, acciones: m.acciones!.map((y, z) => z !== k ? y : { ...y, estado, nota }) }))
    if (!confirmar) { marcar('cancelada'); return }
    marcar('ok', 'Guardando…')
    try {
      const r = await fetch('/api/asistente/confirmar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: a }) })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error)
      marcar('ok', a.tipo === 'gasto' ? `Anotado en Gastos, fila ${j.resultado?.fila}` : 'Seña registrada en el turno')
    } catch (e) { marcar('error', (e as Error).message) }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pt-[calc(0.75rem+env(safe-area-inset-top))]">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-fuchsia-700">Asistente</h1>
        <div className="flex gap-3 text-sm">
          {msgs.length > 0 && <button type="button" onClick={() => setMsgs([])} className="py-2 text-muted-foreground underline">Nueva charla</button>}
          <Link href="/calendario" className="py-2 text-muted-foreground underline">Ir a la app</Link>
        </div>
      </div>

      <div className="flex-1 space-y-3 pb-[calc(6rem+env(safe-area-inset-bottom))]">
        {msgs.length === 0 && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Preguntá lo que necesites sobre turnos, clientas, señas, cobros de Mercado Pago, ventas o precios.</p>
            {SUGERENCIAS.map(s => (
              <button key={s} type="button" onClick={() => enviar(s)} className="block w-full rounded-xl border px-3 py-3 text-left text-base active:bg-muted">{s}</button>
            ))}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={m.rol === 'user' ? 'flex justify-end' : ''}>
            <div className={`max-w-[88%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-base ${m.rol === 'user' ? 'bg-fuchsia-600 text-white' : 'border bg-card'}`}>
              {m.texto}
            </div>
            {m.acciones?.map((a, k) => (
              <div key={k} className="mt-2 max-w-[88%] rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
                <div className="font-semibold">{a.tipo === 'gasto' ? `Anotar gasto ${a.bloque === 'adelanto' ? '(adelanto)' : '(local)'}` : 'Registrar seña'}</div>
                <div className="mt-1 break-words">
                  {a.tipo === 'gasto' ? `${a.desc} · ${pesos(a.monto)} · ${a.medio} · ${a.fecha.split('-').reverse().slice(0, 2).join('/')}` : `${a.detalle} · ${pesos(a.monto)} por ${a.medio}`}
                </div>
                {!a.estado ? (
                  <div className="mt-3 flex gap-2">
                    <button type="button" onClick={() => resolver(i, k, true)} className="flex-1 rounded-xl bg-fuchsia-600 py-3 font-semibold text-white active:bg-fuchsia-700">Confirmar</button>
                    <button type="button" onClick={() => resolver(i, k, false)} className="rounded-xl border px-4 py-3">Cancelar</button>
                  </div>
                ) : (
                  <div className={`mt-2 font-medium ${a.estado === 'error' ? 'text-red-700' : ''}`}>
                    {a.estado === 'cancelada' ? 'Cancelado, no se anotó nada.' : a.estado === 'error' ? '⚠️ ' + a.nota : '✅ ' + (a.nota || 'Listo')}
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
        {pensando && <div className="w-fit rounded-2xl border bg-card px-3 py-2 text-base text-muted-foreground">Buscando…</div>}
        <div ref={fin} />
      </div>

      <div className="fixed inset-x-0 bottom-0 z-10 border-t bg-background/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur">
        <form className="mx-auto flex max-w-md gap-2" onSubmit={e => { e.preventDefault(); void enviar() }}>
          <input value={texto} onChange={e => setTexto(e.target.value)} placeholder="Escribí tu pregunta…" maxLength={500} enterKeyHint="send" autoComplete="off"
            className="min-w-0 flex-1 rounded-xl border bg-transparent px-3 py-3 text-base outline-none focus:border-fuchsia-600" aria-label="Pregunta" />
          <button type="submit" disabled={pensando || !texto.trim()} className="shrink-0 rounded-xl bg-fuchsia-600 px-4 py-3 font-semibold text-white disabled:opacity-50">Enviar</button>
        </form>
      </div>
    </main>
  )
}
