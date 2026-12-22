export type ShellTheme = 'admin' | 'vendor' | 'rider'

/** One look per workplace. Tailwind needs whole class names, so every variant is spelled out here. */
export const SHELL_THEMES: Record<
  ShellTheme,
  {
    aside: string
    label: string
    link: string
    chip: string
    chipLabel: string
    chipIcon: 'store' | 'bike' | 'shield'
  }
> = {
  admin: {
    aside: 'bg-plum-900 text-white',
    label: 'text-plum-text/75',
    link: 'text-plum-text hover:bg-plum-800 hover:text-white',
    chip: 'bg-neutral-100 text-ink',
    chipLabel: 'Admin',
    chipIcon: 'shield',
  },
  vendor: {
    aside: 'bg-vendor-900 text-white',
    label: 'text-vendor-text/80',
    link: 'text-vendor-text hover:bg-vendor-800 hover:text-white',
    chip: 'bg-vendor-50 text-vendor-800',
    chipLabel: 'Shop',
    chipIcon: 'store',
  },
  rider: {
    aside: 'bg-rider-900 text-white',
    label: 'text-rider-text/80',
    link: 'text-rider-text hover:bg-rider-800 hover:text-white',
    chip: 'bg-rider-50 text-rider-800',
    chipLabel: 'Rider',
    chipIcon: 'bike',
  },
}
