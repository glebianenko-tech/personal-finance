import type { ComponentProps } from 'react'
import { Input } from '@/components/ui/input'

type FormFieldProps = Omit<ComponentProps<typeof Input>, 'aria-invalid' | 'aria-describedby'> & {
  id: string
  label: string
  description?: string
  error?: string
}

export function FormField({ id, label, description, error, ...props }: FormFieldProps) {
  const hintId = description ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ')

  return (
    <div className="grid min-w-0 gap-2 wrap-anywhere">
      <label htmlFor={id} className="font-medium">
        {label}
        {props.required && <span aria-hidden="true"> *</span>}
      </label>
      <Input
        {...props}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
      />
      {description && <p id={hintId} className="text-sm text-muted-foreground">{description}</p>}
      {error && <p id={errorId} role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  )
}
