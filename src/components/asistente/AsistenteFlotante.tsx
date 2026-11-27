'use client'
/**
 * Burbuja de consultas rápidas en el calendario (como el botón de WhatsApp): tocás y se abre
 * el panel a un costado; se minimiza y queda ahí. Sin IA (se cambió el chat con Gemini por
 * lento, 27/11/2026).
 * Aparece para todo el personal del local.
 */
import { useEffect, useState } from 'react'
import { Search, Minus, Maximize2 } from 'lucide-react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { isStaffUser } from '@/lib/constants'
import { ConsultasPanel } from './ConsultasPanel'

const ABIERTO = 'asistente-abierto'

export function AsistenteFlotante() {
  const [habilitado, setHabilitado] = useState(false)
  const [abierto, setAbierto] = useState(false)

  useEffect(() => {
    createClient().auth.getUser().then(({ data }) => {
      setHabilitado(isStaffUser(data.user))
      try { setAbierto(localStorage.getItem(ABIERTO) === '1') } catch { /* sin storage */ }
    })
  }, [])
  const cambiar = (v: boolean) => { setAbierto(v); try { localStorage.setItem(ABIERTO, v ? '1' : '0') } catch { /* sin storage */ } }

  if (!habilitado) return null
  return (
    <>
      {/* Panel: en compu, a la derecha abajo; en celular, ocupa la pantalla. Queda montado al minimizar (no se pierde la charla). */}
      <div className={`${abierto ? 'flex' : 'hidden'} fixed z-[60] flex-col overflow-hidden border bg-background shadow-2xl
        inset-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]
        sm:inset-auto sm:bottom-24 sm:right-6 sm:h-[min(640px,calc(100dvh-8rem))] sm:w-[380px] sm:rounded-2xl sm:p-0`}>
        <div className="flex items-center justify-between gap-2 bg-fuchsia-600 px-3 py-2.5 text-white">
          <div className="flex items-center gap-2 font-semibold"><Search className="h-5 w-5" /> Consultas</div>
          <div className="flex items-center gap-1">
            <Link href="/asistente" title="Abrir en pantalla completa" className="hidden rounded-lg p-2 hover:bg-white/15 sm:block"><Maximize2 className="h-4 w-4" /></Link>
            <button type="button" onClick={() => cambiar(false)} title="Minimizar" className="rounded-lg p-2 hover:bg-white/15" aria-label="Minimizar"><Minus className="h-5 w-5" /></button>
          </div>
        </div>
        <div className="min-h-0 flex-1"><ConsultasPanel /></div>
      </div>

      {/* Burbuja: en celular queda arriba del botón "+" del calendario */}
      {!abierto && (
        <button type="button" onClick={() => cambiar(true)} aria-label="Abrir consultas"
          className="fixed bottom-24 right-6 z-[60] flex h-14 w-14 items-center justify-center rounded-full bg-fuchsia-600 text-white shadow-xl transition-transform active:scale-95 hover:bg-fuchsia-700 sm:bottom-6">
          <Search className="h-7 w-7" />
        </button>
      )}
    </>
  )
}
