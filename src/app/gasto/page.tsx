'use client'
/**
 * Gasto rápido — pensada para el celular (acceso directo en la pantalla de inicio).
 * Anota directo en la pestaña Gastos de la Nueva Agenda. Muestra las salidas de
 * Mercado Pago que todavía no están anotadas: tocás una y solo falta decir qué fue.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'

type Bloque = 'casa' | 'local' | 'adelanto'
type Medio = 'MercadoPago' | 'Efectivo'
type Gasto = { bloque: Bloque; fila: number; fecha: string; desc: string; monto: number; medio: string }
type Salida = { id: string; fecha: string; hora: string; monto: number; desc: string }

const BLOQUES: { v: Bloque; l: string }[] = [{ v: 'casa', l: 'Casa' }, { v: 'local', l: 'Local' }, { v: 'adelanto', l: 'Adelanto' }]
const TZ = 'America/Argentina/Buenos_Aires'
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const ayer = () => new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: TZ })
const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-AR')
const ddmm = (f: string) => f ? `${f.slice(8, 10)}/${f.slice(5, 7)}` : ''
const OCULTAS = 'gasto-rapido-ocultas'

function Chips<T extends string>({ opciones, valor, onChange }: { opciones: { v: T; l: string }[]; valor: T; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-2">
      {opciones.map(o => (
        <button key={o.v} type="button" onClick={() => onChange(o.v)}
          className={`min-w-0 flex-1 rounded-xl border px-1 py-3 text-base font-medium transition active:scale-[0.98] ${valor === o.v ? 'border-fuchsia-600 bg-fuchsia-600 text-white' : 'bg-background text-foreground'}`}>
          {o.l}
        </button>
      ))}
    </div>
  )
}

export default function GastoRapidoPage() {
  const [monto, setMonto] = useState('')
  const [desc, setDesc] = useState('')
  const [bloque, setBloque] = useState<Bloque>('casa')
  const [medio, setMedio] = useState<Medio>('MercadoPago')
  const [fecha, setFecha] = useState(hoy())
  const [guardando, setGuardando] = useState(false)
  const [ultimos, setUltimos] = useState<Gasto[]>([])
  const [salidas, setSalidas] = useState<Salida[]>([])
  const [cargando, setCargando] = useState(true)
  const [ocultas, setOcultas] = useState<string[]>([])
  const descRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    try { setOcultas(JSON.parse(localStorage.getItem(OCULTAS) || '[]')) } catch { /* sin storage */ }
  }, [])

  const cargar = useCallback(async () => {
    setCargando(true)
    try {
      const r = await fetch('/api/gastos/rapido')
      const j = await r.json()
      if (!r.ok) throw new Error(j.error)
      setUltimos(j.ultimos || []); setSalidas(j.salidasMP || [])
    } catch (e) { toast.error('No se pudo leer la planilla: ' + (e as Error).message) }
    setCargando(false)
  }, [])
  useEffect(() => { void cargar() }, [cargar])

  function usarSalida(s: Salida) {
    setMonto(String(Math.round(s.monto * 100) / 100)); setMedio('MercadoPago'); setFecha(s.fecha)
    descRef.current?.focus()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  function ocultar(id: string) {
    const n = [...ocultas, id].slice(-200); setOcultas(n)
    try { localStorage.setItem(OCULTAS, JSON.stringify(n)) } catch { /* sin storage */ }
  }

  async function anotar() {
    const m = Number(monto.replace(/\./g, '').replace(',', '.'))
    if (!(m > 0)) { toast.error('Poné el monto'); return }
    if (!desc.trim()) { toast.error('Poné qué fue'); descRef.current?.focus(); return }
    setGuardando(true)
    try {
      const r = await fetch('/api/gastos/rapido', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ monto: m, desc, bloque, medio, fecha }) })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error)
      toast.success(`Anotado: ${desc.trim()} ${pesos(m)} (${BLOQUES.find(b => b.v === bloque)?.l}, fila ${j.fila})`)
      setMonto(''); setDesc(''); setFecha(hoy()); setBloque('casa'); setMedio('MercadoPago') // vuelve a lo predeterminado
      void cargar()
    } catch (e) { toast.error('No se anotó: ' + (e as Error).message) }
    setGuardando(false)
  }

  const visibles = salidas.filter(s => !ocultas.includes(s.id))

  return (
    <main className="mx-auto min-h-dvh w-full max-w-md px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(7rem+env(safe-area-inset-bottom))]">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-fuchsia-700">Anotar gasto</h1>
        <Link href="/caja" className="shrink-0 rounded-lg px-2 py-2 text-sm text-muted-foreground underline">Ir a la app</Link>
      </div>

      <div className="space-y-4 rounded-2xl border bg-card p-4 shadow-sm">
        <div>
          <label htmlFor="monto" className="mb-1 block text-sm text-muted-foreground">Monto</label>
          <div className="flex items-center rounded-xl border px-3 focus-within:border-fuchsia-600">
            <span className="text-2xl text-muted-foreground">$</span>
            <input id="monto" inputMode="decimal" enterKeyHint="next" autoComplete="off" autoFocus value={monto}
              onChange={e => setMonto(e.target.value.replace(/[^\d.,]/g, ''))} placeholder="0"
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); descRef.current?.focus() } }}
              className="w-full min-w-0 bg-transparent px-2 py-3 text-3xl font-semibold outline-none" />
          </div>
        </div>
        <div>
          <label htmlFor="desc" className="mb-1 block text-sm text-muted-foreground">¿Qué fue?</label>
          <input id="desc" ref={descRef} value={desc} onChange={e => setDesc(e.target.value)} placeholder="Ej: supermercado, particular Sofi…" maxLength={120}
            enterKeyHint="done" autoCapitalize="sentences" autoComplete="off"
            className="w-full rounded-xl border bg-transparent px-3 py-3 text-lg outline-none focus:border-fuchsia-600"
            onKeyDown={e => { if (e.key === 'Enter') void anotar() }} />
        </div>
        <div>
          <span className="mb-1 block text-sm text-muted-foreground">¿De qué es?</span>
          <Chips opciones={BLOQUES} valor={bloque} onChange={setBloque} />
        </div>
        <div>
          <span className="mb-1 block text-sm text-muted-foreground">¿Cómo se pagó?</span>
          <Chips opciones={[{ v: 'MercadoPago' as Medio, l: 'Mercado Pago' }, { v: 'Efectivo' as Medio, l: 'Efectivo' }]} valor={medio} onChange={setMedio} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Fecha:</span>
          <button type="button" onClick={() => setFecha(hoy())} className={`rounded-full border px-4 py-2 text-base ${fecha === hoy() ? 'border-fuchsia-600 bg-fuchsia-50 text-fuchsia-700' : ''}`}>Hoy</button>
          <button type="button" onClick={() => setFecha(ayer())} className={`rounded-full border px-4 py-2 text-base ${fecha === ayer() ? 'border-fuchsia-600 bg-fuchsia-50 text-fuchsia-700' : ''}`}>Ayer</button>
          <input type="date" value={fecha} max={hoy()} onChange={e => e.target.value && setFecha(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border bg-transparent px-2 py-2 text-base" aria-label="Otra fecha" />
        </div>
      </div>

      <section className="mt-6">
        <h2 className="mb-2 text-base font-semibold">Salidas de Mercado Pago sin anotar</h2>
        {cargando ? <p className="text-sm text-muted-foreground">Buscando…</p>
          : visibles.length === 0 ? <p className="text-sm text-muted-foreground">✅ Todo anotado (últimos 10 días). Las transferencias por CBU no aparecen acá: esas anotalas igual.</p>
          : <ul className="space-y-2">
            {visibles.map(s => (
              <li key={s.id} className="flex items-stretch gap-1 rounded-xl border">
                <button type="button" onClick={() => usarSalida(s)} className="min-w-0 flex-1 p-3 text-left active:bg-muted">
                  <div className="font-semibold">{pesos(s.monto)} <span className="text-sm font-normal text-muted-foreground">· {ddmm(s.fecha)} {s.hora}</span></div>
                  <div className="break-words text-sm text-muted-foreground">{s.desc || 'Transferencia'} — tocá para anotarla</div>
                </button>
                <button type="button" onClick={() => ocultar(s.id)} className="shrink-0 border-l px-3 text-xs text-muted-foreground active:bg-muted" title="Pago de comisión, pase a la reserva, etc.">No es<br />gasto</button>
              </li>
            ))}
          </ul>}
      </section>

      <section className="mt-6">
        <h2 className="mb-2 text-base font-semibold">Últimos anotados</h2>
        <ul className="divide-y rounded-xl border text-sm">
          {ultimos.map(g => (
            <li key={g.bloque + g.fila} className="flex items-start justify-between gap-3 px-3 py-2">
              <span className="min-w-0 break-words">{ddmm(g.fecha)} · {g.desc} <span className="text-muted-foreground">({BLOQUES.find(b => b.v === g.bloque)?.l}, {g.medio || 's/medio'})</span></span>
              <span className="shrink-0 font-medium">{pesos(g.monto)}</span>
            </li>
          ))}
          {!cargando && ultimos.length === 0 && <li className="px-3 py-2 text-muted-foreground">Sin datos</li>}
        </ul>
      </section>

      {/* Botón fijo abajo: queda a mano con el pulgar y sobre el teclado */}
      <div className="fixed inset-x-0 bottom-0 z-10 border-t bg-background/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur">
        <button type="button" onClick={anotar} disabled={guardando}
          className="mx-auto block w-full max-w-md rounded-xl bg-fuchsia-600 py-4 text-lg font-semibold text-white active:bg-fuchsia-700 disabled:opacity-60">
          {guardando ? 'Anotando…' : monto ? `Anotar ${pesos(Number(monto.replace(/\./g, '').replace(',', '.')) || 0)}` : 'Anotar en la planilla'}
        </button>
      </div>
    </main>
  )
}
