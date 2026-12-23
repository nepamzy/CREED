import type { Metadata } from 'next'
import { AreaForm, AreaImport, AreaRows } from '@/components/admin/area-forms'
import { PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { SettingRow } from '@/components/vendor/setting-row'
import { listAdminAreas } from '@/server/modules/admin/queries'

export const metadata: Metadata = { title: 'Areas of Kaduna' }

export default async function Areas() {
  const areas = await listAdminAreas()
  const zones = [...new Set(areas.map((a) => a.zone))].sort()
  const mapKey = process.env.ARCGIS_API_KEY ?? null
  const middle = areas.length
    ? {
        lat: areas.reduce((n, a) => n + a.lat, 0) / areas.length,
        lng: areas.reduce((n, a) => n + a.lng, 0) / areas.length,
      }
    : null
  const live = areas.filter((a) => a.active).length
  return (
    <>
      <PageHeader
        title="Areas of Kaduna"
        subtitle={`Creed delivers to ${live} ${live === 1 ? 'area' : 'areas'}. Customers choose theirs, and the delivery price is worked out from there.`}
      />
      <div className="mb-8 overflow-hidden rounded-[1.35rem] border border-line bg-card">
        <SettingRow id="add" icon="plus" title="Add an area" value="With a pin on the map">
          <AreaForm key={areas.length} zones={zones} around={middle} mapKey={mapKey} />
        </SettingRow>
        <SettingRow
          id="list"
          icon="clipboard"
          title="Paste a list"
          value="Add up to 300 areas in one go"
        >
          <AreaImport zones={zones} />
        </SettingRow>
      </div>
      {zones.map((z) => (
        <Section key={z} title={z}>
          <AreaRows areas={areas.filter((a) => a.zone === z)} zones={zones} mapKey={mapKey} />
        </Section>
      ))}
    </>
  )
}
