import type { Metadata } from 'next'
import { CategoryTile } from '@/components/shop/category-tile'
import { Wrap } from '@/components/shells/store-shell'
import { ErrorState } from '@/components/ui/states'
import { listCategories } from '@/server/modules/shop/queries'

export const metadata: Metadata = {
  title: 'All categories',
  description: 'Everything you can buy on Creed, from foodstuff and fashion to building materials.',
  alternates: { canonical: '/categories' },
}

export default async function CategoriesPage() {
  const categories = await listCategories()
  return (
    <Wrap className="pb-4 pt-3 lg:pt-10">
      <h1 className="text-2xl font-bold sm:text-3xl">All categories</h1>
      {categories.length === 0 ? (
        <div className="mt-6">
          <ErrorState />
        </div>
      ) : (
        <ul className="mt-6 grid grid-cols-3 gap-x-3 gap-y-7 sm:grid-cols-5 lg:grid-cols-8">
          {categories.map((c, i) => (
            <li key={c.slug}>
              <CategoryTile slug={c.slug} name={c.name} photo={c.photo} eager={i < 12} />
            </li>
          ))}
        </ul>
      )}
    </Wrap>
  )
}
