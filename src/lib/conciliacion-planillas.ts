/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Revisión de las 3 planillas del local para la conciliación mensual — SOLO LECTURA.
 *
 *  - Nueva Agenda 2026     (donde se carga todo: SSR, Gastos, liquidaciones; KW viene de Ballester)
 *  - PLANILLAS BALLESTER   (CAJA DIARIA de KW, MENSUAL, LIQUIDACIONES, RESUMEN CAJA DIARIA)
 *  - RESUMEN ANUAL KAWIRTH (contabilidad: hoja del año + DASHBOARD + PARAMETROS)
 *
 * Busca: celdas con error (#REF!, #VALUE!, …) en todas las pestañas, bloques del mes
 * que apuntan a otro mes, hojas que no llegan al fin de mes, comisiones escritas a mano
 * en lugar de fórmula, poco espacio para seguir cargando, y que la contabilidad
 * (RESUMEN ANUAL) coincida con lo cargado en la agenda.
 */
export const PLANILLAS = {
  agenda: { id: '1ope2NNzKTwp43CT8p5dW4MXGD4KUPZVBXJnwfnBTYt4', nombre: 'Nueva Agenda' },
  ballester: { id: '14mmhvNWsTSycquRwZOifRO9sbv3vafQ3rTahnFM1GVI', nombre: 'PLANILLAS BALLESTER' },
  resumen: { id: '1mXNIMVwrdieCfexyBfXV18GdpEI65vJVo3yRntOIfDY', nombre: 'RESUMEN ANUAL' },
} as const

type Render = 'FORMULA' | 'FORMATTED_VALUE' | 'UNFORMATTED_VALUE'
export type Lector = {
  rango: (id: string, rango: string, render: Render, fechasSerial?: boolean) => Promise<any[][]>
  varios: (id: string, rangos: string[], render: Render) => Promise<any[][][]>
  pestanias: (id: string) => Promise<string[]>
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const norm = (s: any) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 /]/g, ' ').replace(/\s+/g, ' ').trim()
const col = (j: number) => (j >= 26 ? String.fromCharCode(64 + Math.floor(j / 26)) : '') + String.fromCharCode(65 + (j % 26))
const serialISO = (n: any) => typeof n === 'number' && n > 40000 && n < 60000 ? new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 864e5).toISOString().slice(0, 10) : null
const ultimoDiaMes = (mes: string) => { const [y, m] = mes.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
const mesSiguiente = (mes: string) => { const [y, m] = mes.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}` }
const esFormula = (v: any) => typeof v === 'string' && v.startsWith('=')
const ERROR = /^#(REF!|VALUE!|N\/A|ERROR!|DIV\/0!|NAME\?|NUM!|NULL!)/
const q = (t: string) => `'${t.replace(/'/g, "''")}'`

export type Problema = { planilla: string; hoja: string; donde: string; problema: string }
export type ErrorCelda = { planilla: string; hoja: string; celdas: string[]; valor: string; total: number }

export async function revisarPlanillas(L: Lector, ctx: {
  mes: string; hasta: string
  ventas: any[]                         // filas KW+SSR del mes (de la agenda)
  porProf: Record<string, { nombre: string; ventas: number; comision: number }>
  gastosLocal: number
}) {
  const nombreMes = MESES[+ctx.mes.slice(5) - 1], finMes = ultimoDiaMes(ctx.mes)
  const nombreSig = MESES[+mesSiguiente(ctx.mes).slice(5) - 1]
  const problemas: Problema[] = []
  const errores: ErrorCelda[] = []
  const P = (pl: { nombre: string }, hoja: string, donde: string, problema: string) => problemas.push({ planilla: pl.nombre, hoja, donde, problema })

  // 1. Errores en TODAS las pestañas de las 3 planillas (las que son copia por IMPORTRANGE/QUERY se saltean: el error está en el original)
  for (const pl of Object.values(PLANILLAS)) {
    let tabs: string[] = []
    try { tabs = await L.pestanias(pl.id) } catch (e) { P(pl, '-', '-', `no se pudo abrir la planilla (${(e as Error).message})`); continue }
    const a1 = await L.varios(pl.id, tabs.map(t => `${q(t)}!A1`), 'FORMULA')
    const propias = tabs.filter((_, k) => !/^=\s*(IMPORTRANGE|QUERY)\(/i.test(String(a1[k]?.[0]?.[0] || '')))
    const vals = await L.varios(pl.id, propias.map(q), 'FORMATTED_VALUE')
    propias.forEach((t, k) => {
      const porValor = new Map<string, string[]>()
      ;(vals[k] || []).forEach((r, i) => (r || []).forEach((v: any, j: number) => {
        if (ERROR.test(String(v))) { const key = String(v).match(ERROR)![0]; porValor.set(key, [...(porValor.get(key) || []), col(j) + (i + 1)]) }
      }))
      for (const [valor, celdas] of porValor) errores.push({ planilla: pl.nombre, hoja: t, celdas: celdas.slice(0, 12), valor, total: celdas.length })
    })
  }

  // 2. Nueva Agenda — Liquidacion mensual: bloque del mes con fórmulas que apuntan a otro mes, y bloque del mes siguiente
  const ag = PLANILLAS.agenda
  const [lmF, lmV] = await Promise.all([L.rango(ag.id, "'Liquidacion mensual'!A1:H600", 'FORMULA'), L.rango(ag.id, "'Liquidacion mensual'!A1:H600", 'FORMATTED_VALUE')])
  const filasMes = (v: any[][], nombre: string) => v.map((r, i) => norm(r?.[0]) === nombre ? i + 1 : 0).filter(Boolean)
  const bloque = filasMes(lmV, nombreMes)
  if (!bloque.length) P(ag, 'Liquidacion mensual', '-', `no hay bloque de ${nombreMes}`)
  for (const r of bloque) (lmF[r - 1] || []).forEach((f: any, j: number) => {
    if (!esFormula(f)) return
    for (const m of String(f).matchAll(/\$A\$(\d*)/g)) {
      if (!m[1]) { P(ag, 'Liquidacion mensual', col(j) + r, 'referencia rota ($A$ sin fila)'); break }
      if (!bloque.includes(+m[1])) { P(ag, 'Liquidacion mensual', col(j) + r, `usa la fecha de la fila ${m[1]} (${lmV[+m[1] - 1]?.[0] || '?'}), no la de ${nombreMes}`); break }
    }
  })
  if (!filasMes(lmV, nombreSig).length) P(ag, 'Liquidacion mensual', '-', `todavía no está armado el bloque de ${nombreSig}`)
  const nombresLM = new Set(bloque.map(r => norm(lmV[r - 1]?.[1])).filter(Boolean))
  for (const [k, p] of Object.entries(ctx.porProf)) if (!nombresLM.has(k) && !(k === 'cami' && nombresLM.has('camila')))
    P(ag, 'Liquidacion mensual', '-', `${p.nombre} tiene ventas en ${nombreMes} y no está en el bloque`)

  // 3. Nueva Agenda — Liquidacion Diaria: tiene que llegar a fin de mes, con todas las profesionales, y sumar lo mismo
  const ld = await L.rango(ag.id, "'Liquidacion Diaria'!M:P", 'UNFORMATTED_VALUE', true)
  let maxLD = ''
  const ldProf: Record<string, number> = {}
  for (const r of ld) { const f = serialISO(r?.[1]); if (!f) continue; if (f > maxLD) maxLD = f; if (f.startsWith(ctx.mes) && f <= ctx.hasta) { const k = norm(r[0]); ldProf[k] = (ldProf[k] || 0) + (typeof r[3] === 'number' ? r[3] : 0) } }
  if (maxLD < finMes) P(ag, 'Liquidacion Diaria', '-', `termina el ${maxLD ? maxLD.slice(8) + '/' + maxLD.slice(5, 7) : '?'}: no llega a fin de mes`)
  for (const [k, p] of Object.entries(ctx.porProf)) {
    const kk = k === 'cami' && ldProf.camila != null ? 'camila' : k
    if (ldProf[kk] == null) P(ag, 'Liquidacion Diaria', '-', `${p.nombre} no tiene filas en ${nombreMes}`)
  }

  // 4. Resumen de caja diaria (agenda y Ballester) hasta fin de mes; PORCENTAJE con el mes
  const maxFecha = (rows: any[][]) => rows.reduce((m, r) => { const f = serialISO(r?.[0]); return f && f > m ? f : m }, '')
  const ra = maxFecha(await L.rango(ag.id, "'Resumen caja diaria'!A:A", 'UNFORMATTED_VALUE', true))
  if (ra < finMes) P(ag, 'Resumen caja diaria', '-', `termina el ${ra.slice(8)}/${ra.slice(5, 7)}: no llega a fin de mes`)
  const bl = PLANILLAS.ballester
  const rb = maxFecha(await L.rango(bl.id, "'RESUMEN CAJA DIARIA'!A:A", 'UNFORMATTED_VALUE', true))
  if (rb < finMes) P(bl, 'RESUMEN CAJA DIARIA', '-', `termina el ${rb.slice(8)}/${rb.slice(5, 7)}: no llega a fin de mes`)
  const pc = await L.rango(ag.id, "'PORCENTAJE'!A1:A60", 'UNFORMATTED_VALUE', true)
  if (!pc.some(r => serialISO(r?.[0])?.startsWith(ctx.mes))) P(ag, 'PORCENTAJE', '-', `no tiene fila para ${nombreMes}`)

  // 5. Comisión escrita a mano (sin fórmula) en las filas del mes: SSR (agenda) y CAJA DIARIA (Ballester)
  const manuales = async (pl: { id: string; nombre: string }, hoja: string) => {
    const [fF, fU] = await Promise.all([L.rango(pl.id, `${q(hoja)}!A:I`, 'FORMULA'), L.rango(pl.id, `${q(hoja)}!A:I`, 'UNFORMATTED_VALUE', true)])
    let cur: string | null = null, ultimaConDatos = 0, conFormula = 0
    fU.forEach((r, i) => {
      const f = serialISO(r?.[0]); if (f) cur = f
      if (String(r?.[1] || '').trim() || typeof r?.[4] === 'number') ultimaConDatos = i + 1
      if (i > 0 && cur && cur.startsWith(ctx.mes) && cur <= ctx.hasta && (String(r?.[1] || '').trim()) && r?.[8] !== '' && r?.[8] != null && !esFormula(fF[i]?.[8]))
        P(pl, hoja, 'I' + (i + 1), `comisión escrita a mano (${r[8]}) en lugar de la fórmula — ${String(r[1]).trim()}`)
    })
    fF.forEach((r, i) => { if (i + 1 > ultimaConDatos && esFormula(r?.[8])) conFormula++ })
    if (conFormula < 150) P(pl, hoja, '-', `quedan ${conFormula} filas preparadas con fórmula después de la última carga (fila ${ultimaConDatos}): agregar más`)
  }
  await manuales(ag, 'SSR')
  await manuales(bl, 'CAJA DIARIA')

  // 6. Ballester — MENSUAL y LIQUIDACIONES contra las filas KW del mes
  const kw: Record<string, { nombre: string; ventas: number; comision: number }> = {}
  for (const v of ctx.ventas.filter(v => v.hoja === 'KW' && v.prof)) { const k = norm(v.prof); kw[k] = kw[k] || { nombre: v.prof, ventas: 0, comision: 0 }; kw[k].ventas += v.entrada || 0; kw[k].comision += v.comision || 0 }
  const totKWcom = Object.values(kw).reduce((s, x) => s + x.comision, 0)
  const men = await L.rango(bl.id, "'MENSUAL'!A1:D400", 'UNFORMATTED_VALUE')
  const bm = men.map((r, i) => norm(r?.[0]) === nombreMes ? i : -1).filter(i => i >= 0)
  if (!bm.length) P(bl, 'MENSUAL', '-', `no hay bloque de ${nombreMes}`)
  else {
    for (const [k, x] of Object.entries(kw)) {
      const r = bm.map(i => men[i]).find(r => norm(r[1]) === k)
      if (!r) P(bl, 'MENSUAL', '-', `${x.nombre} tiene ventas KW en ${nombreMes} y no está en el bloque`)
      else if (typeof r[3] === 'number' && Math.abs(r[3] - x.comision) > 1) P(bl, 'MENSUAL', '-', `${x.nombre}: comisión ${Math.round(r[3])} y las filas suman ${Math.round(x.comision)}`)
    }
  }
  if (!men.some(r => norm(r?.[0]) === nombreSig)) P(bl, 'MENSUAL', '-', `todavía no está armado el bloque de ${nombreSig}`)
  const liq = await L.rango(bl.id, "'LIQUIDACIONES'!A1:L800", 'UNFORMATTED_VALUE', true)
  let ultimaDia = -1
  liq.forEach((r, i) => { const f = serialISO(r?.[0]); if (f && f.startsWith(ctx.mes)) ultimaDia = i })
  const tot = ultimaDia >= 0 ? liq.slice(ultimaDia + 1, ultimaDia + 4).find(r => /total mes/i.test(String(r?.[1] || ''))) : null
  if (!tot) P(bl, 'LIQUIDACIONES', '-', `no hay bloque de ${nombreMes}`)
  else {
    const s = [2, 5, 8, 11].reduce((a, j) => a + (typeof tot[j] === 'number' ? tot[j] : 0), 0)
    if (ctx.hasta === finMes && Math.abs(s - totKWcom) > 1) P(bl, 'LIQUIDACIONES', '-', `el TOTAL MES suma ${Math.round(s)} y las comisiones KW del mes ${Math.round(totKWcom)}`)
  }

  // 7. RESUMEN ANUAL — la fila del mes contra lo cargado en la agenda
  const rs = PLANILLAS.resumen, anio = ctx.mes.slice(0, 4)
  const contab: { concepto: string; resumen: number | null; agenda: number; nota: string }[] = []
  let saldoInicialMP: number | null = null
  try {
    const hojaAnio = await L.rango(rs.id, `${q(anio)}!A1:L20`, 'UNFORMATTED_VALUE')
    const fila = hojaAnio.find(r => norm(r?.[0]) === nombreMes)
    if (!fila) P(rs, anio, '-', `no hay fila de ${nombreMes}`)
    else {
      const ventasTot = ctx.ventas.reduce((s, v) => s + (v.entrada || 0), 0)
      const sinProf = ctx.ventas.filter(v => !v.prof && v.entrada > 0)
      const comTot = Object.values(ctx.porProf).reduce((s, p) => s + p.comision, 0)
      const n = (x: any) => typeof x === 'number' ? x : null
      contab.push(
        { concepto: 'Ventas brutas', resumen: n(fila[3]), agenda: ventasTot, nota: sinProf.length ? `Las ventas sin profesional (${sinProf.length}, ${Math.round(sinProf.reduce((s, v) => s + v.entrada, 0)).toLocaleString('es-AR')}: señas, etc.) no entran en la liquidación y por eso no suman en el RESUMEN.` : '' },
        { concepto: 'Comisiones profesionales', resumen: n(fila[4]), agenda: comTot, nota: '' },
        { concepto: 'Gastos local', resumen: n(fila[7]), agenda: ctx.gastosLocal, nota: '' },
      )
      for (const c of contab) if (c.resumen != null && Math.abs(c.resumen - c.agenda) > 1)
        P(rs, anio, nombreMes, `${c.concepto}: el RESUMEN dice ${Math.round(c.resumen).toLocaleString('es-AR')} y la agenda ${Math.round(c.agenda).toLocaleString('es-AR')}${c.nota ? ' — ' + c.nota : ''}`)
    }
    const par = await L.rango(rs.id, "'PARAMETROS'!A1:E20", 'UNFORMATTED_VALUE')
    const pf = par.find(r => norm(r?.[0]) === nombreMes)
    saldoInicialMP = typeof pf?.[4] === 'number' ? pf[4] : 0
  } catch (e) { P(rs, '-', '-', `no se pudo leer (${(e as Error).message})`) }

  return { problemas, errores, contab, saldoInicialMP }
}
