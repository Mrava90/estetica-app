/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Conciliacion mensual del local — SOLO LECTURA.
 *
 * Cruza la planilla "Nueva Agenda 2026" (KW, SSR, Gastos, Liquidacion mensual,
 * Resumen caja diaria) contra Mercado Pago (API) y arma un informe HTML.
 * Es el mismo criterio que los scripts de auditoria de kawirth-backup
 * (nov-auditoria.cjs). NUNCA escribe en la planilla.
 *
 * Limites conocidos de la API de MP: no muestra transferencias por CBU/CVU ni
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

// ── conciliacion ─────────────────────────────────────────
export async function conciliar(sb: SupabaseClient, mes: string, hasta: string) {
  const EN = (f: string | null) => !!f && f.startsWith(mes) && f <= hasta
  const MPH = { Authorization: 'Bearer ' + process.env.MP_ACCESS_TOKEN }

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
  const reserva = aprob.filter(esReserva).map(p => ({ dia: diaAR(p.date_approved || p.date_created), hora: horaAR(p.date_approved || p.date_created), monto: p.transaction_amount, entra: p.collector_id === me.id, sentido: p.collector_id === me.id ? 'sale de la reserva a la cuenta' : 'va a la reserva' }))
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
      if (d != null && d > (entrada ?? 0) && !(entrada && entrada / d >= 0.8)) dMayorQueE.push({ hoja: tab, fila: i + 1, fecha: cur, cliente, servicio: String(r[2] || '').trim(), d, e: entrada })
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
  const gastosMPSinEgreso = gastosMes.filter((x, k) => !usadoG.has(k) && /mercado/i.test(x.medio) && !esComisionMP(x))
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
  const sinEntrada = ventas.filter(v => v.cliente && !(v.entrada > 0))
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
    egresosSinGasto: suma(egresosSinGasto, e => e.monto),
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
      ventasMPPlanilla: suma(vMP, v => v.entrada), gastosMPPlanilla: suma(gastosMes.filter(x => /mercado/i.test(x.medio)), x => x.monto),
    },
    porProf, liqMes, liqControl, adelantos, planillas,
    alertas: { cobrosSinVenta, ventasMPSinCobro, egresosSinGasto, gastosMPSinEgreso, comMal, comFalta, pctRaros, duplicadas, enDosHojas, medioRaro, sinEntrada, montosRaros, dMayorQueE, saltosFecha, gastosSinFecha, textoNoNumero },
  }
}

// ── informe HTML ─────────────────────────────────────────
type R = Awaited<ReturnType<typeof conciliar>>
const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const td = (s: any, right = false) => `<td style="padding:4px 8px;border-bottom:1px solid #eee;${right ? 'text-align:right;white-space:nowrap;' : ''}">${s}</td>`
const tabla = (cab: string[], filas: any[][], derecha: number[] = []) => filas.length === 0 ? '' :
  `<table style="border-collapse:collapse;width:100%;font-size:13px;margin:6px 0 14px;"><tr>${cab.map((c, i) => `<th style="text-align:${derecha.includes(i) ? 'right' : 'left'};padding:4px 8px;background:#fdf2f8;color:#831843;">${c}</th>`).join('')}</tr>${filas.map(f => `<tr>${f.map((c, i) => td(c, derecha.includes(i))).join('')}</tr>`).join('')}</table>`
const h2 = (t: string) => `<h2 style="color:#a21caf;font-size:17px;margin:24px 0 6px;">${t}</h2>`
const alerta = (titulo: string, nota: string, cab: string[], filas: any[][], der: number[] = []) => filas.length === 0 ? '' :
  `<h3 style="font-size:14px;margin:16px 0 2px;">⚠️ ${titulo} (${filas.length})</h3>${nota ? `<p style="margin:0;color:#6b7280;font-size:12px;">${nota}</p>` : ''}${tabla(cab, filas, der)}`

export function armarInforme(r: R): { asunto: string; html: string; cantAlertas: number } {
  const a = r.alertas
  const mesTit = r.nombreMes.charAt(0).toUpperCase() + r.nombreMes.slice(1)
  const variacion = r.totales.mesAnterior ? (r.totales.ventas / r.totales.mesAnterior - 1) * 100 : null
  const pl = r.planillas
  const bloques = [
    alerta('Errores en las planillas', 'Celdas que muestran un error en cualquier pestaña de las 3 planillas (las copias por IMPORTRANGE no se cuentan: el error está en el original).', ['Planilla', 'Pestaña', 'Error', 'Celdas'],
      pl.errores.map(e => [e.planilla, esc(e.hoja), e.valor, e.celdas.join(', ') + (e.total > e.celdas.length ? ` y ${e.total - e.celdas.length} más` : '')])),
    alerta('Planillas desactualizadas o con fórmulas mal armadas', '', ['Planilla', 'Pestaña', 'Dónde', 'Problema'], pl.problemas.map(p => [p.planilla, esc(p.hoja), p.donde, esc(p.problema)])),
    alerta('Comisión de Mercado Pago sin anotar', 'Lo que cobró MP de comisión según la API contra la fila "Comisiones MP" de Gastos.', ['Según MP', 'Anotada', 'Diferencia'],
      Math.abs(r.mp.comisionMP - r.mp.comisionMPAnotada) > 500 ? [[$(r.mp.comisionMP), $(r.mp.comisionMPAnotada), $(r.mp.comisionMP - r.mp.comisionMPAnotada)]] : [], [0, 1, 2]),
    alerta('Liquidación mensual: profesionales que faltan o no coinciden', 'Comparado contra la suma de sus filas en KW + SSR.', ['Profesional', 'Ventas filas', 'Ventas liq.', 'Comisión filas', 'Comisión liq.'],
      r.liqControl.filter(p => p.falta || Math.abs((p.liqVentas ?? 0) - p.ventas) > 1 || Math.abs((p.liqComision ?? 0) - p.comision) > 1).map(p => [esc(p.nombre) + (p.falta ? ' <b>(no está)</b>' : ''), $(p.ventas), $(p.liqVentas), $(p.comision), $(p.liqComision)]), [1, 2, 3, 4]),
    alerta('Valores que no suman (texto o error de fórmula)', 'Un número con coma decimal queda como texto (en esta planilla el decimal es punto); #VALUE! suele ser una celda con texto donde va un número.', ['Hoja', 'Fila', 'Valor', 'Detalle'], a.textoNoNumero.map(x => [x.hoja, x.fila, esc(x.valor), esc(x.desc || '')])),
    alerta('Cobros de Mercado Pago sin venta en la planilla', '', ['Día', 'Hora', 'Monto', 'Canal', 'Pagador', 'Pista'], a.cobrosSinVenta.map(c => [ddmm(c.dia), c.hora, $(c.bruto), c.canal, esc(c.pagador), esc(c.pista)]), [2]),
    alerta('Ventas anotadas como Mercado Pago sin cobro', '', ['Hoja', 'Fila', 'Día', 'Clienta', 'Monto'], a.ventasMPSinCobro.map(v => [v.hoja, v.fila, ddmm(v.fecha), esc(v.cliente), $(v.entrada)]), [4]),
    alerta('Salidas de Mercado Pago sin gasto anotado', 'Ya se descontaron los pagos de la liquidación del mes anterior y los movimientos con la reserva. Lo que queda falta anotarlo en Gastos.', ['Día', 'Monto', 'Descripción', 'Tipo'], a.egresosSinGasto.map(e => [ddmm(e.dia), $(e.monto), esc(e.desc), e.tipoOp]), [1]),
    alerta('Gastos anotados como Mercado Pago que la API no muestra', 'Normal si salieron por CBU/CVU (la API no las ve): confirmar en la app de MP.', ['Bloque', 'Fila', 'Día', 'Descripción', 'Monto'], a.gastosMPSinEgreso.map(x => [x.bloque, x.fila, ddmm(x.fecha), esc(x.desc), $(x.monto)]), [4]),
    alerta('Base (D) mayor que lo cobrado (E)', 'Los descuentos de hasta 20% sobre lista no se marcan (son válidos). Estos cobraron mucho menos o nada.', ['Hoja', 'Fila', 'Día', 'Clienta', 'Servicio', 'D', 'E'], a.dMayorQueE.map(x => [x.hoja, x.fila, ddmm(x.fecha), esc(x.cliente), esc(x.servicio), $(x.d), $(x.e)]), [5, 6]),
    alerta('Comisión mal calculada', '', ['Hoja', 'Fila', 'Día', 'Clienta', 'Prof.', '%', 'Comisión', 'Esperada'], a.comMal.map(v => [v.hoja, v.fila, ddmm(v.fecha), esc(v.cliente), esc(v.prof), Math.round(v.pct * 100) + '%', $(v.comision), $(v.esperado)]), [6, 7]),
    alerta('Comisión incompleta', '', ['Hoja', 'Fila', 'Día', 'Clienta', 'Problema'], a.comFalta.map(v => [v.hoja, v.fila, ddmm(v.fecha), esc(v.cliente), v.problema])),
    alerta('Porcentaje distinto al habitual', 'Puede ser a propósito (días especiales).', ['Hoja', 'Fila', 'Día', 'Clienta', 'Prof.', '%', 'Habitual'], a.pctRaros.map(v => [v.hoja, v.fila, ddmm(v.fecha), esc(v.cliente), esc(v.prof), Math.round(v.pct * 100) + '%', v.habitual + '%'])),
    alerta('Ventas sin medio de pago o medio raro', '', ['Hoja', 'Fila', 'Día', 'Clienta', 'Monto', 'Medio'], a.medioRaro.map(v => [v.hoja, v.fila, ddmm(v.fecha), esc(v.cliente), $(v.entrada), esc(v.medio || '(vacío)')]), [4]),
    alerta('Ventas sin monto cobrado', 'Si es un sorteo, está bien.', ['Hoja', 'Fila', 'Día', 'Clienta', 'Servicio', 'Base'], a.sinEntrada.map(v => [v.hoja, v.fila, ddmm(v.fecha), esc(v.cliente), esc(v.servicio), $(v.base)]), [5]),
    alerta('Montos fuera de lo normal', 'Más de $90.000 o menos de $5.000: revisar si sobra o falta un cero.', ['Hoja', 'Fila', 'Día', 'Clienta', 'Servicio', 'Monto'], a.montosRaros.map(v => [v.hoja, v.fila, ddmm(v.fecha), esc(v.cliente), esc(v.servicio), $(v.entrada)]), [5]),
    alerta('Ventas repetidas', '', ['Filas'], a.duplicadas.map(x => [x.map((v: any) => `${v.hoja} f${v.fila} ${ddmm(v.fecha)} ${esc(v.cliente)} ${$(v.entrada)}`).join(' / ')])),
    alerta('Misma clienta y monto en KW y SSR', '', ['Filas'], a.enDosHojas.map(x => [x.map((v: any) => `${v.hoja} f${v.fila} ${ddmm(v.fecha)} ${esc(v.cliente)} ${$(v.entrada)}`).join(' / ')])),
    alerta('Fechas fuera de orden', '', ['Hoja', 'Fila', 'Antes', 'Ahora'], a.saltosFecha.map(x => [x.hoja, x.fila, ddmm(x.antes), ddmm(x.ahora)])),
    alerta('Gastos sin fecha', '', ['Bloque', 'Fila', 'Descripción', 'Monto'], a.gastosSinFecha.map(x => [x.bloque, x.fila, esc(x.desc), $(x.monto)]), [3]),
  ].filter(Boolean)
  const cantAlertas = bloques.length

  const html = `<div style="font-family:Arial,sans-serif;max-width:760px;margin:0 auto;color:#111;">
  <h1 style="color:#a21caf;font-size:21px;margin:0 0 4px;">Conciliación ${mesTit} ${r.mes.slice(0, 4)} — Ka Wirth Villa Ballester</h1>
  <p style="color:#6b7280;margin:0 0 12px;font-size:13px;">Del 01/${r.mes.slice(5)} al ${ddmm(r.hasta)} (último día operativo según el calendario). Revisa Nueva Agenda, PLANILLAS BALLESTER y RESUMEN ANUAL contra Mercado Pago. Solo lectura: no se modificó ninguna planilla.</p>
  <p style="font-size:15px;margin:0 0 6px;"><b>${cantAlertas === 0 ? '✅ Sin diferencias para revisar.' : `⚠️ ${cantAlertas} tema${cantAlertas === 1 ? '' : 's'} para revisar (abajo).`}</b></p>
  ${h2('Resumen del mes')}
  ${tabla(['Concepto', 'Monto'], [
    ['<b>Ventas totales</b>', `<b>${$(r.totales.ventas)}</b>`],
    ['&nbsp;&nbsp;KW', $(r.totales.porHoja.KW)], ['&nbsp;&nbsp;SSR', $(r.totales.porHoja.SSR)],
    ...Object.entries(r.totales.porMedio).map(([k, v]) => ['&nbsp;&nbsp;' + esc(k), $(v)]),
    [`Mismo período del mes anterior`, `${$(r.totales.mesAnterior)}${variacion != null ? ` (${variacion >= 0 ? '+' : ''}${variacion.toFixed(1).replace('.', ',')}%)` : ''}`],
    ...Object.entries(r.totales.gastosPorBloque).map(([k, v]) => ['Gastos ' + k.toLowerCase(), $(v)]),
    ['Resumen caja diaria — efectivo', $(r.totales.resumenEf)], ['Resumen caja diaria — Mercado Pago', $(r.totales.resumenMP)],
  ], [1])}
  ${h2('Profesionales')}
  ${tabla(['Profesional', 'Servicios', 'Ventas', 'Comisión', 'En liquidación'], [
    ...Object.values(r.porProf).sort((a, b) => b.ventas - a.ventas).map(p => {
      const l = r.liqControl.find(x => x.nombre === p.nombre)
      return [esc(p.nombre), p.filas, $(p.ventas), $(p.comision), l?.falta ? '❌ falta' : (Math.abs((l?.liqComision ?? 0) - p.comision) > 1 ? `⚠️ ${$(l?.liqComision)}` : '✅')]
    }),
    ...r.liqMes.filter(l => /fabi/i.test(l.prof)).map(l => ['Fabi (fijo)', '', '', $(l.comisiones), '✅']),
  ], [1, 2, 3])}
  ${r.adelantos.length ? `<p style="font-size:13px;margin:0;">Adelantos: ${r.adelantos.map(x => `${esc(x.desc)} ${$(x.monto)} (${ddmm(x.fecha)})`).join(' · ')}</p>` : ''}
  ${h2('Mercado Pago')}
  ${tabla(['Concepto', 'Monto'], [
    [`Cobros (${r.mp.cobros})`, $(r.mp.totCobros)], [`Salidas visibles en la API (${r.mp.egresos})`, $(r.mp.totEgresos)],
    ['Comisión de MP (aprox., API)', $(r.mp.comisionMP)],
    ['Ventas anotadas como MP en la planilla', $(r.mp.ventasMPPlanilla)], ['Gastos anotados como MP en la planilla', $(r.mp.gastosMPPlanilla)],
    ...(r.mp.reserva.length ? [[`Movimientos con la reserva (${r.mp.reserva.length})`, r.mp.reserva.map(x => `${ddmm(x.dia)} ${$(x.monto)} ${x.sentido}`).join('<br>')]] : []),
    ...(r.mp.pagosLiq.length ? [['Pagos de la liquidación del mes anterior', r.mp.pagosLiq.map(x => `${ddmm(x.dia)} ${esc(x.prof)} ${$(x.monto)}`).join('<br>')]] : []),
  ], [1])}
  <h3 style="font-size:14px;margin:14px 0 2px;">Caja de Mercado Pago: lo que debería mostrar la app</h3>
  <p style="margin:0;color:#6b7280;font-size:12px;">Partiendo de lo anotado en la planilla. Compará el resultado con el disponible de la app: si coincide (±$10.000), está todo anotado. Ojo: la API a veces no muestra lo que se pasa a la reserva; si la app da menos, revisá esos pases.</p>
  ${tabla(['Concepto', 'Monto'], [
    ['Saldo inicial MP (PARAMETROS del RESUMEN ANUAL)', $(r.mp.caja.saldoInicial)],
    ['+ Movimiento MP del mes según la planilla (ventas − gastos)', $(r.mp.caja.planilla)],
    ['+ Rescates de la reserva', $(r.mp.caja.rescates)], ['− Pasado a la reserva', $(-r.mp.caja.aReserva)],
    ['− Pagos de la liquidación del mes anterior', $(-r.mp.caja.pagosLiq)],
    ['− Comisión de MP sin anotar', $(-r.mp.caja.comisionNoAnotada)],
    ['+ Cobros sin venta anotada', $(r.mp.caja.cobrosSinVenta)], ['− Salidas sin gasto anotado', $(-r.mp.caja.egresosSinGasto)],
    ['<b>Disponible esperado en la app</b>', `<b>${$(r.mp.caja.esperado)}</b>`],
  ], [1])}
  ${h2('Contabilidad (RESUMEN ANUAL) contra la agenda')}
  ${tabla(['Concepto', 'RESUMEN ANUAL', 'Agenda', ''], pl.contab.map(c => [c.concepto, $(c.resumen), $(c.agenda), c.resumen != null && Math.abs(c.resumen - c.agenda) > 1 ? '⚠️' : '✅']), [1, 2])}
  ${cantAlertas ? h2('Para revisar') + bloques.join('') : ''}
  <p style="color:#9ca3af;font-size:11px;margin-top:28px;border-top:1px solid #f3e8ff;padding-top:10px;">
  Generado automáticamente por la app el ${new Date().toLocaleString('es-AR', { timeZone: TZ, hourCycle: 'h23' })}.
  La API de Mercado Pago no muestra transferencias por CBU/CVU ni rendimientos de la reserva; para la comisión exacta usar el export de liquidaciones.
  Meses cerrados y filas de otros meses no se revisan.</p></div>`
  return { asunto: `Conciliación ${mesTit} ${r.mes.slice(0, 4)} — Ka Wirth${cantAlertas ? ` (${cantAlertas} para revisar)` : ' ✅'}`, html, cantAlertas }
}
