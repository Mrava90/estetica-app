/**
 * Gasto rápido: anota un gasto DIRECTO en la pestaña "Gastos" de la Nueva Agenda,
 * en el bloque que corresponde, en la primera fila libre debajo del último cargado.
 *
 *   LOCAL     A-D  (fecha, descripción, monto, medio)
 *   ADELANTO  G-J  (fecha, quién, monto, medio)
 *   CASA      L-O  (fecha, descripción, monto, medio)
 *
 * No guarda nada en movimientos_caja: la sincronización nocturna ya trae la hoja
 * Gastos a la app, así que guardarlo también acá lo duplicaría.
 *
 * Pedido por Martín el 26/11/2026 para que Silvina anote cada gasto en el momento
 * (se olvidaba de los pagos por Mercado Pago y la caja no cerraba).
 */
import { GoogleAuth } from 'google-auth-library'

const AGENDA_ID = process.env.GOOGLE_SPREADSHEET_AGENDA_ID || '1ope2NNzKTwp43CT8p5dW4MXGD4KUPZVBXJnwfnBTYt4'
const HOJA = 'Gastos'
const API = 'https://sheets.googleapis.com/v4/spreadsheets/'
const TZ = 'America/Argentina/Buenos_Aires'

export const BLOQUES = {
  local: { cols: ['A', 'B', 'C', 'D'], ini: 0, label: 'Local' },
  adelanto: { cols: ['G', 'H', 'I', 'J'], ini: 6, label: 'Adelanto' },
  casa: { cols: ['L', 'M', 'N', 'O'], ini: 11, label: 'Casa' },
} as const
export type Bloque = keyof typeof BLOQUES
export const MEDIOS = ['MercadoPago', 'Efectivo'] as const

const hoyAR = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
/** "2026-11-26" → número de serie de Sheets (así están cargadas las fechas de la hoja). */
const serial = (iso: string) => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 864e5)
const isoDeSerial = (n: number) => new Date(Date.UTC(1899, 11, 30) + n * 864e5).toISOString().slice(0, 10)

async function token(): Promise<string> {
  const auth = new GoogleAuth({
    credentials: { client_email: process.env.GOOGLE_CLIENT_EMAIL, private_key: process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n') },
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  })
  const t = (await (await auth.getClient()).getAccessToken()).token
  if (!t) throw new Error('Sin acceso a Google Sheets')
  return t
}

async function sheets(tk: string, ruta: string, init?: RequestInit) {
  const r = await fetch(API + AGENDA_ID + ruta, { ...init, headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json', ...(init?.headers || {}) } })
  if (!r.ok) throw new Error(`Google Sheets ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return r.json()
}

/** La hoja entera (A:O) con fechas como número. */
async function leerGastos(tk: string): Promise<unknown[][]> {
  const j = await sheets(tk, `/values/${encodeURIComponent(`'${HOJA}'!A1:O`)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`)
  return j.values || []
}

export type GastoAnotado = { bloque: Bloque; fila: number; fecha: string; desc: string; monto: number; medio: string }

function filas(rows: unknown[][]): GastoAnotado[] {
  const out: GastoAnotado[] = []
  rows.forEach((r, i) => {
    if (i < 2) return
    for (const [b, def] of Object.entries(BLOQUES) as [Bloque, (typeof BLOQUES)[Bloque]][]) {
      const f = r[def.ini], d = r[def.ini + 1], m = r[def.ini + 2], me = r[def.ini + 3]
      const monto = typeof m === 'number' ? m : parseFloat(String(m ?? '').replace(/\./g, '').replace(',', '.'))
      if (!String(d ?? '').trim() && !monto) continue
      out.push({ bloque: b, fila: i + 1, fecha: typeof f === 'number' ? isoDeSerial(f) : '', desc: String(d ?? '').trim(), monto: isNaN(monto) ? 0 : monto, medio: String(me ?? '').trim() })
    }
  })
  return out
}

export async function ultimosGastos(cant = 10): Promise<GastoAnotado[]> {
  const tk = await token()
  const g = filas(await leerGastos(tk))
  return g.filter(x => x.fecha).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.fila - a.fila).slice(0, cant)
}

export async function anotarGasto(x: { bloque: Bloque; desc: string; monto: number; medio: string; fecha?: string; quien?: string }) {
  const def = BLOQUES[x.bloque]
  if (!def) throw new Error('Bloque inválido')
  const desc = x.desc.trim().slice(0, 120)
  if (!desc) throw new Error('Falta la descripción')
  if (!(x.monto > 0) || x.monto > 50_000_000) throw new Error('Monto inválido')
  if (!(MEDIOS as readonly string[]).includes(x.medio)) throw new Error('Medio inválido')
  const fecha = x.fecha && /^\d{4}-\d{2}-\d{2}$/.test(x.fecha) ? x.fecha : hoyAR()

  const tk = await token()
  const rows = await leerGastos(tk)
  // Primera fila libre debajo de lo último cargado. Las filas con fecha futura (ej. "Comisiones MP"
  // que se deja anotada con fecha de fin de mes) no cuentan: se escribe en el hueco de arriba.
  const lleno = (r: unknown[]) => [0, 1, 2].some(k => String(r?.[def.ini + k] ?? '').trim() !== '')
  let ultima = 2, ultimaHastaHoy = 2
  const tope = serial(hoyAR())
  rows.forEach((r, i) => {
    if (!lleno(r)) return
    ultima = i + 1
    const f = r[def.ini]
    if (typeof f !== 'number' || f <= tope) ultimaHastaHoy = i + 1
  })
  const fila = !lleno(rows[ultimaHastaHoy] || []) ? ultimaHastaHoy + 1 : ultima + 1

  const rango = `'${HOJA}'!${def.cols[0]}${fila}:${def.cols[3]}${fila}`
  // Sólo si está vacía (si alguien la llenó en el medio, no se pisa)
  const ocupada = await sheets(tk, `/values/${encodeURIComponent(rango)}`)
  if ((ocupada.values || []).some((r: unknown[]) => r.some(v => String(v ?? '').trim() !== ''))) throw new Error('La fila destino se ocupó recién, probá de nuevo')
  await sheets(tk, `/values/${encodeURIComponent(rango)}?valueInputOption=RAW`, { method: 'PUT', body: JSON.stringify({ values: [[serial(fecha), desc, Math.round(x.monto * 100) / 100, x.medio]] }) })

  // Mismo formato que la fila de arriba del bloque (fecha dd/mm, moneda, bordes)
  try {
    const meta = await sheets(tk, '?fields=sheets.properties(sheetId,title)')
    const sid = meta.sheets.find((s: { properties: { title: string } }) => s.properties.title === HOJA)?.properties.sheetId
    if (sid != null && fila > 3) await sheets(tk, ':batchUpdate', { method: 'POST', body: JSON.stringify({ requests: [{ copyPaste: {
      source: { sheetId: sid, startRowIndex: fila - 2, endRowIndex: fila - 1, startColumnIndex: def.ini, endColumnIndex: def.ini + 4 },
      destination: { sheetId: sid, startRowIndex: fila - 1, endRowIndex: fila, startColumnIndex: def.ini, endColumnIndex: def.ini + 4 },
      pasteType: 'PASTE_FORMAT' } }] }) })
  } catch { /* el formato es cosmético: el gasto ya quedó anotado */ }

  console.log('[gasto-rapido]', x.quien || '?', x.bloque, fila, fecha, desc, x.monto, x.medio)
  return { fila, fecha, bloque: x.bloque, desc, monto: x.monto, medio: x.medio }
}

/**
 * Salidas de Mercado Pago de los últimos días que no están anotadas en Gastos
 * (mismo monto ±$1, fecha ±3 días). No incluye pases a la reserva ni pagos de
 * comisiones (que no son gastos). La API no muestra transferencias por CBU.
 */
export async function salidasMPSinAnotar(dias = 10) {
  const H = { Authorization: 'Bearer ' + process.env.MP_ACCESS_TOKEN }
  const me = await (await fetch('https://api.mercadopago.com/users/me', { headers: H })).json()
  const desde = new Date(Date.now() - dias * 864e5).toLocaleDateString('en-CA', { timeZone: TZ })
  const vistos = new Map<number, Record<string, unknown> & { id: number }>()
  for (let k = 0; k < 2; k++) for (let off = 0; off < 500; off += 50) {
    const j = await (await fetch(`https://api.mercadopago.com/v1/payments/search?begin_date=${desde}T00:00:00.000-03:00&end_date=NOW&range=date_created&sort=date_created&criteria=desc&limit=50&offset=${off}`, { headers: H })).json()
    for (const p of j.results || []) vistos.set(p.id, p)
    if (off + 50 >= (j.paging?.total ?? 0)) break
  }
  const salidas = [...vistos.values()]
    .filter(p => p.status === 'approved' && p.collector_id !== me.id && p.operation_type !== 'partition_transfer' && !String(p.external_reference || '').startsWith('POTS_'))
    .map(p => {
      const iso = String(p.date_approved || p.date_created)
      const td = p.transaction_details as { total_paid_amount?: number } | undefined
      return { id: String(p.id), fecha: new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ }), hora: new Date(iso).toLocaleTimeString('es-AR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), monto: Number(td?.total_paid_amount ?? p.transaction_amount), desc: String(p.description || '') }
    })
  const tk = await token()
  const g = filas(await leerGastos(tk)).filter(x => x.fecha)
  const usados = new Set<number>()
  const sinAnotar = []
  for (const s of salidas.sort((a, b) => a.fecha.localeCompare(b.fecha))) {
    const k = g.findIndex((x, i) => !usados.has(i) && Math.abs(x.monto - s.monto) < 1 && Math.abs(Date.parse(x.fecha) - Date.parse(s.fecha)) <= 3 * 864e5)
    if (k >= 0) usados.add(k); else sinAnotar.push(s)
  }
  return sinAnotar.reverse()
}
