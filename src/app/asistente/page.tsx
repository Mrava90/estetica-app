'use client'
/**
 * Asistente interno en pantalla completa (la misma conversación que la burbuja del calendario).
 */
import Link from 'next/link'
import { ChatAsistente } from '@/components/asistente/ChatAsistente'

export default function AsistentePage() {
  return (
    <main className="mx-auto flex h-dvh w-full max-w-md flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <div className="flex items-center justify-between gap-3 px-4 py-2">
        <h1 className="text-xl font-bold text-fuchsia-700">Asistente</h1>
        <Link href="/calendario" className="py-2 text-sm text-muted-foreground underline">Ir al calendario</Link>
      </div>
      <div className="min-h-0 flex-1 border-t"><ChatAsistente /></div>
    </main>
  )
}
