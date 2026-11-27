import { CalendarioView } from '@/components/calendario/CalendarioView'
import { AsistenteFlotante } from '@/components/asistente/AsistenteFlotante'

export default function CalendarioPage() {
  return (
    <div className="space-y-4">
      <CalendarioView />
      <AsistenteFlotante />
    </div>
  )
}
