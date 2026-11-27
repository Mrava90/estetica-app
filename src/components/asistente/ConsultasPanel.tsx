'use client'
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Panel de consultas rápidas (sin IA) que se abre desde la burbuja del calendario.
 * Cada pestaña llama a /api/consultas y muestra el resultado al instante.
 */
import { useEffect, useState } from 'react'
import Link from 'next/link'

type Tab = 'hoy' | 'clienta' | 'libres' | 'senas' | 'mp' | 'ventas' | 'precios' | 'manual'
const TABS: { v: Tab; l: string }[] = [
  { v: 'hoy', l: 'Turnos' }, { v: 'clienta', l: 'Clienta' }, { v: 'libres', l: 'Libres' }, { v: 'senas', l: 'Señas' },
  { v: 'mp', l: 'Cobros MP' }, { v: 'ventas', l: 'Ventas' }, { v: 'precios', l: 'Precios' }, { v: 'manual', l: 'Cómo hago' },
]
const TZ = 'America/Argentina/Buenos_Aires'
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const manana = () => new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: TZ })
const pesos = (n: any) => typeof n === 'number' ? '$' + Math.round(n).toLocaleString('es-AR') : '-'
const ddmm = (f: string) => f ? `${f.slice(8, 10)}/${f.slice(5, 7)}` : ''

async function consultar(tipo: string, p: Record<string, string> = {}) {
  const qs = new URLSearchParams({ tipo, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v)) })
  const r = await fetch('/api/consultas?' + qs)
  const j = await r.json()
  if (!r.ok) throw new Error(j.error || 'Error')
  return j.resultado
}

function useConsulta() {
  const [data, setData] = useState<any>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const correr = async (tipo: string, p?: Record<string, string>) => {
    setCargando(true); setError(null)
    try { setData(await consultar(tipo, p)) } catch (e) { setError((e as Error).message); setData(null) }
    setCargando(false)
  }
  return { data, cargando, error, correr }
}

const input = 'min-w-0 rounded-lg border bg-transparent px-2.5 py-2 text-base outline-none focus:border-fuchsia-600'
const boton = 'shrink-0 rounded-lg bg-fuchsia-600 px-3 py-2 text-sm font-semibold text-white active:bg-fuchsia-700 disabled:opacity-50'
const card = 'rounded-xl border p-2.5 text-sm'

function Estado({ cargando, error, vacio }: { cargando: boolean; error: string | null; vacio?: boolean }) {
  if (cargando) return <p className="text-sm text-muted-foreground">Buscando…</p>
  if (error) return <p className="text-sm text-red-700">⚠️ {error}</p>
  if (vacio) return <p className="text-sm text-muted-foreground">Sin resultados.</p>
  return null
}

// ── pestañas ─────────────────────────────────────────────
function Turnos() {
  const [fecha, setFecha] = useState(hoy()), [prof, setProf] = useState('')
  const c = useConsulta()
  useEffect(() => { void c.correr('turnos_del_dia', { fecha: hoy() }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const lista: any[] = Array.isArray(c.data) ? c.data : []
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <input type="date" value={fecha} onChange={e => setFecha(e.target.value)} className={input} aria-label="Fecha" />
        <input value={prof} onChange={e => setProf(e.target.value)} placeholder="Profesional (opcional)" className={input + ' flex-1'} />
        <button type="button" className={boton} onClick={() => c.correr('turnos_del_dia', { fecha, profesional: prof })}>Ver</button>
      </div>
      <Estado cargando={c.cargando} error={c.error} vacio={!!c.data && !lista.length} />
      {!c.cargando && lista.length > 0 && <p className="text-xs text-muted-foreground">{lista.length} turnos</p>}
      {!c.cargando && lista.map(t => (
        <div key={t.id} className={card}>
          <div className="font-semibold">{t.hora}–{t.hasta} · {t.clienta}</div>
          <div className="text-muted-foreground">{t.servicio} · {t.profesional} · {t.estado}</div>
          <div>{pesos(t.precio)}{t.sena ? ` · seña ${pesos(t.sena)}` : ''}</div>
        </div>
      ))}
    </div>
  )
}

function Clienta() {
  const [nombre, setNombre] = useState('')
  const c = useConsulta()
  const [senas, setSenas] = useState<Record<string, string>>({})
  const lista: any[] = Array.isArray(c.data) ? c.data : []
  async function registrarSena(t: any, clienta: string) {
    if (!confirm(`¿Registrar seña de $15.000 por Mercado Pago en el turno de ${clienta} del ${ddmm(t.fecha)} ${t.hora}?`)) return
    setSenas(s => ({ ...s, [t.id]: 'Guardando…' }))
    try {
      const r = await fetch('/api/asistente/confirmar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: { tipo: 'sena', citaId: t.id, monto: 15000, medio: 'mercadopago', detalle: clienta } }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      setSenas(s => ({ ...s, [t.id]: '✅ Seña registrada' }))
    } catch (e) { setSenas(s => ({ ...s, [t.id]: '⚠️ ' + (e as Error).message })) }
  }
  return (
    <div className="space-y-2">
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void c.correr('buscar_clienta', { nombre }) }}>
        <input value={nombre} onChange={e => setNombre(e.target.value)} placeholder="Nombre y/o apellido" className={input + ' flex-1'} enterKeyHint="search" />
        <button type="submit" className={boton} disabled={nombre.trim().length < 2}>Buscar</button>
      </form>
      <Estado cargando={c.cargando} error={c.error || (c.data?.error ?? null)} vacio={!!c.data && !lista.length && !c.data?.error} />
      {!c.cargando && c.data?.resultado && <p className="text-sm text-muted-foreground">{c.data.resultado}</p>}
      {!c.cargando && lista.map(cl => (
        <div key={cl.clienta} className="space-y-1.5">
          <div className="font-semibold">{cl.clienta}</div>
          {cl.turnos.length === 0 && <p className="text-sm text-muted-foreground">Sin turnos.</p>}
          {cl.turnos.map((t: any) => (
            <div key={t.id} className={card}>
              <div className="font-medium">{ddmm(t.fecha)} {t.hora} · {t.servicio}</div>
              <div className="text-muted-foreground">{t.profesional} · {t.estado} · {pesos(t.precio)}</div>
              <div>Seña: {t.sena}</div>
              {senas[t.id] ? <div className="mt-1 font-medium">{senas[t.id]}</div>
                : t.sena === 'sin seña registrada' && t.estado !== 'cancelada' && t.fecha >= hoy() &&
                  <button type="button" className="mt-1.5 rounded-lg border border-amber-400 px-2.5 py-1.5 text-xs font-medium text-amber-900" onClick={() => registrarSena(t, cl.clienta)}>Registrar seña $15.000 (MP)</button>}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function Libres() {
  const [servicios, setServicios] = useState<string[]>([])
  const [serv, setServ] = useState(''), [fecha, setFecha] = useState(manana()), [prof, setProf] = useState('')
  const c = useConsulta()
  useEffect(() => { consultar('servicios_precios').then((r: any[]) => setServicios(r.map(x => x.servicio))).catch(() => {}) }, [])
  const libres: Record<string, string[]> = c.data?.horarios_libres || {}
  return (
    <div className="space-y-2">
      <select value={serv} onChange={e => setServ(e.target.value)} className={input + ' w-full'} aria-label="Servicio">
        <option value="">Elegí el servicio…</option>
        {servicios.map(s => <option key={s} value={s}>{s}</option>)}
      </select>
      <div className="flex flex-wrap gap-2">
        <input type="date" value={fecha} onChange={e => setFecha(e.target.value)} className={input} aria-label="Fecha" />
        <input value={prof} onChange={e => setProf(e.target.value)} placeholder="Profesional (opcional)" className={input + ' flex-1'} />
        <button type="button" className={boton} disabled={!serv} onClick={() => c.correr('turnos_libres', { servicio: serv, fecha, profesional: prof })}>Ver</button>
      </div>
      <Estado cargando={c.cargando} error={c.error || (c.data?.error ?? null)} vacio={!!c.data && !c.data.error && !Object.keys(libres).length} />
      {!c.cargando && Object.entries(libres).map(([p, hs]) => (
        <div key={p} className={card}>
          <div className="mb-1 font-semibold">{p}</div>
          {hs.length ? <div className="flex flex-wrap gap-1.5">{hs.map(h => <span key={h} className="rounded-md bg-muted px-2 py-0.5">{h}</span>)}</div> : <span className="text-muted-foreground">Sin lugar</span>}
        </div>
      ))}
    </div>
  )
}

function Senas() {
  const c = useConsulta()
  useEffect(() => { void c.correr('senas_pendientes') }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const lista: any[] = Array.isArray(c.data) ? c.data : []
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">Turnos de diciembre sin seña definida (ni pagada ni “No se cobra”). Para registrarla, buscá la clienta en “Clienta”.</p>
      <Estado cargando={c.cargando} error={c.error} vacio={!!c.data && !lista.length} />
      {!c.cargando && lista.length > 0 && <p className="text-xs text-muted-foreground">{lista.length} turnos</p>}
      {!c.cargando && lista.map(t => (
        <div key={t.id} className={card}><span className="font-medium">{ddmm(t.fecha)} {t.hora}</span> · {t.clienta} · {t.servicio} · {t.profesional}</div>
      ))}
    </div>
  )
}

function CobrosMP() {
  const [desde, setDesde] = useState(hoy()), [hasta, setHasta] = useState(hoy()), [monto, setMonto] = useState('')
  const c = useConsulta()
  const lista: any[] = c.data?.cobros || []
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <input type="date" value={desde} onChange={e => setDesde(e.target.value)} className={input} aria-label="Desde" />
        <input type="date" value={hasta} onChange={e => setHasta(e.target.value)} className={input} aria-label="Hasta" />
        <input inputMode="numeric" value={monto} onChange={e => setMonto(e.target.value.replace(/\D/g, ''))} placeholder="Monto exacto (opcional)" className={input + ' flex-1'} />
        <button type="button" className={boton} onClick={() => c.correr('cobros_mercadopago', { desde, hasta, monto })}>Ver</button>
      </div>
      <Estado cargando={c.cargando} error={c.error} vacio={!!c.data && !lista.length} />
      {!c.cargando && c.data && lista.length > 0 && <p className="text-sm font-medium">{c.data.cantidad} cobros · total {pesos(c.data.total)}</p>}
      {!c.cargando && lista.map((x, i) => (
        <div key={i} className={card}><span className="font-medium">{ddmm(x.dia)} {x.hora}</span> · {pesos(x.monto)} · {x.tipo}{x.descripcion ? ` · ${x.descripcion}` : ''}</div>
      ))}
      {!c.cargando && c.data && <p className="text-xs text-muted-foreground">Mercado Pago no informa quién paga: se identifica por monto, día y hora.</p>}
    </div>
  )
}

function Ventas() {
  const [desde, setDesde] = useState(hoy()), [hasta, setHasta] = useState(hoy()), [clienta, setClienta] = useState('')
  const c = useConsulta()
  const d = c.data
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <input type="date" value={desde} onChange={e => setDesde(e.target.value)} className={input} aria-label="Desde" />
        <input type="date" value={hasta} onChange={e => setHasta(e.target.value)} className={input} aria-label="Hasta" />
        <input value={clienta} onChange={e => setClienta(e.target.value)} placeholder="Clienta (opcional)" className={input + ' flex-1'} />
        <button type="button" className={boton} onClick={() => c.correr('ventas_planilla', { desde, hasta, clienta })}>Ver</button>
      </div>
      <Estado cargando={c.cargando} error={c.error || (d?.error ?? null)} />
      {!c.cargando && d && !d.error && (
        <>
          <div className={card}>
            <div className="font-semibold">{d.servicios} servicios · {pesos(d.total)}</div>
            {Object.entries(d.por_medio || {}).map(([m, v]) => <div key={m}>{m}: {pesos(v)}</div>)}
          </div>
          {Array.isArray(d.detalle) ? d.detalle.map((f: any, i: number) => (
            <div key={i} className={card}>{ddmm(f.fecha)} · {f.clienta} · {f.servicio} · {pesos(f.cobrado)} · {f.medio || 's/medio'} · {f.profesional}</div>
          )) : <p className="text-xs text-muted-foreground">{d.detalle}</p>}
        </>
      )}
    </div>
  )
}

function Precios() {
  const [filtro, setFiltro] = useState('')
  const c = useConsulta()
  useEffect(() => { void c.correr('servicios_precios') }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const lista: any[] = (Array.isArray(c.data) ? c.data : []).filter((s: any) => s.servicio.toLowerCase().includes(filtro.toLowerCase()))
  return (
    <div className="space-y-2">
      <input value={filtro} onChange={e => setFiltro(e.target.value)} placeholder="Buscar servicio…" className={input + ' w-full'} />
      <Estado cargando={c.cargando} error={c.error} />
      {!c.cargando && lista.map(s => (
        <div key={s.servicio} className={card + ' flex justify-between gap-2'}>
          <span className="min-w-0 break-words">{s.servicio} <span className="text-muted-foreground">({s.minutos} min)</span></span>
          <span className="shrink-0 text-right">{pesos(s.efectivo)} efvo<br /><span className="text-muted-foreground">{pesos(s.lista_mp)} lista</span></span>
        </div>
      ))}
    </div>
  )
}

/** Muestra una sección del manual (markdown simple: títulos, listas numeradas, negritas). */
function Markdown({ texto }: { texto: string }) {
  return (
    <div className="space-y-1 text-sm">
      {texto.split('\n').map((l, i) => {
        const html = l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>')
        if (/^###\s/.test(l)) return <div key={i} className="pt-1 font-semibold text-fuchsia-700" dangerouslySetInnerHTML={{ __html: html.replace(/^###\s/, '') }} />
        if (!l.trim()) return null
        return <div key={i} className={/^\s*(\d+\.|-)\s/.test(l) ? 'pl-2' : ''} dangerouslySetInnerHTML={{ __html: html }} />
      })}
    </div>
  )
}

function Manual() {
  const [tema, setTema] = useState('')
  const c = useConsulta()
  useEffect(() => { void c.correr('consultar_manual', { tema: '' }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const d = c.data
  return (
    <div className="space-y-2">
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void c.correr('consultar_manual', { tema }) }}>
        <input value={tema} onChange={e => setTema(e.target.value)} placeholder="¿Qué querés hacer? (ej: cancelar turno)" className={input + ' flex-1'} enterKeyHint="search" />
        <button type="submit" className={boton}>Buscar</button>
      </form>
      <Estado cargando={c.cargando} error={c.error} />
      {!c.cargando && d && Array.isArray(d.secciones) && d.secciones.map((s: string, i: number) => <div key={i} className={card}><Markdown texto={s} /></div>)}
      {!c.cargando && d && !Array.isArray(d.secciones) && tema && <p className="text-sm text-muted-foreground">{d.secciones}</p>}
      {!c.cargando && d?.temas && (
        <div>
          <p className="mb-1 text-xs text-muted-foreground">Temas del manual:</p>
          <div className="flex flex-wrap gap-1.5">
            {d.temas.map((t: string) => (
              <button key={t} type="button" onClick={() => { setTema(t); void c.correr('consultar_manual', { tema: t }) }} className="rounded-full border px-2.5 py-1 text-xs active:bg-muted">{t}</button>
            ))}
          </div>
        </div>
      )}
      {!c.cargando && d?.no_disponible && (
        <details className={card}>
          <summary className="cursor-pointer font-medium">Lo que la app todavía no permite</summary>
          <div className="mt-2"><Markdown texto={String(d.no_disponible).replace(/^##[^\n]*\n/, '')} /></div>
        </details>
      )}
    </div>
  )
}

export function ConsultasPanel() {
  const [tab, setTab] = useState<Tab>('hoy')
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid grid-cols-5 gap-1.5 border-b p-2">
        {TABS.map(t => (
          <button key={t.v} type="button" onClick={() => setTab(t.v)}
            className={`rounded-full border px-1 py-1.5 text-center text-xs leading-tight ${tab === t.v ? 'border-fuchsia-600 bg-fuchsia-600 text-white' : ''}`}>{t.l}</button>
        ))}
        <Link href="/gasto" className="rounded-full border px-1 py-1.5 text-center text-xs leading-tight">+ Gasto</Link>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        {tab === 'hoy' && <Turnos />}
        {tab === 'clienta' && <Clienta />}
        {tab === 'libres' && <Libres />}
        {tab === 'senas' && <Senas />}
        {tab === 'mp' && <CobrosMP />}
        {tab === 'ventas' && <Ventas />}
        {tab === 'precios' && <Precios />}
        {tab === 'manual' && <Manual />}
      </div>
    </div>
  )
}
