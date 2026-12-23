import type { Metadata } from 'next'
import { CategoryForm } from '@/components/admin/category-forms'
import { PageHeader } from '@/components/ui/card'
import { SettingRow } from '@/components/vendor/setting-row'
import { categoryIcon } from '@/lib/category-look'
import { listAdminCategories } from '@/server/modules/admin/queries'

export const metadata: Metadata = { title: 'Categories' }

export default async function Categories() {
  const rows = await listAdminCategories()
  return (
    <>
      <PageHeader
        title="Categories"
        subtitle="How customers find their way, and what shops choose from."
      />
      <div className="mb-8 overflow-hidden rounded-[1.35rem] border border-line bg-card">
        <SettingRow id="add" icon="plus" title="Add a category" value="It shows at once">
          <CategoryForm key={rows.length} />
        </SettingRow>
      </div>
      <div className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
        {rows.map((c) => (
          <SettingRow
            key={c.id}
            id={c.slug}
            icon={categoryIcon(c.slug)}
            title={c.name}
            value={c.is_active ? 'Shown' : 'Not shown'}
          >
            <CategoryForm category={c} />
          </SettingRow>
        ))}
      </div>
    </>
  )
}
