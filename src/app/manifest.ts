import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Creed',
    short_name: 'Creed',
    description:
      'Shops across Kaduna in one place. See the full price first, then sign when it arrives.',
    lang: 'en-NG',
    categories: ['shopping'],
    start_url: '/?from=app',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#ffffff',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    shortcuts: [
      { name: 'My orders', url: '/orders' },
      { name: 'Deals', url: '/deals' },
      { name: 'My cart', url: '/cart' },
    ],
  }
}
