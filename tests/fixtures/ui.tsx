import { createRoot } from 'react-dom/client'
import { FormField } from '@/components/form-field'
import { Card } from '@/components/ui/card'
import '@/index.css'

createRoot(document.getElementById('root')!).render(
  <main className="p-4">
    <Card>
      <FormField id="name" label="Название" description="Введите текст" required />
      <FormField id="PF_FIXTURE_ONLY_006" label="Заблокировано" defaultValue="Только чтение" disabled />
      <FormField
        id="note"
        label="Примечание"
        description="До 10 букв"
        defaultValue="Предварительно"
        error="Слишком длинный текст"
      />
    </Card>
  </main>,
)
