/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Conciliacion mensual del local — SOLO LECTURA.
 *
 * Cruza la planilla "Nueva Agenda 2026" (KW, SSR, Gastos, Liquidacion mensual,
 * Resumen caja diaria) contra Mercado Pago (API) y arma un informe HTML.
 * Es el mismo criterio que los scripts de auditoria de kawirth-backup
 * (nov-auditoria.cjs). NUNCA escribe en la planilla.
 *
 * Las transferencias por CBU/CVU salen del reporte de dinero (salidasCBU). La API no muestra
 * rendimientos; la comision exacta sale del export de liquidaciones (CSV).
 *
 * Lo usa /api/cron/conciliacion-mensual (el ultimo dia operativo del mes).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { GoogleAuth } from 'google-auth-library'
import { tramosDelDia, COLUMNAS_ESPECIALES, type HorarioEspecial, type HorarioSemanal } from './horarios'
import { revisarPlanillas, type Lector } from './conciliacion-planillas'

export const AGENDA_ID = '1ope2NNzKTwp43CT8p5dW4MXGD4KUPZVBXJnwfnBTYt4'
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const TZ = 'America/Argentina/Buenos_Aires'

// ── helpers ──────────────────────────────────────────────
export const hoyAR = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const diaAR = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ })
const horaAR = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const dias = (a: string, b: string) => Math.abs((Date.parse(a) - Date.parse(b)) / 86400000)
const norm = (s: any) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
export const $ = (n: number | null | undefined) => n == null ? '-' : (n < 0 ? '-$' : '$') + Math.abs(Math.round(n)).toLocaleString('es-AR')
const ddmm = (f: string | null) => f ? f.slice(8, 10) + '/' + f.slice(5, 7) : 's/f'
function num(v: any): number | null {
  if (typeof v === 'number') return v
  if (v == null || String(v).trim() === '') return null
  const s = String(v).replace(/[$\s]/g, '')
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) return parseFloat(s.replace(/\./g, '').replace(',', '.'))
  if (/^-?\d+,\d{1,2}$/.test(s)) return parseFloat(s.replace(',', '.'))
  const n = parseFloat(s.replace(/,/g, ''))
  return isNaN(n) ? null : n
}
const pct = (v: any) => { if (v == null || v === '') return null; if (typeof v === 'number') return v > 1 ? v / 100 : v; const n = parseFloat(String(v).replace('%', '').replace(',', '.')); return isNaN(n) ? null : n / 100 }
const fecha = (s: any) => {
  const m = String(s || '').trim().match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/)
  if (!m) return null
  const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : 2026
  return `${y}-${String(+m[2]).padStart(2, '0')}-${String(+m[1]).padStart(2, '0')}`
}
const ultimoDiaMes = (mes: string) => { const [y, m] = mes.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
const mesAnterior = (mes: string) => { const [y, m] = mes.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}` }

// ── ultimo dia operativo ─────────────────────────────────
/**
 * Ultimo dia del mes en que trabaja alguna profesional activa segun el
 * calendario: horario semanal o especial, mas desbloqueos, menos los dias que
 * un bloqueo tapa entero.
 */
export async function ultimoDiaOperativo(sb: SupabaseClient, mes: string): Promise<string | null> {
  const fin = ultimoDiaMes(mes)
  const [{ data: profs }, { data: hs }, esp, { data: desb }, { data: bloq }] = await Promise.all([
    sb.from('profesionales').select('id').eq('activo', true),
    sb.from('horarios').select('profesional_id, dia_semana, hora_inicio, hora_fin, activo'),
    sb.from('horarios_especiales').select(COLUMNAS_ESPECIALES).lte('fecha_desde', fin).gte('fecha_hasta', mes + '-01'),
    sb.from('desbloqueos').select('profesional_id, fecha').gte('fecha', mes + '-01').lte('fecha', fin),
    sb.from('bloqueos').select('profesional_id, fecha_inicio, fecha_fin').lte('fecha_inicio', fin + 'T23:59:59-03:00').gte('fecha_fin', mes + '-01T00:00:00-03:00'),
  ])
  const especiales = (esp.data || []) as unknown as HorarioEspecial[]
  for (let d = +fin.slice(8); d >= 1; d--) {
    const f = `${mes}-${String(d).padStart(2, '0')}`
    const dow = new Date(f + 'T12:00:00Z').getUTCDay()
    for (const p of profs || []) {
      if ((desb || []).some(x => x.profesional_id === p.id && x.fecha === f)) return f
      const { tramos } = tramosDelDia(f, dow, ((hs || []) as HorarioSemanal[] & { profesional_id: string }[]).filter((h: any) => h.profesional_id === p.id), especiales.filter(e => e.profesional_id === p.id))
      const abiertos = tramos.filter(t => {
        const ini = Date.parse(`${f}T${t.hora_inicio}-03:00`), fn = Date.parse(`${f}T${t.hora_fin}-03:00`)
        return !(bloq || []).some(b => b.profesional_id === p.id && Date.parse(b.fecha_inicio) <= ini && Date.parse(b.fecha_fin) >= fn)
      })
      if (abiertos.length) return f
    }
  }
  return null
}

// ── salidas por CBU/CVU ──────────────────────────────────
// Errores viejos que ya no afectan nada (Martín 28/11/2026: SSR J385 es de marzo, fila protegida)
const ERRORES_IGNORADOS = new Set(['Nueva Agenda|SSR|J385'])
// Servicios sin cobro que están bien (confirmados por Martín): gift cards cobradas en otro mes, sorteos
const VENTAS_OK = new Set(['SSR|1044' /* Edith Delgado 11/11/2026, gift card */])

/**
 * Reporte de "dinero disponible" (release report) de MP: trae las salidas por
 * CBU/CVU (filas payout) que /payments/search no muestra. Se genera a pedido y
 * tarda ~1 minuto. Si falla, devuelve null y el informe lo aclara.
 */
async function salidasCBU(mes: string, hasta: string, MPH: Record<string, string>) {
  try {
    const desde = Date.parse(`${mes}-01T00:00:00-03:00`), fin = Date.parse(`${hasta}T23:59:59-03:00`)
    const listar = async () => {
      const lista = await (await fetch('https://api.mercadopago.com/v1/account/release_report/list', { headers: MPH })).json()
      return (Array.isArray(lista) ? lista : []).filter((l: any) => l.file_name && Date.parse(l.begin_date) === desde && Math.abs(Date.parse(l.end_date) - fin) < 1000)
    }
    // date_created viene con zona corrida: se reconoce el reporte nuevo por no estar en la lista de antes
    const previos = new Set((await listar()).map((l: any) => l.file_name))
    const r = await fetch('https://api.mercadopago.com/v1/account/release_report', {
      method: 'POST', headers: { ...MPH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ begin_date: new Date(desde).toISOString().replace('.000', ''), end_date: new Date(fin).toISOString().replace('.000', '') }),
    })
    if (!r.ok) return null
    const t0 = Date.now()
    while (Date.now() - t0 < 180000) {
      await new Promise(res => setTimeout(res, 10000))
      const x = (await listar()).find((l: any) => !previos.has(l.file_name))
      if (!x) continue
      const csv = await (await fetch('https://api.mercadopago.com/v1/account/release_report/' + x.file_name, { headers: MPH })).text()
      const [cab, ...filas] = csv.trim().split(/\r?\n/).map(l => l.split(';'))
      const c = (n: string) => cab.indexOf(n)
      return filas.filter(f => f[c('DESCRIPTION')] === 'payout').map(f => ({
        id: f[c('SOURCE_ID')], dia: diaAR(f[c('DATE')]), hora: horaAR(f[c('DATE')]), monto: parseFloat(f[c('NET_DEBIT_AMOUNT')]) || 0,
      }))
    }
    return null
  } catch { return null }
}

// ── conciliacion ─────────────────────────────────────────
export async function conciliar(sb: SupabaseClient, mes: string, hasta: string) {
  const EN = (f: string | null) => !!f && f.startsWith(mes) && f <= hasta
  const MPH = { Authorization: 'Bearer ' + process.env.MP_ACCESS_TOKEN }
  // Las salidas por CBU/CVU no salen en /payments/search: se piden al reporte de dinero (tarda ~1 min, va en paralelo)
  const pPayouts = salidasCBU(mes, hasta, MPH)

  // 1. Mercado Pago (la busqueda omite pagos al azar: varias pasadas + los ya vistos por la app)
  const me = await (await fetch('https://api.mercadopago.com/users/me', { headers: MPH })).json()
  const vistos = new Map<number, any>()
  for (let k = 0; k < 3; k++) for (let off = 0; off < 1000; off += 50) {
    const j = await (await fetch(`https://api.mercadopago.com/v1/payments/search?begin_date=${mes}-01T00:00:00.000-03:00&end_date=${hasta}T23:59:59.999-03:00&range=date_created&sort=date_created&criteria=asc&limit=50&offset=${off}`, { headers: MPH })).json()
    for (const p of j.results || []) vistos.set(p.id, p)
    if (off + 50 >= (j.paging?.total ?? 0)) break
  }
  const { data: memo } = await sb.from('mp_pagos_vistos').select('id').gte('fecha', mes + '-01T03:00:00Z')
  for (const v of memo || []) if (!vistos.has(Number(v.id))) {
    const p = await (await fetch('https://api.mercadopago.com/v1/payments/' + v.id, { headers: MPH })).json()
    if (p.id) vistos.set(p.id, p)
  }
  const aprob = [...vistos.values()].filter(p => p.status === 'approved' && EN(diaAR(p.date_approved || p.date_created)))
  // Movimientos con la reserva: Martín deja la cuenta en $0 a fin de mes pasando todo a la reserva y
  // rescata de ahí lo que necesita (aparecen como partition_transfer desde silvisole, o POTS_).
  const esReserva = (p: any) => String(p.external_reference || '').startsWith('POTS_') || p.operation_type === 'partition_transfer'
  // En los POTS3_..._1_0 la plata sale de la reserva a la cuenta; en los _0_0 va a la reserva
  // (cobrador y pagador son la misma cuenta, así que el collector no sirve para saber el sentido).
  const entraDeReserva = (p: any) => { const m = String(p.external_reference || '').match(/^POTS\d*_.*_(\d)_\d+$/); return m ? m[1] === '1' : p.collector_id === me.id }
  const reserva = aprob.filter(esReserva).map(p => ({ dia: diaAR(p.date_approved || p.date_created), hora: horaAR(p.date_approved || p.date_created), monto: p.transaction_amount, entra: entraDeReserva(p), sentido: entraDeReserva(p) ? 'sale de la reserva a la cuenta' : 'va a la reserva' }))
  const movs = aprob.filter(p => !esReserva(p)).map(p => {
    const propio = p.collector_id === me.id
    const pagado = p.transaction_details?.total_paid_amount ?? p.transaction_amount
    const neto = p.transaction_details?.net_received_amount ?? p.transaction_amount
    return {
      id: String(p.id), dia: diaAR(p.date_approved || p.date_created), hora: horaAR(p.date_approved || p.date_created),
      bruto: propio ? p.transaction_amount : -pagado, fee: propio ? -(p.transaction_amount - neto) : 0,
      canal: p.point_of_interaction?.type || '', desc: p.description || '', tipoOp: p.operation_type || '',
      pagador: [p.payer?.first_name, p.payer?.last_name].filter(Boolean).join(' ') || p.payer?.email || '',
      propia: /silvisole/i.test(p.payer?.email || ''),
    } as any
  })
  const cobros = movs.filter(m => m.bruto > 0)
  const egresos = movs.filter(m => m.bruto < 0).map(m => ({ ...m, monto: -m.bruto })).sort((a, b) => a.dia.localeCompare(b.dia))

  // 2. Planilla
  const auth = new GoogleAuth({ credentials: { client_email: process.env.GOOGLE_CLIENT_EMAIL, private_key: process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n') }, scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'] })
  const tk = (await (await auth.getClient()).getAccessToken()).token
  const SH = 'https://sheets.googleapis.com/v4/spreadsheets/'
  const pedir = async (url: string, que: string) => {
    const r = await fetch(url, { headers: { Authorization: 'Bearer ' + tk } })
    if (!r.ok) throw new Error(`Sheets ${r.status} leyendo ${que}`)
    return r.json()
  }
  const L: Lector = {
    rango: async (id, rango, render, fechasSerial) => (await pedir(`${SH}${id}/values/${encodeURIComponent(rango)}?valueRenderOption=${render}&dateTimeRenderOption=${fechasSerial ? 'SERIAL_NUMBER' : 'FORMATTED_STRING'}`, rango)).values || [],
    varios: async (id, rangos, render) => {
      const out: any[][][] = []
      for (let i = 0; i < rangos.length; i += 20) {
        const qs = rangos.slice(i, i + 20).map(r => 'ranges=' + encodeURIComponent(r)).join('&')
        const j = await pedir(`${SH}${id}/values:batchGet?${qs}&valueRenderOption=${render}&dateTimeRenderOption=FORMATTED_STRING`, rangos.slice(i, i + 20).join(', '))
        for (const v of j.valueRanges || []) out.push(v.values || [])
      }
      return out
    },
    pestanias: async id => ((await pedir(`${SH}${id}?fields=sheets.properties.title`, id)).sheets || []).map((s: any) => s.properties.title),
  }
  const leer = (rango: string, render: string) => L.rango(AGENDA_ID, rango, render as 'FORMULA')
  const hoja = async (rango: string) => { const [f, u] = await Promise.all([leer(rango, 'FORMATTED_VALUE'), leer(rango, 'UNFORMATTED_VALUE')]); return { f, u } }

  const ventas: any[] = [], saltosFecha: any[] = [], dMayorQueE: any[] = [], textoNoNumero: any[] = []
  const totalMesAnt = { KW: 0, SSR: 0 }
  const ant = mesAnterior(mes), diaCorte = hasta.slice(8)
  for (const tab of ['KW', 'SSR'] as const) {
    const { f, u } = await hoja(`'${tab}'!A:K`)
    let cur: string | null = null
    for (let i = 1; i < f.length; i++) {
      const r = f[i] || [], ru = u[i] || []
      const fe = fecha(r[0])
      if (fe) { if (cur && fe < cur && (EN(fe) || EN(cur))) saltosFecha.push({ hoja: tab, fila: i + 1, antes: cur, ahora: fe }); cur = fe }
      if (cur && cur.startsWith(ant) && cur.slice(8) <= diaCorte) totalMesAnt[tab] += num(ru[4]) || 0
      if (!EN(cur)) continue
      const cliente = String(r[1] || '').trim(), entrada = num(ru[4])
      if (!cliente && !entrada) continue
      const d = num(ru[3])
      // Lista > cobrado es válido si es un descuento (hasta 20%); se marca si cobró mucho menos o nada
      if (d != null && d > (entrada ?? 0) && !(entrada && entrada / d >= 0.8) && !VENTAS_OK.has(`${tab}|${i + 1}`)) dMayorQueE.push({ hoja: tab, fila: i + 1, fecha: cur, cliente, servicio: String(r[2] || '').trim(), d, e: entrada })
      for (const c of [3, 4, 8]) if (ru[c] != null && !/^s*-?s*$/.test(String(ru[c])) && typeof ru[c] !== 'number') textoNoNumero.push({ hoja: tab, fila: i + 1, valor: ru[c], desc: `${cliente} · columna ${'ABCDEFGHI'[c]}` })
      ventas.push({ hoja: tab, fila: i + 1, fecha: cur, cliente, servicio: String(r[2] || '').trim(), base: d, entrada, medio: String(r[5] || '').trim(), prof: String(r[6] || '').trim(), pct: pct(ru[7]), comision: num(ru[8]) })
    }
  }
  const esMP = (v: any) => /mercado/i.test(v.medio)

  const g = await hoja(`'Gastos'!A:O`)
  const gastos: any[] = []
  for (const [bloque, cF, cD, cM, cMed] of [['LOCAL', 0, 1, 2, 3], ['ADELANTO', 6, 7, 8, 9], ['CASA', 11, 12, 13, 14]] as const) {
    for (let i = 2; i < g.f.length; i++) {
      const r = g.f[i] || [], ru = g.u[i] || []
      const mo = num(ru[cM]); if (!mo) continue
      const fe = fecha(r[cF])
      if (!fe) { if (String(r[cD] || '').trim()) gastos.push({ bloque, fila: i + 1, fecha: null, desc: String(r[cD]).trim(), monto: mo, medio: String(r[cMed] || '').trim(), sinFecha: true }); continue }
      // la fila "Comisiones MP" se anota con fecha de fin de mes: se toma aunque sea posterior al corte
      if (!EN(fe) && !(fe.startsWith(mes) && /comisi/i.test(String(r[cD] || '')))) continue
      if (typeof ru[cM] !== 'number' && !/^s*-?s*$/.test(String(ru[cM]))) textoNoNumero.push({ hoja: 'Gastos ' + bloque, fila: i + 1, valor: ru[cM], desc: String(r[cD] || '').trim() })
      gastos.push({ bloque, fila: i + 1, fecha: fe, desc: String(r[cD] || '').trim(), monto: mo, medio: String(r[cMed] || '').trim() })
    }
  }
  const gastosSinFecha = gastos.filter(x => x.sinFecha)
  const gastosMes = gastos.filter(x => !x.sinFecha)

  const nombreMes = MESES[+mes.slice(5) - 1]
  const liq = await hoja(`'Liquidacion mensual'!A1:I600`)
  const bloqueLiq = (nombre: string) => {
    const out: any[] = []
    const iMes = liq.f.findIndex(r => norm(r?.[0]) === nombre)
    for (let i = Math.max(0, iMes); iMes >= 0 && i < Math.min(iMes + 10, liq.f.length); i++) {
      const r = liq.f[i] || [], ru = liq.u[i] || []
      if (i > iMes && r[0] && norm(r[0]) !== nombre) break
      if (r[1] && !/profesional/i.test(r[1])) out.push({ fila: i + 1, prof: String(r[1]).trim(), ventas: num(ru[2]), comisiones: num(ru[3]), adelanto: num(ru[5]), falta: num(ru[7]) })
    }
    return out
  }
  const liqMes = bloqueLiq(nombreMes)
  const liqAnt = bloqueLiq(MESES[+ant.slice(5) - 1])

  const rc = await hoja(`'Resumen caja diaria'!A:D`)
  let resumenMP = 0, resumenEf = 0
  for (let i = 1; i < rc.f.length; i++) { const fe = fecha(rc.f[i]?.[0]); if (!fe || !fe.startsWith(mes)) continue; // todo el mes: la fila de comisiones MP va con fecha de fin de mes
    resumenEf += num(rc.u[i]?.[1]) || 0; resumenMP += num(rc.u[i]?.[2]) || 0 }

  // 3. Cruces
  const vMP = ventas.filter(v => esMP(v) && v.entrada > 0)
  const usadaV = new Set<number>(), usadoC = new Set<string>()
  const casar = (maxDias: number) => {
    for (const c of cobros) {
      if (usadoC.has(c.id)) continue
      const cand = vMP.map((v, k) => ({ v, k })).filter(({ v, k }) => !usadaV.has(k) && Math.abs(v.entrada - c.bruto) < 1 && dias(v.fecha, c.dia) <= maxDias)
      if (cand.length) { cand.sort((a, b) => dias(a.v.fecha, c.dia) - dias(b.v.fecha, c.dia)); usadaV.add(cand[0].k); usadoC.add(c.id) }
    }
  }
  casar(0); casar(1)
  for (const c of cobros.filter(c => !usadoC.has(c.id))) {
    const libres = vMP.map((v, k) => ({ v, k })).filter(({ v, k }) => !usadaV.has(k) && dias(v.fecha, c.dia) <= 1)
    for (let a = 0; a < libres.length && !usadoC.has(c.id); a++) for (let b = a + 1; b < libres.length; b++)
      if (Math.abs(libres[a].v.entrada + libres[b].v.entrada - c.bruto) < 1) { usadaV.add(libres[a].k); usadaV.add(libres[b].k); usadoC.add(c.id); break }
  }
  for (const [k, v] of vMP.entries()) {
    if (usadaV.has(k)) continue
    const libres = cobros.filter(c => !usadoC.has(c.id) && dias(v.fecha, c.dia) <= 1)
    for (let a = 0; a < libres.length && !usadaV.has(k); a++) for (let b = a + 1; b < libres.length; b++)
      if (Math.abs(libres[a].bruto + libres[b].bruto - v.entrada) < 1) { usadaV.add(k); usadoC.add(libres[a].id); usadoC.add(libres[b].id); break }
  }
  const vNoMP = ventas.filter(v => !esMP(v) && v.entrada > 0)
  const cobrosSinVenta = cobros.filter(c => !usadoC.has(c.id)).map(c => ({ ...c, pista: c.propia ? 'transferencia propia (Silvina)' : vNoMP.filter(v => Math.abs(v.entrada - c.bruto) < 1 && dias(v.fecha, c.dia) <= 1).map(v => `anotada como "${v.medio || 'sin medio'}": ${v.hoja} f${v.fila} ${v.cliente}`).join('; ') }))
  const ventasMPSinCobro = vMP.filter((_, k) => !usadaV.has(k))

  const usadoG = new Set<number>()
  for (const e of egresos) {
    const i = gastosMes.findIndex((x, k) => !usadoG.has(k) && Math.abs(x.monto - e.monto) < 1 && dias(x.fecha, e.dia) <= 3)
    if (i >= 0) { e.gasto = [gastosMes[i]]; usadoG.add(i) }
  }
  for (const e of egresos.filter(x => !x.gasto)) {
    for (let a = 0; a < gastosMes.length && !e.gasto; a++) for (let b = a + 1; b < gastosMes.length; b++) {
      if (usadoG.has(a) || usadoG.has(b)) continue
      if (Math.abs(gastosMes[a].monto + gastosMes[b].monto - e.monto) < 1 && dias(gastosMes[a].fecha, e.dia) <= 3 && dias(gastosMes[b].fecha, e.dia) <= 3) { e.gasto = [gastosMes[a], gastosMes[b]]; usadoG.add(a); usadoG.add(b); break }
    }
  }
  // Salidas que son el pago de la liquidación del mes anterior (no van en Gastos)
  const pagosLiq: any[] = []
  const usadaL = new Set<number>()
  for (const e of egresos.filter(x => !x.gasto)) {
    const k = liqAnt.findIndex((l, i) => !usadaL.has(i) && [l.falta, l.comisiones].some(m => m != null && Math.abs(m - e.monto) < 1))
    if (k >= 0) { usadaL.add(k); e.liq = liqAnt[k].prof; pagosLiq.push({ ...e, prof: liqAnt[k].prof }) }
  }
  const egresosSinGasto = egresos.filter(e => !e.gasto && !e.liq)
  const esComisionMP = (x: any) => /comisi/i.test(x.desc) && /\b(mp|mercado)/i.test(x.desc)
  // Salidas por CBU/CVU (reporte de dinero): contra gastos anotados como MP y contra la liquidación anterior
  const payouts = await pPayouts
  const cbuSinGasto: any[] = [], cbuLiq: any[] = []
  let cbuAnotadas = 0
  for (const p of payouts || []) {
    const i = gastosMes.findIndex((x, k) => !usadoG.has(k) && /mercado/i.test(x.medio) && Math.abs(x.monto - p.monto) < 1 && dias(x.fecha, p.dia) <= 3)
    if (i >= 0) { usadoG.add(i); cbuAnotadas++; continue }
    const k = liqAnt.findIndex((l, j) => !usadaL.has(j) && [l.falta, l.comisiones].some(m => m != null && Math.abs(m - p.monto) < 1))
    if (k >= 0) { usadaL.add(k); cbuLiq.push({ ...p, prof: liqAnt[k].prof }); continue }
    cbuSinGasto.push(p)
  }
  const gastosMPSinEgreso = gastosMes.filter((x, k) => !usadoG.has(k) && /mercado/i.test(x.medio) && !esComisionMP(x))
  const adelantoFueraDeBloque = gastosMes.filter(x => x.bloque !== 'ADELANTO' && /adelanto/i.test(x.desc))
  const comisionMPAnotada = gastosMes.filter(esComisionMP).reduce((s, x) => s + x.monto, 0)

  const comMal: any[] = [], comFalta: any[] = []
  for (const v of ventas) {
    if (!v.prof && !v.comision) continue
    if (!v.prof) { comFalta.push({ ...v, problema: 'comisión sin profesional' }); continue }
    if (/^fabi/i.test(v.prof)) continue
    if (v.pct == null || v.comision == null) { comFalta.push({ ...v, problema: v.pct == null ? 'falta el %' : 'falta la comisión $' }); continue }
    const esperado = Math.round((v.base ?? v.entrada) * v.pct)
    if (Math.abs(esperado - v.comision) > 1) comMal.push({ ...v, esperado })
  }
  const pcts: Record<string, Record<number, number>> = {}
  for (const v of ventas.filter(v => v.prof && v.pct != null)) { const p = norm(v.prof); pcts[p] = pcts[p] || {}; const k = Math.round(v.pct * 100); pcts[p][k] = (pcts[p][k] || 0) + 1 }
  const moda = (p: string) => +Object.entries(pcts[p]).sort((a, b) => b[1] - a[1])[0][0]
  const pctRaros = ventas.filter(v => v.prof && v.pct != null && Math.round(v.pct * 100) !== moda(norm(v.prof))).map(v => ({ ...v, habitual: moda(norm(v.prof)) }))
  const agrupar = (key: (v: any) => string) => { const m = new Map<string, any[]>(); for (const v of ventas) m.set(key(v), [...(m.get(key(v)) || []), v]); return [...m.values()] }
  const duplicadas = agrupar(v => `${v.fecha}|${norm(v.cliente)}|${norm(v.servicio)}|${v.entrada}`).filter(x => x.length > 1)
  const enDosHojas = agrupar(v => `${v.fecha}|${norm(v.cliente)}|${v.entrada}`).filter(x => new Set(x.map(v => v.hoja)).size > 1)
  const medioRaro = ventas.filter(v => v.entrada > 0 && !/^(efectivo|mercado ?pago|gift ?card)$/i.test(v.medio))
  const sinEntrada = ventas.filter(v => v.cliente && !(v.entrada > 0) && !VENTAS_OK.has(`${v.hoja}|${v.fila}`))
  const montosRaros = ventas.filter(v => v.entrada > 0 && (v.entrada > 90000 || v.entrada < 5000))

  const porProf: Record<string, { nombre: string; ventas: number; comision: number; filas: number }> = {}
  for (const v of ventas.filter(v => v.prof)) {
    const p = norm(v.prof).replace(/^camila$/, 'cami')
    porProf[p] = porProf[p] || { nombre: v.prof.charAt(0).toUpperCase() + v.prof.slice(1).toLowerCase(), ventas: 0, comision: 0, filas: 0 }
    porProf[p].ventas += v.entrada || 0; porProf[p].comision += v.comision || 0; porProf[p].filas++
  }
  const liqControl = Object.entries(porProf).map(([k, p]) => {
    const l = liqMes.find(x => norm(x.prof).replace(/^camila$/, 'cami') === k)
    return { ...p, liqVentas: l?.ventas ?? null, liqComision: l?.comisiones ?? null, falta: !l }
  })
  const adelantos = gastosMes.filter(x => x.bloque === 'ADELANTO')

  const suma = (a: any[], f: (x: any) => number) => a.reduce((s, x) => s + (f(x) || 0), 0)
  const porMedio: Record<string, number> = {}
  for (const v of ventas) { const k = v.medio || '(sin medio)'; porMedio[k] = (porMedio[k] || 0) + (v.entrada || 0) }
  const porHoja = { KW: suma(ventas.filter(v => v.hoja === 'KW'), v => v.entrada), SSR: suma(ventas.filter(v => v.hoja === 'SSR'), v => v.entrada) }
  const gastosPorBloque: Record<string, number> = {}
  for (const x of gastosMes) gastosPorBloque[x.bloque] = (gastosPorBloque[x.bloque] || 0) + x.monto

  // 4. Las 3 planillas: errores, bloques desactualizados y contabilidad (RESUMEN ANUAL)
  const planillas = await revisarPlanillas(L, { mes, hasta, ventas, porProf, gastosLocal: gastosPorBloque.LOCAL || 0 })
  planillas.errores = planillas.errores
    .map(e => { const celdas = e.celdas.filter(c => !ERRORES_IGNORADOS.has(`${e.planilla}|${e.hoja}|${c}`)); return { ...e, celdas, total: e.total - (e.celdas.length - celdas.length) } })
    .filter(e => e.total > 0)

  // 5. Caja de Mercado Pago: lo que debería mostrar la app partiendo de lo anotado
  const comisionMP = -suma(movs, m => m.fee)
  const rescates = suma(reserva.filter(x => x.entra), x => x.monto), aReserva = suma(reserva.filter(x => !x.entra), x => x.monto)
  const cajaMP = {
    saldoInicial: planillas.saldoInicialMP ?? 0,
    planilla: resumenMP,
    rescates, aReserva,
    pagosLiq: suma(pagosLiq, e => e.monto),
    comisionNoAnotada: comisionMP - comisionMPAnotada,
    cobrosSinVenta: suma(cobrosSinVenta, c => c.bruto),
    egresosSinGasto: suma(egresosSinGasto, e => e.monto) + suma(cbuSinGasto, e => e.monto),
    esperado: 0,
  }
  cajaMP.esperado = cajaMP.saldoInicial + cajaMP.planilla + rescates - aReserva - cajaMP.pagosLiq - cajaMP.comisionNoAnotada + cajaMP.cobrosSinVenta - cajaMP.egresosSinGasto

  return {
    mes, hasta, nombreMes,
    totales: {
      ventas: porHoja.KW + porHoja.SSR, porHoja, porMedio, filas: ventas.length,
      mesAnterior: totalMesAnt.KW + totalMesAnt.SSR, mesAnteriorPorHoja: totalMesAnt,
      gastosPorBloque, resumenMP, resumenEf,
    },
    mp: {
      cobros: cobros.length, totCobros: suma(cobros, c => c.bruto), egresos: egresos.length, totEgresos: suma(egresos, e => e.monto),
      comisionMP, comisionMPAnotada, reserva, pagosLiq, caja: cajaMP,
      cbu: { leido: payouts != null, total: payouts?.length ?? 0, anotadas: cbuAnotadas, liq: cbuLiq },
      ventasMPPlanilla: suma(vMP, v => v.entrada), gastosMPPlanilla: suma(gastosMes.filter(x => /mercado/i.test(x.medio)), x => x.monto),
    },
    porProf, liqMes, liqControl, adelantos, planillas,
    alertas: { cobrosSinVenta, ventasMPSinCobro, egresosSinGasto, cbuSinGasto, adelantoFueraDeBloque, gastosMPSinEgreso, comMal, comFalta, pctRaros, duplicadas, enDosHojas, medioRaro, sinEntrada, montosRaros, dMayorQueE, saltosFecha, gastosSinFecha, textoNoNumero },
  }
}

// ── informe HTML ─────────────────────────────────────────
// Arriba lo más destacado (números), después el resumen directo: qué hay que revisar,
// qué está bien y qué es solo informativo. Sin tablas largas.
type R = Awaited<ReturnType<typeof conciliar>>
const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const h2 = (t: string) => `<h2 style="color:#a21caf;font-size:16px;margin:22px 0 6px;">${t}</h2>`
const fila = (k: string, v: string) => `<tr><td style="padding:5px 8px;border-bottom:1px solid #f3e8ff;">${k}</td><td style="padding:5px 8px;border-bottom:1px solid #f3e8ff;text-align:right;white-space:nowrap;">${v}</td></tr>`
const lista = (items: string[]) => items.length ? `<ul style="margin:4px 0 8px;padding-left:20px;font-size:14px;line-height:1.5;">${items.map(i => `<li style="margin:0 0 6px;">${i}</li>`).join('')}</ul>` : ''
/** Lista en una línea con tope, para que no se haga eterna */
function enLinea<T>(xs: T[], f: (x: T) => string, max = 6) {
  return xs.slice(0, max).map(f).join(' · ') + (xs.length > max ? ` · y ${xs.length - max} más` : '')
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function armarInforme(r: R): { asunto: string; html: string; cantAlertas: number } {
  const a = r.alertas, pl = r.planillas, mp = r.mp
  const mesTit = cap(r.nombreMes)
  const mesAnt = MESES[(+r.mes.slice(5) + 10) % 12]
  const variacion = r.totales.mesAnterior ? (r.totales.ventas / r.totales.mesAnterior - 1) * 100 : null
  const difComMP = mp.comisionMP - mp.comisionMPAnotada
  const liqMal = r.liqControl.filter(p => p.falta || Math.abs((p.liqVentas ?? 0) - p.ventas) > 1 || Math.abs((p.liqComision ?? 0) - p.comision) > 1)
  const contabMal = pl.contab.filter(c => c.resumen != null && Math.abs(c.resumen - c.agenda) > 1)
  const v = (x: any) => `${x.hoja} f${x.fila} ${esc(cap(String(x.cliente || '').trim()))} (${ddmm(x.fecha)})`

  // ── Para revisar ──
  const revisar: string[] = []
  const add = (cond: any, txt: () => string) => { if (cond) revisar.push(txt()) }
  add(a.cbuSinGasto.length, () => `<b>Salidas de Mercado Pago sin anotar en Gastos:</b> ${enLinea(a.cbuSinGasto, (x: any) => `${ddmm(x.dia)} ${$(x.monto)}`)}. El reporte de MP no dice a quién; fijate en la app.`)
  add(a.egresosSinGasto.length, () => `<b>Pagos de Mercado Pago sin anotar en Gastos:</b> ${enLinea(a.egresosSinGasto, (e: any) => `${ddmm(e.dia)} ${$(e.monto)}${e.desc ? ' ' + esc(e.desc) : ''}`)}.`)
  add(a.cobrosSinVenta.length, () => `<b>Cobros de Mercado Pago sin venta en la planilla:</b> ${enLinea(a.cobrosSinVenta, (c: any) => `${ddmm(c.dia)} ${$(c.bruto)}${c.pagador ? ' de ' + esc(c.pagador) : ''}${c.pista ? ' (' + esc(c.pista) + ')' : ''}`)}.`)
  add(a.ventasMPSinCobro.length, () => `<b>Ventas anotadas como Mercado Pago que no aparecen cobradas:</b> ${enLinea(a.ventasMPSinCobro, (x: any) => `${v(x)} ${$(x.entrada)}`)}. ¿Fueron en efectivo?`)
  add(a.adelantoFueraDeBloque.length, () => `<b>Adelantos anotados fuera del bloque ADELANTO:</b> ${enLinea(a.adelantoFueraDeBloque, (x: any) => `"${esc(x.desc)}" ${$(x.monto)} del ${ddmm(x.fecha)} en ${x.bloque} (fila ${x.fila})`)}. Así no se descuentan de la liquidación.`)
  add(a.gastosMPSinEgreso.length, () => `<b>Gastos anotados como Mercado Pago que MP no muestra${mp.cbu.leido ? ' (ni por CBU)' : ''}:</b> ${enLinea(a.gastosMPSinEgreso, (x: any) => `${esc(x.desc)} ${$(x.monto)} (${ddmm(x.fecha)})`)}.${mp.cbu.leido ? ' ¿Fueron en efectivo?' : ' Si salieron por CBU/CVU es normal.'}`)
  add(Math.abs(difComMP) > 500, () => `<b>Comisión de Mercado Pago:</b> MP cobró ${$(mp.comisionMP)} y hay anotado ${$(mp.comisionMPAnotada)} (diferencia ${$(difComMP)}).`)
  add(liqMal.length, () => `<b>Liquidación mensual que no coincide con las filas:</b> ${liqMal.map(p => `${esc(p.nombre)} ${p.falta ? 'no está' : `comisión ${$(p.comision)} en filas vs ${$(p.liqComision)} en la liquidación`}`).join(' · ')}.`)
  add(contabMal.length, () => `<b>RESUMEN ANUAL distinto de la agenda:</b> ${contabMal.map(c => `${esc(c.concepto)} ${$(c.resumen)} vs ${$(c.agenda)}`).join(' · ')}.`)
  add(pl.errores.length, () => `<b>Errores de fórmula:</b> ${pl.errores.map(e => `${e.planilla} › ${esc(e.hoja)} ${e.celdas.join(', ')}${e.total > e.celdas.length ? ` y ${e.total - e.celdas.length} más` : ''} (${e.valor})`).join(' · ')}.`)
  add(pl.problemas.length, () => `<b>Planillas desactualizadas:</b> ${pl.problemas.map(p => `${p.planilla} › ${esc(p.hoja)} ${p.donde}: ${esc(p.problema)}`).join(' · ')}.`)
  add(a.textoNoNumero.length, () => `<b>Valores que no suman (texto en vez de número):</b> ${enLinea(a.textoNoNumero, (x: any) => `${x.hoja} f${x.fila} "${esc(x.valor)}"`)}.`)
  add(a.comMal.length, () => `<b>Comisión mal calculada:</b> ${enLinea(a.comMal, (x: any) => `${v(x)} ${$(x.comision)}, debería ser ${$(x.esperado)}`)}.`)
  add(a.comFalta.length, () => `<b>Comisión incompleta:</b> ${enLinea(a.comFalta, (x: any) => `${v(x)}: ${x.problema}`)}.`)
  const sinCobro = [...new Map([...a.dMayorQueE, ...a.sinEntrada].map((x: any) => [x.hoja + x.fila, x])).values()]
  add(sinCobro.length, () => `<b>Servicios sin cobro o cobrados de menos:</b> ${enLinea(sinCobro, (x: any) => `${v(x)} base ${$(x.d ?? x.base)}, cobrado ${$(x.e ?? x.entrada ?? 0)}`)}. Si fue gift card o sorteo, está bien.`)
  add(a.medioRaro.length, () => `<b>Ventas sin medio de pago:</b> ${enLinea(a.medioRaro, (x: any) => `${v(x)} ${$(x.entrada)} "${esc(x.medio || 'vacío')}"`)}.`)
  add(a.montosRaros.length, () => `<b>Montos fuera de lo normal</b> (¿sobra o falta un cero?): ${enLinea(a.montosRaros, (x: any) => `${v(x)} ${$(x.entrada)}`)}.`)
  add(a.duplicadas.length, () => `<b>Ventas repetidas:</b> ${enLinea(a.duplicadas, (g: any[]) => g.map(v).join(' = '))}.`)
  add(a.enDosHojas.length, () => `<b>Misma clienta y monto en KW y SSR:</b> ${enLinea(a.enDosHojas, (g: any[]) => g.map(v).join(' = '))}.`)
  add(a.saltosFecha.length, () => `<b>Fechas fuera de orden:</b> ${enLinea(a.saltosFecha, (x: any) => `${x.hoja} f${x.fila} (${ddmm(x.antes)} → ${ddmm(x.ahora)})`)}.`)
  add(a.gastosSinFecha.length, () => `<b>Gastos sin fecha:</b> ${enLinea(a.gastosSinFecha, (x: any) => `${x.bloque} f${x.fila} ${esc(x.desc)} ${$(x.monto)}`)}.`)
  const cantAlertas = revisar.length

  // ── Está bien ──
  const bien: string[] = []
  if (!a.cobrosSinVenta.length && !a.ventasMPSinCobro.length) bien.push(`Todos los cobros de Mercado Pago (${mp.cobros}) tienen su venta anotada.`)
  if (!a.egresosSinGasto.length && !a.cbuSinGasto.length) bien.push(mp.cbu.leido ? `Todas las salidas de Mercado Pago están anotadas, también las ${mp.cbu.total} transferencias por CBU/CVU.` : 'Todas las salidas de Mercado Pago que muestra la API están anotadas.')
  if (!liqMal.length) bien.push(`La liquidación mensual coincide con las filas: ${Object.values(r.porProf).sort((x, y) => y.comision - x.comision).map(p => `${esc(p.nombre)} ${$(p.comision)}`).join(' · ')}.`)
  if (!contabMal.length && pl.contab.length) bien.push('El RESUMEN ANUAL coincide con la agenda (ventas, comisiones y gastos del local).')
  if (!a.comMal.length && !a.comFalta.length) bien.push('Las comisiones están bien calculadas.')
  if (Math.abs(difComMP) <= 500) bien.push(`La comisión de Mercado Pago está anotada (${$(mp.comisionMPAnotada)}).`)
  if (!pl.errores.length) bien.push('No hay errores de fórmula en las 3 planillas.')

  // ── Solo informativo ──
  const info: string[] = []
  const porDia = new Map<string, any[]>()
  for (const x of a.pctRaros) { const k = `${x.fecha}|${Math.round(x.pct * 100)}`; porDia.set(k, [...(porDia.get(k) || []), x]) }
  for (const [k, xs] of porDia) info.push(`${ddmm(k.split('|')[0])}: ${xs.length} servicio${xs.length > 1 ? 's' : ''} al ${k.split('|')[1]}% (habitual ${[...new Set(xs.map(x => x.habitual + '%'))].join('/')}). Si fue feriado o día especial, está bien.`)
  const liqPagos = [...mp.pagosLiq, ...mp.cbu.liq]
  if (liqPagos.length) info.push(`Pagos de la liquidación de ${mesAnt}: ${liqPagos.map((x: any) => `${esc(x.prof)} ${$(x.monto)} (${ddmm(x.dia)})`).join(' · ')}.`)
  if (mp.reserva.length) info.push(`Movimientos con la reserva: ${mp.reserva.map(x => `${ddmm(x.dia)} ${$(x.monto)} ${x.entra ? 'rescatado' : 'guardado'}`).join(' · ')}.`)
  if (r.adelantos.length) info.push(`Adelantos: ${r.adelantos.map(x => `${esc(x.desc)} ${$(x.monto)} (${ddmm(x.fecha)})`).join(' · ')}.`)
  if (!mp.cbu.leido) info.push('No se pudo bajar el reporte de dinero de MP: las transferencias por CBU/CVU no se controlaron.')

  const m = r.totales.porMedio
  const html = `<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;color:#111;">
  <h1 style="color:#a21caf;font-size:20px;margin:0 0 2px;">Conciliación ${mesTit} ${r.mes.slice(0, 4)} — Ka Wirth</h1>
  <p style="color:#6b7280;margin:0 0 10px;font-size:12px;">Del 01/${r.mes.slice(5)} al ${ddmm(r.hasta)}. Las 3 planillas contra Mercado Pago. No se modificó nada.</p>
  <p style="font-size:15px;margin:0 0 4px;"><b>${cantAlertas === 0 ? '✅ Todo en orden.' : `⚠️ ${cantAlertas} cosa${cantAlertas === 1 ? '' : 's'} para revisar.`}</b></p>
  ${h2('Lo más destacado')}
  <table style="border-collapse:collapse;width:100%;font-size:14px;">
  ${fila('<b>Ventas</b>', `<b>${$(r.totales.ventas)}</b>${variacion != null ? ` <span style="color:${variacion >= 0 ? '#15803d' : '#b91c1c'};font-size:12px;">${variacion >= 0 ? '+' : ''}${variacion.toFixed(1).replace('.', ',')}% vs ${mesAnt}</span>` : ''}`)}
  ${fila('&nbsp;&nbsp;KW · SSR', `${$(r.totales.porHoja.KW)} · ${$(r.totales.porHoja.SSR)}`)}
  ${fila('&nbsp;&nbsp;Efectivo · Mercado Pago', `${$(m.Efectivo || 0)} · ${$(m.MercadoPago || 0)}`)}
  ${fila('Comisiones', $(Object.values(r.porProf).reduce((s, p) => s + p.comision, 0)) + (liqMal.length ? ' ⚠️' : ' ✅'))}
  ${fila('Gastos local · casa · adelantos', `${$(r.totales.gastosPorBloque.LOCAL || 0)} · ${$(r.totales.gastosPorBloque.CASA || 0)} · ${$(r.totales.gastosPorBloque.ADELANTO || 0)}`)}
  ${fila('<b>Mercado Pago: disponible esperado</b>', `<b>${$(mp.caja.esperado)}</b>`)}
  </table>
  <p style="margin:2px 0 0;color:#6b7280;font-size:11px;">El disponible esperado sale de lo anotado; si la app de MP muestra lo mismo (±$10.000), está todo anotado.</p>
  ${cantAlertas ? h2('Para revisar') + lista(revisar) : ''}
  ${bien.length ? h2('Está bien') + lista(bien.map(b => '✅ ' + b)) : ''}
  ${info.length ? h2('Solo informativo') + lista(info) : ''}
  <p style="color:#9ca3af;font-size:11px;margin-top:24px;border-top:1px solid #f3e8ff;padding-top:8px;">
  Generado automáticamente el ${new Date().toLocaleString('es-AR', { timeZone: TZ, hourCycle: 'h23' })}. Meses cerrados no se revisan.</p></div>`
  return { asunto: `Conciliación ${mesTit} ${r.mes.slice(0, 4)} — Ka Wirth${cantAlertas ? ` (${cantAlertas} para revisar)` : ' ✅'}`, html, cantAlertas }
}
