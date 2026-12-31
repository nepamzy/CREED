'use client'
import type { Packs } from '@/lib/packs'
import { useState } from 'react'
import { photoUrl } from '@/components/shop/photo'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Chip, ChoiceGroup } from '@/components/ui/choice'
import { control, Input, Select, Textarea } from '@/components/ui/fields'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { Switch } from '@/components/ui/switch'
import { formatNaira } from '@/lib/money'
import { nairaToKobo } from '@/server/modules/shared/money-input'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import { saveItemAction } from '@/server/modules/vendors-and-catalogue/item-actions'
import { UNITS } from '@/server/modules/vendors-and-catalogue/item-details'
import { readKinds, sendKinds, takeOver, type KindsState } from '@/lib/kinds-form'
import type { ShopItem } from '@/server/modules/vendors-and-catalogue/shop-desk'
import { KindsEditor } from './kinds-editor'
import { PhotoBoxes } from './photo-boxes'

export type ItemCategory = { id: string; name: string; mine: boolean }

type Rule = 'one' | 'maybe' | 'some' | 'many' | 'exact'
type Opt = { key: number; id?: string; name: string; price: string; available: boolean }
type Group = {
  key: number
  id?: string
  name: string
  rule: Rule
  min: number
  max: number
  options: Opt[]
}
type Bulk = { key: number; qty: string; price: string; percent: string }

const RULES: [Rule, string][] = [
  ['one', 'They must choose one'],
  ['maybe', 'They may choose one'],
  ['some', 'They may choose several'],
  ['many', 'They must choose at least one'],
]
const READY: { label: string; name: string; rule: Rule; options: string[] }[] = [
  { label: 'Things to add on top', name: 'Add something', rule: 'some', options: ['', ''] },
  { label: 'One of several', name: '', rule: 'one', options: ['', ''] },
]

let nextKey = 1
const key = () => nextKey++
const naira = (kobo: number) => String(kobo / 100)
const ruleOf = (min: number, max: number, n: number): Rule =>
  min === 1 && max === 1
    ? 'one'
    : min === 0 && max === 1
      ? 'maybe'
      : min === 0 && max === n
        ? 'some'
        : min === 1 && max === n
          ? 'many'
          : 'exact'
const limits = (g: Group) =>
  g.rule === 'one'
    ? { min: 1, max: 1 }
    : g.rule === 'maybe'
      ? { min: 0, max: 1 }
      : g.rule === 'some'
        ? { min: 0, max: Math.max(1, g.options.length) }
        : g.rule === 'many'
          ? { min: 1, max: Math.max(1, g.options.length) }
          : { min: g.min, max: Math.min(g.max, g.options.length) }

const Remove = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button
    type="button"
    aria-label={label}
    onClick={onClick}
    className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface hover:text-danger-700"
  >
    <Icon name="trash" size={20} />
  </button>
)

/** Everything about one item. A name, a price and a photo are enough; the rest is there for shops that want it. */
export function ItemForm({
  item,
  packs,
  size,
  categories,
  sections,
  commissionBps,
  startName,
  mainCategory,
}: {
  item?: ShopItem
  /** what it takes to carry one, as saved */
  size?: string | null
  /** how many come in one, as saved */
  packs?: Packs
  categories: ItemCategory[]
  /** headings the shop already uses */
  sections: string[]
  commissionBps: number
  /** a name to begin with, for something people searched for */
  startName?: string
  mainCategory?: string | null
}) {
  const { state, pending, form } = useForm<ActionState>(saveItemAction, {})
  const [price, setPrice] = useState(item ? naira(item.price_kobo) : '')
  const [groups, setGroups] = useState<Group[]>(() =>
    (item?.groups ?? [])
      .filter((g) => !g.kind)
      .map((g) => ({
        key: key(),
        id: g.id,
        name: g.name,
        min: g.min,
        max: g.max,
        rule: ruleOf(g.min, g.max, g.options.length),
        options: g.options.map((o) => ({
          key: key(),
          id: o.id,
          name: o.name,
          price: o.price_kobo ? naira(o.price_kobo) : '',
          available: o.available,
        })),
      })),
  )
  const [bulk, setBulk] = useState<Bulk[]>(() =>
    (item?.bulk ?? []).map((b) => ({
      key: key(),
      qty: String(b.min_qty),
      price: naira(b.unit_price_kobo),
      percent: String(Math.round((1 - b.unit_price_kobo / item!.price_kobo) * 100)),
    })),
  )
  const saved = () => readKinds(item, (slot, v) => (item ? photoUrl(item.id, v, 200, slot) : ''))
  const [kinds, setKinds] = useState<KindsState>(saved)
  const count = item?.stock === null || item?.stock === undefined ? '' : String(item.stock)
  const [stock, setStock] = useState({ now: count, was: count })
  // the item came back from the server, after saving or because something was sold: counts and ids follow, typed words stay
  const [seen, setSeen] = useState(item)
  if (item !== seen) {
    setSeen(item)
    setKinds((k) => takeOver(k, saved()))
    setStock((x) => ({ now: x.now === x.was || x.now === count ? count : x.now, was: count }))
  }
  const many = kinds.groups.length > 0
  const kobo = nairaToKobo(price)
  const keeps = kobo ? kobo - Math.round((kobo * commissionBps) / 10_000) : null
  const at = (field: string) => (state.field === field ? state.error : undefined)
  const change = (k: number, next: Partial<Group>) =>
    setGroups((all) => all.map((g) => (g.key === k ? { ...g, ...next } : g)))
  const changeOption = (g: Group, k: number, next: Partial<Opt>) =>
    change(g.key, { options: g.options.map((o) => (o.key === k ? { ...o, ...next } : o)) })
  const mine = categories.filter((c) => c.mine)
  const others = categories.filter((c) => !c.mine)
  return (
    <form {...form} noValidate className="max-w-2xl space-y-8 pb-28 md:pb-0">
      {item && <input type="hidden" name="productId" value={item.id} />}
      <PhotoBoxes
        key={item ? JSON.stringify(item.photos) : 'new'}
        itemId={item?.id}
        photos={item?.photos}
      />

      <div className="space-y-5">
        <Input
          label="Name"
          name="name"
          maxLength={80}
          required
          autoCapitalize="sentences"
          defaultValue={item?.name ?? startName}
          placeholder="Atamfa, 6 yards, blue and gold"
          error={at('name')}
        />
        <div className={cn('grid grid-cols-1 gap-5 sm:grid-cols-2', many && 'hidden')}>
          {!many && (
            <Input
              label="Price (₦)"
              name="price"
              inputMode="decimal"
              autoComplete="off"
              required
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="1500"
              error={at('price')}
              hint={
                keeps
                  ? `You get ${formatNaira(keeps)} for each one sold. Creed keeps ${commissionBps / 100}%.`
                  : 'What the customer pays for one.'
              }
            />
          )}
          {!many && (
            <Input
              label="How many do you have? (optional)"
              name="stock"
              inputMode="decimal"
              autoComplete="off"
              value={stock.now}
              onChange={(e) => setStock((x) => ({ ...x, now: e.target.value }))}
              placeholder="Leave empty if you never run out"
              hint="It counts down with every sale and stops at zero."
              error={at('stock')}
            />
          )}
          {item && !many && <input type="hidden" name="stockWas" value={stock.was} />}
        </div>
        <input type="hidden" name="kinds" value={sendKinds(kinds)} />
        <KindsEditor
          s={kinds}
          set={setKinds}
          commissionBps={commissionBps}
          price={price}
          stock={stock.now}
          packs={packs?.sizes}
          error={at('kinds')}
        />
        <Switch
          label="People can buy half"
          hint="Like half a mudu or 1½ yards. They pick ½, 1, 1½, 2 and up, and the price follows."
          name="halves"
          defaultChecked={item?.halves ?? false}
        />
        <Input
          label="Sold per (optional)"
          name="unit"
          list="units"
          maxLength={20}
          autoCapitalize="none"
          defaultValue={item?.unit ?? ''}
          placeholder="yard, mudu, kg, pack"
        />
        <Select label="How big is one?" name="size" defaultValue={size ?? 'small'}>
          <option value="small">Small: fits in a hand bag</option>
          <option value="medium">Medium: fits a bike box</option>
          <option value="large">Large: needs a car</option>
        </Select>
        <Input
          label="How many in one (optional)"
          hint={many ? 'You can also say it for each size above.' : 'Like 12 pieces in one pack.'}
          name="packItem"
          inputMode="numeric"
          autoComplete="off"
          maxLength={5}
          defaultValue={packs?.item ?? ''}
          placeholder="12"
          error={at('pack')}
        />
        <datalist id="units">
          {UNITS.map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>

        <Textarea
          label="About it (optional)"
          name="description"
          rows={4}
          maxLength={1500}
          defaultValue={item?.description ?? ''}
          placeholder="What is it made of? How big is it? What comes with it?"
        />
      </div>

      <section aria-labelledby="choices-h" data-field="options">
        <h2 id="choices-h" className="text-lg font-bold">
          Extras
        </h2>
        <p className="mt-0.5 text-sm text-muted">
          Things they can take with it, like meat, a gift box or a spoon. The price is added on top.
        </p>
        <input
          type="hidden"
          name="options"
          value={JSON.stringify(
            groups.map((g) => ({
              id: g.id,
              name: g.name,
              ...limits(g),
              options: g.options.map(({ id, name, price, available }) => ({
                id,
                name,
                price,
                available,
              })),
            })),
          )}
        />
        <div className="mt-3 space-y-4">
          {groups.map((g) => (
            <div key={g.key} className="rounded-[1.35rem] border border-line p-4">
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    label="What do they choose?"
                    value={g.name}
                    maxLength={40}
                    placeholder="Size"
                    onChange={(e) => change(g.key, { name: e.target.value })}
                  />
                </div>
                <Remove
                  label={`Remove ${g.name || 'this choice'}`}
                  onClick={() => setGroups((all) => all.filter((x) => x.key !== g.key))}
                />
              </div>
              <div className="mt-3">
                <Select
                  label="How many?"
                  value={g.rule}
                  onChange={(e) => change(g.key, { rule: e.target.value as Rule })}
                >
                  {RULES.map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                  {g.rule === 'exact' && (
                    <option value="exact">
                      Between {g.min} and {g.max}
                    </option>
                  )}
                </Select>
              </div>
              <ul className="mt-4 space-y-2.5">
                {g.options.map((o, i) => (
                  <li key={o.key} className="flex items-center gap-2">
                    <input
                      aria-label={`Choice ${i + 1}`}
                      value={o.name}
                      maxLength={40}
                      placeholder={`Choice ${i + 1}`}
                      onChange={(e) => changeOption(g, o.key, { name: e.target.value })}
                      className={cn(
                        control,
                        'min-h-12 flex-1 py-2',
                        !o.available && 'line-through',
                      )}
                    />
                    <input
                      aria-label={`Extra price for ${o.name || `choice ${i + 1}`}, in naira`}
                      value={o.price}
                      inputMode="decimal"
                      placeholder="+₦0"
                      onChange={(e) => changeOption(g, o.key, { price: e.target.value })}
                      className={cn(control, 'min-h-12 w-24 flex-none px-3 py-2')}
                    />
                    <button
                      type="button"
                      aria-pressed={!o.available}
                      onClick={() => changeOption(g, o.key, { available: !o.available })}
                      className={cn(
                        'min-h-11 shrink-0 rounded-full px-3 text-sm font-semibold',
                        o.available
                          ? 'text-muted hover:bg-surface'
                          : 'bg-warning-50 text-warning-700',
                      )}
                    >
                      Sold out
                    </button>
                    <Remove
                      label={`Remove ${o.name || `choice ${i + 1}`}`}
                      onClick={() =>
                        change(g.key, { options: g.options.filter((x) => x.key !== o.key) })
                      }
                    />
                  </li>
                ))}
              </ul>
              {g.options.length < 20 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="mt-2"
                  onClick={() =>
                    change(g.key, {
                      options: [...g.options, { key: key(), name: '', price: '', available: true }],
                    })
                  }
                >
                  <Icon name="plus" size={18} /> Another choice
                </Button>
              )}
            </div>
          ))}
          {groups.length < 8 && (
            <div className="flex flex-wrap gap-2">
              {READY.map((t) => (
                <Button
                  key={t.label}
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setGroups((all) => [
                      ...all,
                      {
                        key: key(),
                        name: t.name,
                        rule: t.rule,
                        min: 1,
                        max: 1,
                        options: t.options.map((name) => ({
                          key: key(),
                          name,
                          price: '',
                          available: true,
                        })),
                      },
                    ])
                  }
                >
                  <Icon name="plus" size={18} /> {t.label}
                </Button>
              ))}
            </div>
          )}
          {at('options') && (
            <p role="alert" className="text-sm font-semibold text-danger-700">
              {at('options')}
            </p>
          )}
        </div>
      </section>

      <section aria-labelledby="bulk-h" data-field="bulk">
        <h2 id="bulk-h" className="text-lg font-bold">
          Cheaper when they buy more
        </h2>
        <p className="mt-0.5 text-sm text-muted">
          People who buy for a shop, a party or a family take more when the price goes down.
        </p>
        <input
          type="hidden"
          name="bulk"
          value={JSON.stringify(
            bulk.map(({ qty, price, percent }) => (many ? { qty, percent } : { qty, price })),
          )}
        />
        <ul className="mt-3 space-y-2.5">
          {bulk.map((b, i) => (
            <li key={b.key} className="flex flex-wrap items-center gap-2">
              <span>From</span>
              <input
                aria-label={`From how many, step ${i + 1}`}
                value={b.qty}
                inputMode="numeric"
                placeholder="6"
                onChange={(e) =>
                  setBulk((all) =>
                    all.map((x) => (x.key === b.key ? { ...x, qty: e.target.value } : x)),
                  )
                }
                className={cn(control, 'min-h-12 w-20 px-3 py-2')}
              />
              {many ? (
                <>
                  <span>pieces,</span>
                  <input
                    aria-label={`Percent off, step ${i + 1}`}
                    value={b.percent}
                    inputMode="numeric"
                    placeholder="5"
                    onChange={(e) =>
                      setBulk((all) =>
                        all.map((x) => (x.key === b.key ? { ...x, percent: e.target.value } : x)),
                      )
                    }
                    className={cn(control, 'min-h-12 w-20 px-3 py-2')}
                  />
                  <span>% off each</span>
                </>
              ) : (
                <>
                  <span>pieces, ₦</span>
                  <input
                    aria-label={`Price each in naira, step ${i + 1}`}
                    value={b.price}
                    inputMode="decimal"
                    placeholder="1300"
                    onChange={(e) =>
                      setBulk((all) =>
                        all.map((x) => (x.key === b.key ? { ...x, price: e.target.value } : x)),
                      )
                    }
                    className={cn(control, 'min-h-12 w-28 px-3 py-2')}
                  />
                  <span>each</span>
                </>
              )}
              <Remove
                label={`Remove step ${i + 1}`}
                onClick={() => setBulk((all) => all.filter((x) => x.key !== b.key))}
              />
            </li>
          ))}
        </ul>
        {bulk.length < 4 && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="mt-3"
            onClick={() =>
              setBulk((all) => [...all, { key: key(), qty: '', price: '', percent: '' }])
            }
          >
            <Icon name="plus" size={18} /> Add a price for more
          </Button>
        )}
        {at('bulk') && (
          <p role="alert" className="mt-2 text-sm font-semibold text-danger-700">
            {at('bulk')}
          </p>
        )}
      </section>

      <section aria-labelledby="more-h" className="space-y-5">
        <h2 id="more-h" className="text-lg font-bold">
          Where people find it
        </h2>
        <Select
          label="Category"
          name="category"
          defaultValue={item?.category_id ?? mainCategory ?? ''}
          error={at('category')}
        >
          <option value="">Choose a category</option>
          {mine.length > 0 && (
            <optgroup label="What you sell">
              {mine.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label={mine.length ? 'Everything else' : 'Categories'}>
            {others.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </optgroup>
        </Select>
        <ChoiceGroup legend="Condition">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['new', 'New'],
                ['used', 'Used (tokunbo)'],
                ['refurbished', 'Repaired and tested'],
              ] as const
            ).map(([v, label]) => (
              <Chip
                key={v}
                type="radio"
                name="condition"
                value={v}
                defaultChecked={(item?.condition ?? 'new') === v}
              >
                {label}
              </Chip>
            ))}
          </div>
        </ChoiceGroup>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Input
            label="Heading in your shop (optional)"
            name="section"
            list="sections"
            maxLength={40}
            defaultValue={item?.section ?? ''}
            placeholder="Rice, Sneakers, Solar"
            hint="Items with the same heading stand together."
          />
          <datalist id="sections">
            {sections.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </div>
        <Switch
          label="On sale"
          hint="Switch it off when you have none left. Customers then read “Sold out”."
          name="available"
          defaultChecked={item?.available ?? true}
        />
      </section>

      <div className="buy-bar fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 md:static md:border-0 md:p-0">
        <FormNote error={state.field ? undefined : state.error} message={state.message} />
        {state.field && (
          <p role="alert" className="mb-2 text-sm font-semibold text-danger-700">
            {state.error}
          </p>
        )}
        <Button type="submit" variant="fresh" size="lg" className="w-full" disabled={pending}>
          {pending ? 'Saving…' : item ? 'Save changes' : 'Put it on sale'}
        </Button>
      </div>
    </form>
  )
}
