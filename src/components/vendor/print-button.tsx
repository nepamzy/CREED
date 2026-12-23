'use client'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'

export function PrintButton({ label }: { label: string }) {
  return (
    <Button type="button" onClick={() => window.print()} className="print:hidden">
      <Icon name="printer" size={20} /> {label}
    </Button>
  )
}
