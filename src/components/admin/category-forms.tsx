'use client'
import { ActionForm } from '@/components/forms/action-form'
import { Input } from '@/components/ui/fields'
import { Switch } from '@/components/ui/switch'
import { saveCategoryAction } from '@/server/modules/admin/actions'
import type { AdminCategory } from '@/server/modules/admin/queries'

export function CategoryForm({ category }: { category?: AdminCategory }) {
  return (
    <ActionForm
      action={saveCategoryAction}
      submitLabel={category ? 'Save' : 'Add this category'}
      variant={category ? 'primary' : 'fresh'}
      announce
    >
      {category && <input type="hidden" name="id" value={category.id} />}
      {category && <input type="hidden" name="slug" value={category.slug} />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Name"
          name="name"
          required
          minLength={2}
          maxLength={60}
          defaultValue={category?.name}
          placeholder="Musical instruments"
        />
        <Input
          label="Place in the list"
          hint="Lower numbers come first."
          name="sort"
          type="number"
          min={0}
          max={9999}
          defaultValue={category?.sort_order ?? 500}
        />
      </div>
      <Switch
        name="active"
        label="Shown in the shop"
        hint="When it is off, shops cannot choose it for new items."
        defaultChecked={category ? category.is_active : true}
      />
    </ActionForm>
  )
}
