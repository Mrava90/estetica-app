'use client'
/**
 * Gasto rápido — pensada para el celular (acceso directo en la pantalla de inicio).
 * Anota directo en la pestaña Gastos de la Nueva Agenda. Muestra las salidas de
 * Mercado Pago que todavía no están anotadas: tocás una y solo falta decir qué fue.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'

type Bloque = 'casa' | 'local' | 'adelanto'
type Medio = 'MercadoPago' | 'Efectivo'
type Gasto = { bloque: Bloque; fila: number; fecha: string; desc: string; monto: number; medio: string }
type Salida = { id: string; fecha: string; hora: string; monto: number; desc: string }

const EMAIL_SILVINA = 'silvina@estetica.local'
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
          className={`flex-1 rounded-xl border py-3 text-base font-medium transition ${valor === o.v ? 'border-fuchsia-600 bg-fuchsia-600 text-white' : 'bg-background text-foreground'}`}>
          {o.l}
        </button>
      ))}
    </div>
  )
}

export default function GastoRapidoPage() {
  const [monto, setMonto] = useState('')
  const [desc, setDesc] = useState('')
  const [bloque, setBloque] = useState<Bloque>('local')
  const [medio, setMedio] = useState<Medio>('MercadoPago')
  const [fecha, setFecha] = useState(hoy())
  const [guardando, setGuardando] = useState(false)
  const [ultimos, setUltimos] = useState<Gasto[]>([])
  const [salidas, setSalidas] = useState<Salida[]>([])
  const [cargando, setCargando] = useState(true)
  const [ocultas, setOcultas] = useState<string[]>([])
  const descRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    createClient().auth.getUser().then(({ data }) => { if (data.user?.email === EMAIL_SILVINA) setBloque('casa') })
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
      setMonto(''); setDesc(''); setFecha(hoy())
      void cargar()
    } catch (e) { toast.error('No se anotó: ' + (e as Error).message) }
    setGuardando(false)
  }

  const visibles = salidas.filter(s => !ocultas.includes(s.id))

  return (
    <main className="mx-auto max-w-md px-4 pb-16 pt-5">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-bold text-fuchsia-700">Anotar gasto</h1>
        <Link href="/caja" className="text-sm text-muted-foreground underline">Ir a la app</Link>
      </div>

      <div className="space-y-4 rounded-2xl border bg-card p-4 shadow-sm">
        <div>
          <label className="mb-1 block text-sm text-muted-foreground">Monto</label>
          <div className="flex items-center rounded-xl border px-3">
            <span className="text-2xl text-muted-foreground">$</span>
            <input inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value.replace(/[^\d.,]/g, ''))} placeholder="0"
              className="w-full bg-transparent px-2 py-3 text-3xl font-semibold outline-none" aria-label="Monto" />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-sm text-muted-foreground">¿Qué fue?</label>
          <input ref={descRef} value={desc} onChange={e => setDesc(e.target.value)} placeholder="Ej: supermercado, particular Sofi…" maxLength={120}
            className="w-full rounded-xl border bg-transparent px-3 py-3 text-lg outline-none" aria-label="Descripción"
            onKeyDown={e => { if (e.key === 'Enter') void anotar() }} />
        </div>
        <Chips opciones={BLOQUES} valor={bloque} onChange={setBloque} />
        <Chips opciones={[{ v: 'MercadoPago' as Medio, l: 'Mercado Pago' }, { v: 'Efectivo' as Medio, l: 'Efectivo' }]} valor={medio} onChange={setMedio} />
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Fecha:</span>
          <button type="button" onClick={() => setFecha(hoy())} className={`rounded-full border px-3 py-1 ${fecha === hoy() ? 'border-fuchsia-600 text-fuchsia-700' : ''}`}>Hoy</button>
          <button type="button" onClick={() => setFecha(ayer())} className={`rounded-full border px-3 py-1 ${fecha === ayer() ? 'border-fuchsia-600 text-fuchsia-700' : ''}`}>Ayer</button>
          <input type="date" value={fecha} max={hoy()} onChange={e => e.target.value && setFecha(e.target.value)} className="rounded-md border bg-transparent px-2 py-1" aria-label="Otra fecha" />
        </div>
        <button type="button" onClick={anotar} disabled={guardando}
          className="w-full rounded-xl bg-fuchsia-600 py-4 text-lg font-semibold text-white disabled:opacity-60">
          {guardando ? 'Anotando…' : 'Anotar en la planilla'}
        </button>
      </div>

      <section className="mt-6">
        <h2 className="mb-2 text-base font-semibold">Salidas de Mercado Pago sin anotar</h2>
        {cargando ? <p className="text-sm text-muted-foreground">Buscando…</p>
          : visibles.length === 0 ? <p className="text-sm text-muted-foreground">✅ Todo anotado (últimos 10 días). Las transferencias por CBU no aparecen acá: esas anotalas igual.</p>
          : <ul className="space-y-2">
            {visibles.map(s => (
              <li key={s.id} className="flex items-center gap-2 rounded-xl border p-3">
                <button type="button" onClick={() => usarSalida(s)} className="flex-1 text-left">
                  <div className="font-semibold">{pesos(s.monto)} <span className="text-sm font-normal text-muted-foreground">· {ddmm(s.fecha)} {s.hora}</span></div>
                  <div className="text-sm text-muted-foreground">{s.desc || 'Transferencia'} — tocá para anotarla</div>
                </button>
                <button type="button" onClick={() => ocultar(s.id)} className="text-xs text-muted-foreground underline" title="Pago de comisión, pase a la reserva, etc.">No es gasto</button>
              </li>
            ))}
          </ul>}
      </section>

      <section className="mt-6">
        <h2 className="mb-2 text-base font-semibold">Últimos anotados</h2>
        <ul className="divide-y rounded-xl border text-sm">
          {ultimos.map(g => (
            <li key={g.bloque + g.fila} className="flex justify-between gap-2 px-3 py-2">
              <span>{ddmm(g.fecha)} · {g.desc} <span className="text-muted-foreground">({BLOQUES.find(b => b.v === g.bloque)?.l}, {g.medio || 's/medio'})</span></span>
              <span className="font-medium">{pesos(g.monto)}</span>
            </li>
          ))}
          {!cargando && ultimos.length === 0 && <li className="px-3 py-2 text-muted-foreground">Sin datos</li>}
        </ul>
      </section>
    </main>
  )
}
