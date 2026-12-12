import { CircleCheck } from 'lucide-react'
import { Card } from '@/components/ui/card'

export default function App() {
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <Card className="w-full max-w-sm items-center gap-2 py-8 text-center wrap-anywhere">
        <CircleCheck aria-hidden="true" className="mb-2 size-10 text-primary" strokeWidth={1.75} />
        <h1 className="text-heading leading-tight font-semibold">Personal Finance</h1>
        <p className="text-primary">Приложение успешно запущено</p>
      </Card>
    </main>
  )
}
