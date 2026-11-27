/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Asistente interno (chat) del local (usuario kwballester) — con Gemini (plan gratuito de Google AI Studio).
 *
 * Gemini NUNCA entra solo a los datos: decide qué consulta hacer y esta app la ejecuta
 * con nuestro código, devolviéndole solo el resultado. Reglas de privacidad:
 *  - nunca se mandan teléfonos, DNI ni mails (el plan gratuito puede usar lo que recibe);
 *  - no hay consultas de comisiones de las profesionales ni de gastos de casa;
 *  - escribir algo (gasto, seña) es solo una PROPUESTA: la confirma una persona en la pantalla.
 *
 * Variables: GEMINI_API_KEY (obligatoria), GEMINI_MODEL (opcional).
 */
import { createAdminClient } from '@/lib/supabase/admin'
import { traerPagos } from '@/lib/mercadopago'
import { consultaSenasPendientes, SENA_MONTO } from '@/lib/senas'
import { GoogleAuth } from 'google-auth-library'
import { MANUAL } from '@/lib/asistente-manual'

const TZ = 'America/Argentina/Buenos_Aires'
const MODELO = process.env.GEMINI_MODEL || 'gemini-3.8-flash' // el 2.5 ya no se habilita a cuentas nuevas (27/11/2026)
const AGENDA_ID = process.env.GOOGLE_SPREADSHEET_AGENDA_ID || '1ope2NNzKTwp43CT8p5dW4MXGD4KUPZVBXJnwfnBTYt4'
const MAX_VUELTAS = 6
let usarThinkingBajo = true // se apaga sola si el modelo no acepta thinkingLevel


const hoyAR = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const diaAR = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ })
const horaAR = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const ymd = (s: any) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : null
const norm = (s: any) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim()
const isoDeSerial = (n: number) => new Date(Date.UTC(1899, 11, 30) + n * 864e5).toISOString().slice(0, 10)
const sumarDias = (f: string, d: number) => new Date(Date.parse(f + 'T12:00:00Z') + d * 864e5).toISOString().slice(0, 10)
/** Inicio y fin (exclusivo) de un día AR en UTC. */
const rangoUTC = (desde: string, hasta: string) => ({ ini: `${desde}T03:00:00Z`, fin: `${sumarDias(hasta, 1)}T03:00:00Z` })

export type Accion =
  | { tipo: 'gasto'; bloque: 'local' | 'adelanto'; desc: string; monto: number; medio: string; fecha: string }
  | { tipo: 'sena'; citaId: string; monto: number; medio: string; detalle: string }

// ── consultas (herramientas) ─────────────────────────────
type Params = Record<string, any>
const sb = () => createAdminClient()

async function buscarClienta(p: Params) {
  const q = norm(p.nombre)
  if (q.length < 2) return { error: 'Escribí al menos 2 letras del nombre' }
  const partes = q.replace(/[^a-z0-9ñ ]/g, ' ').split(/\s+/).filter(Boolean) // solo letras: va dentro de un filtro de la base
  if (!partes.length) return { error: 'Nombre inválido' }
  const { data } = await sb().from('clientes').select('id, nombre, apellido').or(`nombre.ilike.%${partes[0]}%,apellido.ilike.%${partes[0]}%`).limit(60)
  const cand = (data || []).filter(c => partes.every(w => norm(`${c.nombre} ${c.apellido || ''}`).includes(w))).slice(0, 5)
  const out = []
  for (const c of cand) {
    const { data: citas } = await sb().from('citas')
      .select('id, fecha_inicio, status, precio_cobrado, metodo_pago, sena_monto, sena_medio, sena_fecha, servicios(nombre), profesionales(nombre)')
      .eq('cliente_id', c.id).order('fecha_inicio', { ascending: false }).limit(6)
    out.push({
      clienta: `${c.nombre} ${c.apellido || ''}`.trim(),
      turnos: (citas || []).map((t: any) => ({
        id: t.id, fecha: diaAR(t.fecha_inicio), hora: horaAR(t.fecha_inicio), servicio: t.servicios?.nombre, profesional: t.profesionales?.nombre,
        estado: t.status, precio: t.precio_cobrado, medio: t.metodo_pago,
        sena: t.sena_monto ? `pagó ${t.sena_monto} por ${t.sena_medio} el ${t.sena_fecha}` : t.sena_medio === 'no_cobra' ? 'no se cobra seña' : 'sin seña registrada',
      })),
    })
  }
  return out.length ? out : { resultado: 'No encontré clientas con ese nombre' }
}

async function turnosDelDia(p: Params) {
  const f = ymd(p.fecha) || hoyAR()
  const { ini, fin } = rangoUTC(f, f)
  const { data } = await sb().from('citas')
    .select('id, fecha_inicio, fecha_fin, status, precio_cobrado, sena_monto, clientes(nombre, apellido), servicios(nombre), profesionales(nombre)')
    .gte('fecha_inicio', ini).lt('fecha_inicio', fin).neq('status', 'cancelada').order('fecha_inicio')
  const filtro = norm(p.profesional)
  return (data || []).filter((t: any) => !filtro || norm(t.profesionales?.nombre).includes(filtro)).map((t: any) => ({
    id: t.id, hora: horaAR(t.fecha_inicio), hasta: horaAR(t.fecha_fin), clienta: `${t.clientes?.nombre || ''} ${t.clientes?.apellido || ''}`.trim() || 'sin clienta',
    servicio: t.servicios?.nombre, profesional: t.profesionales?.nombre, estado: t.status, precio: t.precio_cobrado, sena: t.sena_monto || 0,
  }))
}

async function turnosLibres(p: Params, origen: string) {
  const f = ymd(p.fecha); if (!f) return { error: 'Falta la fecha (YYYY-MM-DD)' }
  const { data: servs } = await sb().from('servicios').select('id, nombre, duracion_minutos').eq('activo', true)
  const s = (servs || []).find(x => norm(x.nombre) === norm(p.servicio)) || (servs || []).find(x => norm(x.nombre).includes(norm(p.servicio)))
  if (!s) return { error: 'No encontré ese servicio', servicios: (servs || []).map(x => x.nombre) }
  const { data: profs } = await sb().from('profesionales').select('id, nombre').eq('activo', true)
  const r = await fetch(`${origen}/api/reservar/disponibilidad?servicioId=${s.id}&fecha=${f}`)
  if (!r.ok) return { error: 'No se pudo calcular la disponibilidad' }
  const j = await r.json()
  const filtro = norm(p.profesional)
  const out: Record<string, string[]> = {}
  for (const [pid, slots] of Object.entries(j.slots || {}) as [string, any[]][]) {
    const nombre = (profs || []).find(x => x.id === pid)?.nombre || pid
    if (filtro && !norm(nombre).includes(filtro)) continue
    out[nombre] = slots.map(x => horaAR(x.inicio))
  }
  return { servicio: s.nombre, fecha: f, horarios_libres: out }
}

async function senasPendientes() {
  const { data } = await consultaSenasPendientes(sb())
  return (data || []).map((t: any) => ({
    id: t.id, fecha: diaAR(t.fecha_inicio), hora: horaAR(t.fecha_inicio),
    clienta: `${t.clientes?.nombre || ''} ${t.clientes?.apellido || ''}`.trim(), servicio: t.servicios?.nombre, profesional: t.profesionales?.nombre,
  }))
}

async function cobrosMP(p: Params) {
  const desde = ymd(p.desde) || hoyAR(), hasta = ymd(p.hasta) || desde
  const pagos = (await traerPagos(`${desde}T00:00:00.000-03:00`, `${hasta}T23:59:59.999-03:00`))
  const monto = Number(p.monto) || null
  const lista = pagos.filter(x => !monto || Math.abs(x.monto - monto) < 1)
  return {
    desde, hasta, cantidad: lista.length, total: Math.round(lista.reduce((s, x) => s + x.monto, 0)),
    cobros: lista.slice(0, 60).map(x => ({ dia: x.diaAR, hora: horaAR(x.fecha), monto: x.monto, tipo: x.tipo, descripcion: x.descripcion || '' })),
    nota: 'Mercado Pago no informa el nombre de quien paga: se identifica por monto, día y hora.',
  }
}

async function serviciosPrecios() {
  const { data } = await sb().from('servicios').select('nombre, duracion_minutos, precio_efectivo, precio_mercadopago').eq('activo', true).order('nombre')
  return (data || []).map(s => ({ servicio: s.nombre, minutos: s.duracion_minutos, efectivo: s.precio_efectivo, lista_mp: s.precio_mercadopago }))
}

/** Ventas cargadas en la planilla (KW + SSR). Sin comisiones. */
async function ventasPlanilla(p: Params) {
  const desde = ymd(p.desde) || hoyAR(), hasta = ymd(p.hasta) || desde
  const auth = new GoogleAuth({ credentials: { client_email: process.env.GOOGLE_CLIENT_EMAIL, private_key: process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n') }, scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'] })
  const tk = (await (await auth.getClient()).getAccessToken()).token
  const filtro = norm(p.clienta)
  const filas: any[] = []
  for (const hoja of ['KW', 'SSR']) {
    const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${AGENDA_ID}/values/${encodeURIComponent(`'${hoja}'!A:G`)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`, { headers: { Authorization: 'Bearer ' + tk } })
    if (!r.ok) return { error: 'No se pudo leer la planilla' }
    let cur: string | null = null
    for (const row of ((await r.json()).values || []).slice(1)) {
      if (typeof row[0] === 'number') cur = isoDeSerial(row[0])
      if (!cur || cur < desde || cur > hasta) continue
      const entrada = typeof row[4] === 'number' ? row[4] : 0
      if (!String(row[1] || '').trim() && !entrada) continue
      if (filtro && !norm(row[1]).includes(filtro)) continue
      filas.push({ hoja, fecha: cur, clienta: String(row[1] || '').trim(), servicio: String(row[2] || '').trim(), cobrado: entrada, medio: String(row[5] || '').trim(), profesional: String(row[6] || '').trim() })
    }
  }
  const porMedio: Record<string, number> = {}
  for (const f of filas) porMedio[f.medio || 'sin medio'] = (porMedio[f.medio || 'sin medio'] || 0) + f.cobrado
  return { desde, hasta, servicios: filas.length, total: filas.reduce((s, f) => s + f.cobrado, 0), por_medio: porMedio, detalle: filtro || filas.length <= 40 ? filas : 'Son muchas filas: pedí con nombre de clienta para ver el detalle' }
}

/** Busca en el manual de uso las secciones que mejor coinciden con el tema (para "¿cómo hago…?"). */
function consultarManual(p: Params) {
  const sinRefs = (b: string) => b.replace(/<!--[\s\S]*?-->/g, '').trim()
  const secciones = MANUAL.split(/\n(?=### )/).map(b => b.trim()).filter(b => b.startsWith('### '))
  const palabras = norm(p.tema).replace(/[^a-z0-9ñ ]/g, ' ').split(/\s+/).filter(w => w.length > 2)
  const puntaje = (b: string) => { const t = norm(b), tit = norm(b.split('\n')[0]); return palabras.reduce((s, w) => s + (tit.includes(w) ? 3 : 0) + (t.includes(w) ? 1 : 0), 0) }
  const mejores = secciones.map(b => ({ b, n: puntaje(b) })).filter(x => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 3).map(x => sinRefs(x.b))
  const bloqueNo = MANUAL.split(/\n(?=## )/).find(b => /^## No disponible/i.test(b.trim()))
  return { secciones: mejores.length ? mejores : 'No encontré ese tema en el manual', temas: secciones.map(b => b.split('\n')[0].replace(/^### /, '')), no_disponible: bloqueNo ? sinRefs(bloqueNo) : '' }
}

// ── definición para Gemini ───────────────────────────────
const S = (description: string) => ({ type: 'STRING', description })
const N = (description: string) => ({ type: 'NUMBER', description })
const obj = (properties: Record<string, any>, required: string[] = []) => ({ type: 'OBJECT', properties, required })
const HERRAMIENTAS = [
  { name: 'buscar_clienta', description: 'Busca una clienta por nombre y/o apellido y devuelve sus últimos turnos, con precio y si pagó seña.', parameters: obj({ nombre: S('Nombre y/o apellido') }, ['nombre']) },
  { name: 'turnos_del_dia', description: 'Turnos de un día (todas las profesionales o una).', parameters: obj({ fecha: S('YYYY-MM-DD; por defecto hoy'), profesional: S('Opcional: nombre de la profesional') }) },
  { name: 'turnos_libres', description: 'Horarios libres para reservar un servicio en una fecha.', parameters: obj({ servicio: S('Nombre del servicio'), fecha: S('YYYY-MM-DD'), profesional: S('Opcional') }, ['servicio', 'fecha']) },
  { name: 'senas_pendientes', description: 'Turnos de diciembre que todavía no tienen la seña definida (ni pagada ni marcada como "no se cobra").', parameters: obj({}) },
  { name: 'cobros_mercadopago', description: 'Cobros que entraron a Mercado Pago en un rango de días. Sirve para saber si entró una seña o un pago (se busca por monto, día y hora).', parameters: obj({ desde: S('YYYY-MM-DD'), hasta: S('YYYY-MM-DD'), monto: N('Opcional: monto exacto a buscar') }) },
  { name: 'ventas_planilla', description: 'Ventas cargadas en la planilla (KW + SSR) en un rango de días: total, por medio de pago y detalle. Opcional filtrar por clienta.', parameters: obj({ desde: S('YYYY-MM-DD'), hasta: S('YYYY-MM-DD'), clienta: S('Opcional') }) },
  { name: 'servicios_precios', description: 'Lista de servicios activos con duración y precios (efectivo y lista/Mercado Pago).', parameters: obj({}) },
  { name: 'consultar_manual', description: 'Manual de uso de la app (calendario y Caja Diaria): cómo crear, editar, mover, cancelar o cobrar un turno, señas, bloqueos, movimientos de caja, etc. Usalo para toda pregunta de "cómo hago…" o "dónde está…".', parameters: obj({ tema: S('Qué quiere hacer, en pocas palabras (ej: "cancelar turno", "anotar gasto en caja")') }, ['tema']) },
  { name: 'proponer_gasto', description: 'Prepara un gasto del LOCAL o un ADELANTO para anotar en la planilla. NO lo anota: aparece un botón para que la persona confirme.', parameters: obj({ bloque: S('"local" o "adelanto"'), desc: S('Qué fue (para adelanto: nombre de la profesional)'), monto: N('Monto en pesos'), medio: S('"MercadoPago" o "Efectivo"'), fecha: S('YYYY-MM-DD; por defecto hoy') }, ['bloque', 'desc', 'monto', 'medio']) },
  { name: 'proponer_sena', description: 'Prepara el registro de una seña pagada en un turno (usar el id del turno que devolvió otra consulta). NO la registra: la persona confirma con un botón.', parameters: obj({ turno_id: S('id del turno'), monto: N(`Monto de la seña; habitual ${SENA_MONTO}`), medio: S('"mercadopago" o "efectivo"') }, ['turno_id', 'monto', 'medio']) },
]

const SISTEMA = () => `Sos el asistente interno de Ka Wirth Villa Ballester (salón de uñas, pestañas y estética). Hablás con el personal del local. Respondé en español rioplatense, corto y claro, como en un WhatsApp de trabajo.
Hoy es ${hoyAR()} (hora Argentina).
Reglas:
- Usá SIEMPRE las consultas para responder sobre turnos, clientas, cobros, ventas, precios o señas. Nunca inventes datos ni montos; si una consulta no trae lo que se pide, decilo.
- No tenés acceso a comisiones de las profesionales, gastos de casa, teléfonos, DNI ni mails. Si te los piden, decí que eso no está en el asistente.
- Para anotar un gasto o registrar una seña usá proponer_gasto / proponer_sena: eso NO escribe nada, aparece un botón y la persona confirma. Decí "te dejo el botón para confirmar".
- Señas: el monto habitual es $${SENA_MONTO}; el día del servicio se descuenta del precio. Mercado Pago no informa el nombre de quien paga: para saber si una clienta pagó, buscá cobros por monto y fecha y aclaralo.
- Para preguntas de cómo usar la app ("¿cómo anoto…?", "¿cómo cancelo…?", "¿dónde…?") usá consultar_manual y explicá los pasos numerados con los nombres de botones tal cual. Si el manual no lo cubre o figura en "No disponible", decilo: nunca inventes botones ni pasos.
- Los porcentajes más altos en feriados y los descuentos sobre precio de lista son normales.
- Montos con $ y punto de miles (ej: $15.000). Fechas como dd/mm.`

// ── bucle con Gemini ─────────────────────────────────────
export type Mensaje = { rol: 'user' | 'model'; texto: string }

export async function preguntar(historial: Mensaje[], origen: string): Promise<{ texto: string; acciones: Accion[]; consultas: string[] }> {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new Error('Falta configurar GEMINI_API_KEY')
  const contents: any[] = historial.slice(-12).map(m => ({ role: m.rol, parts: [{ text: m.texto.slice(0, 2000) }] }))
  const acciones: Accion[] = [], consultas: string[] = []

  const t0 = Date.now()
  for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
    // Pensar poco: son consultas simples y el plan gratuito con razonamiento largo pasaba el minuto
    const pedir = (conThinking: boolean) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODELO}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      signal: AbortSignal.timeout(40_000),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SISTEMA() }] }, contents, tools: [{ functionDeclarations: HERRAMIENTAS }],
        generationConfig: { temperature: 0.2, ...(conThinking ? { thinkingConfig: { thinkingLevel: 'low' } } : {}) },
      }),
    })
    const tv = Date.now()
    let r: Response
    try {
      r = await pedir(usarThinkingBajo)
      // Plan gratuito: a veces responde 503 "high demand". Reintentar un par de veces antes de rendirse.
      for (let k = 0; (r.status === 503 || r.status === 500) && k < 3; k++) {
        await new Promise(res => setTimeout(res, 1500 * (k + 1)))
        r = await pedir(usarThinkingBajo)
      }
      if (r.status === 503 || r.status === 500) throw new Error('Gemini (plan gratuito) está saturado en este momento. Probá de nuevo en un minuto.')
      if (r.status === 400 && usarThinkingBajo) {
        const txt = await r.text()
        if (/thinking/i.test(txt)) { usarThinkingBajo = false; r = await pedir(false) } // el modelo no acepta el ajuste: seguir sin él
        else throw new Error(`Gemini 400: ${txt.slice(0, 200)}`)
      }
    } catch (e) {
      if ((e as Error).name === 'TimeoutError') throw new Error('Gemini tardó demasiado en responder. Probá de nuevo o con una pregunta más corta.')
      throw e
    }
    console.log('[asistente] vuelta', vuelta, 'gemini', Date.now() - tv, 'ms', 'total', Date.now() - t0, 'ms')
    if (r.status === 429) throw new Error('Se alcanzó el límite gratuito de Gemini por ahora. Probá en un rato.')
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 200)}`)
    const j = await r.json()
    const content = j.candidates?.[0]?.content
    if (!content?.parts?.length) return { texto: 'No pude responder eso, probá con otras palabras.', acciones, consultas }
    contents.push(content) // tal cual (incluye firmas internas del modelo)
    const llamadas = content.parts.filter((x: any) => x.functionCall)
    if (!llamadas.length) return { texto: content.parts.map((x: any) => x.text || '').join('').trim(), acciones, consultas }

    const respuestas = []
    for (const { functionCall: fc } of llamadas) {
      consultas.push(fc.name)
      let res: any
      const tc = Date.now()
      try { res = await ejecutar(fc.name, fc.args || {}, origen, acciones) } catch (e) { res = { error: (e as Error).message } }
      console.log('[asistente] consulta', fc.name, Date.now() - tc, 'ms')
      respuestas.push({ functionResponse: { name: fc.name, response: { resultado: res } } })
    }
    contents.push({ role: 'user', parts: respuestas })
  }
  return { texto: 'La consulta se hizo muy larga, probá preguntar algo más concreto.', acciones, consultas }
}

export async function ejecutar(nombre: string, p: Params, origen: string, acciones: Accion[]) {
  switch (nombre) {
    case 'buscar_clienta': return buscarClienta(p)
    case 'turnos_del_dia': return turnosDelDia(p)
    case 'turnos_libres': return turnosLibres(p, origen)
    case 'senas_pendientes': return senasPendientes()
    case 'cobros_mercadopago': return cobrosMP(p)
    case 'ventas_planilla': return ventasPlanilla(p)
    case 'servicios_precios': return serviciosPrecios()
    case 'consultar_manual': return consultarManual(p)
    case 'proponer_gasto': {
      const bloque = norm(p.bloque) === 'adelanto' ? 'adelanto' : 'local'
      const medio = /efect/i.test(p.medio) ? 'Efectivo' : 'MercadoPago'
      const monto = Number(p.monto)
      if (!(monto > 0) || !String(p.desc || '').trim()) return { error: 'Falta el monto o la descripción' }
      acciones.push({ tipo: 'gasto', bloque, desc: String(p.desc).trim(), monto, medio, fecha: ymd(p.fecha) || hoyAR() })
      return { ok: 'Se muestra el botón para confirmar. Todavía NO está anotado.' }
    }
    case 'proponer_sena': {
      const { data: t } = await sb().from('citas').select('id, fecha_inicio, sena_monto, clientes(nombre, apellido), servicios(nombre)').eq('id', p.turno_id).maybeSingle()
      if (!t) return { error: 'No encontré ese turno' }
      if ((t as any).sena_monto) return { error: `Ese turno ya tiene seña registrada (${(t as any).sena_monto})` }
      const monto = Number(p.monto) || SENA_MONTO
      const medio = /efect/i.test(p.medio) ? 'efectivo' : 'mercadopago'
      const c: any = (t as any).clientes, s: any = (t as any).servicios
      acciones.push({ tipo: 'sena', citaId: t.id, monto, medio, detalle: `${c?.nombre || ''} ${c?.apellido || ''} · ${s?.nombre || ''} · ${diaAR(t.fecha_inicio)} ${horaAR(t.fecha_inicio)}`.trim() })
      return { ok: 'Se muestra el botón para confirmar. Todavía NO está registrada.' }
    }
    default: return { error: 'Consulta desconocida' }
  }
}

/** Ejecuta una acción que la persona confirmó en pantalla. */
export async function confirmarAccion(a: Accion, quien: string) {
  if (a.tipo === 'gasto') {
    if (!['local', 'adelanto'].includes(a.bloque)) throw new Error('Bloque inválido')
    const { anotarGasto } = await import('@/lib/gasto-rapido')
    return anotarGasto({ bloque: a.bloque, desc: a.desc, monto: a.monto, medio: a.medio, fecha: a.fecha, quien })
  }
  if (a.tipo === 'sena') {
    if (!(a.monto > 0) || !['mercadopago', 'efectivo'].includes(a.medio)) throw new Error('Datos de seña inválidos')
    const { data: t } = await sb().from('citas').select('id, sena_monto').eq('id', a.citaId).maybeSingle()
    if (!t) throw new Error('No encontré el turno')
    if (t.sena_monto) throw new Error('Ese turno ya tiene seña')
    const { error } = await sb().from('citas').update({ sena_monto: a.monto, sena_medio: a.medio, sena_fecha: hoyAR(), updated_at: new Date().toISOString() }).eq('id', a.citaId)
    if (error) throw new Error(error.message)
    console.log('[asistente] seña', quien, a.citaId, a.monto, a.medio)
    return { ok: true }
  }
  throw new Error('Acción desconocida')
}
