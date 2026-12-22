import type { IconName } from '@/components/ui/icons'

/** Categories with a picture of their own in public/categories. The rest show an icon. */
const PICTURES = new Set([
  'food',
  'groceries',
  'fruits-vegetables',
  'meat-fish',
  'bakery',
  'drinks',
  'clothing',
  'footwear',
  'bags',
  'jewellery',
  'beauty',
  'perfume',
  'phones',
  'computers',
  'electronics',
  'appliances',
  'home-kitchen',
  'books',
  'sports',
  'games',
  'printing',
  'tailoring',
  'laundry',
  'repairs',
  'events',
  'photography',
])
export const categoryPicture = (slug: string) =>
  PICTURES.has(slug) ? `/categories/${slug}.webp` : null

const ICONS: Record<string, IconName> = {
  foodstuff: 'grain',
  fabrics: 'fabric',
  'baby-kids': 'pram',
  furniture: 'sofa',
  'power-solar': 'sun',
  building: 'bricks',
  'auto-parts': 'wheel',
  farm: 'sprout',
  gifts: 'gift',
}
export const categoryIcon = (slug: string): IconName => ICONS[slug] ?? 'grid'
