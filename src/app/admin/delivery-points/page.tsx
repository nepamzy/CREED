import type { Metadata } from 'next'
import { SpotForm, SpotImport, SpotRows } from '@/components/admin/area-forms'
import { PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { EmptyState } from '@/components/ui/states'
import { SettingRow } from '@/components/vendor/setting-row'
import { listSpots } from '@/server/modules/admin/queries'
import { listAreas } from '@/server/modules/shop/queries'

export const metadata: Metadata = { title: 'Pickup spots' }

export default async function Spots() {
  const [spots, areas] = await Promise.all([listSpots(), listAreas()])
  const mapKey = process.env.ARCGIS_API_KEY ?? null
  const places = [...new Set(spots.map((s) => s.area ?? 'Without an area'))].sort()
  return (
    <>
      <PageHeader
        title="Pickup spots"
        subtitle="Known places inside an area, like a gate, a hostel or a market entrance. Customers can choose one instead of writing an address."
      />
      <div className="mb-8 overflow-hidden rounded-[1.35rem] border border-line bg-card">
        <SettingRow id="add" icon="plus" title="Add a spot" value="With a pin on the map">
          <SpotForm key={spots.length} areas={areas} mapKey={mapKey} />
        </SettingRow>
        <SettingRow
          id="list"
          icon="clipboard"
          title="Paste a list"
          value="Add up to 300 spots in one go"
        >
          <SpotImport areas={areas} />
        </SettingRow>
      </div>
      {spots.length === 0 && (
        <EmptyState title="No spots yet" icon="pin">
          They are useful where houses have no numbers: a campus, a barracks, an estate or a market.
        </EmptyState>
      )}
      {places.map((p) => (
        <Section key={p} title={p}>
          <SpotRows
            spots={spots.filter((s) => (s.area ?? 'Without an area') === p)}
            areas={areas}
            mapKey={mapKey}
          />
        </Section>
      ))}
    </>
  )
}
