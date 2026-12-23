/**
 * Things shops in Kaduna sell every day. A shop ticks what it has and types the price; the name, a short description and, where we
 * have one, a photo are filled in and can be changed. Photos live in public/catalogue/<slug>.jpg.
 */
export type StarterItem = {
  slug: string
  name: string
  description: string
  /** The heading it stands under in the shop. */
  section: string
  /** The slug of its category on Creed. */
  category: string
  /** true once public/catalogue/<slug>.jpg exists */
  photo: boolean
}
type Row = [slug: string, name: string, description: string]

const list =
  (photo: boolean) =>
  (category: string, section: string, rows: Row[]): StarterItem[] =>
    rows.map(([slug, name, description]) => ({ slug, name, description, section, category, photo }))
const shown = list(true)
/** No photo of our own yet: the shop adds one. */
const plain = list(false)

export const STARTER_ITEMS: StarterItem[] = [
  // food and drinks
  ...shown('food', 'Rice and pasta', [
    [
      'jollof-rice-chicken',
      'Jollof rice and chicken',
      'Smoky party jollof with a piece of chicken.',
    ],
    ['fried-rice-chicken', 'Fried rice and chicken', 'Fried rice with vegetables and chicken.'],
    ['white-rice-stew', 'White rice and stew', 'Steamed white rice with tomato stew.'],
    ['jollof-spaghetti', 'Jollof spaghetti', 'Spaghetti cooked in jollof sauce.'],
    ['ofada-rice', 'Ofada rice and sauce', 'Local ofada rice with ayamase pepper sauce.'],
  ]),
  ...shown('food', 'Beans and yam', [
    ['beans-plantain', 'Beans and plantain', 'Stewed beans with fried plantain.'],
    ['yam-egg-sauce', 'Yam and egg sauce', 'Boiled yam with fried egg sauce.'],
    ['fried-yam-pepper-sauce', 'Fried yam and pepper sauce', 'Golden fried yam with pepper sauce.'],
  ]),
  ...shown('food', 'Swallow and soup', [
    ['egusi-pounded-yam', 'Egusi soup and pounded yam', 'Melon-seed soup with pounded yam.'],
    ['amala-ewedu-gbegiri', 'Amala, ewedu and gbegiri', 'Amala with ewedu and gbegiri soups.'],
    ['eba-okra-soup', 'Eba and okra soup', 'Eba with okra soup and assorted meat.'],
    ['efo-riro-pounded-yam', 'Efo riro and pounded yam', 'Rich vegetable soup with pounded yam.'],
    ['pepper-soup', 'Goat meat pepper soup', 'Hot and spicy goat meat pepper soup.'],
  ]),
  ...plain('food', 'Swallow and soup', [
    [
      'tuwo-miyan-kuka',
      'Tuwo shinkafa and miyan kuka',
      'Soft rice tuwo with baobab leaf soup and meat.',
    ],
    ['tuwo-miyan-taushe', 'Tuwo and miyan taushe', 'Tuwo with pumpkin and groundnut soup.'],
    ['masa-miyan-taushe', 'Masa and miyan taushe', 'Fresh rice cakes with pumpkin soup.'],
    ['dambun-shinkafa', 'Dambun shinkafa', 'Steamed ground rice with moringa and spices.'],
  ]),
  ...shown('food', 'Small bites', [
    ['moi-moi', 'Moi moi', 'Steamed bean pudding.'],
    ['fried-plantain', 'Fried plantain (dodo)', 'A good portion of fried ripe plantain.'],
    ['akara', 'Akara (kosai)', 'Fried bean cakes.'],
    ['suya', 'Suya', 'Spicy grilled beef with onions and yaji.'],
    ['shawarma', 'Shawarma', 'Chicken shawarma wrap with sauce.'],
  ]),
  ...shown('drinks', 'Drinks', [
    ['zobo', 'Zobo drink', 'Chilled hibiscus drink.'],
    ['kunu', 'Kunu', 'Chilled millet drink.'],
    ['tigernut-drink', 'Tigernut drink (kunun aya)', 'Sweet, creamy tigernut drink.'],
    ['chapman', 'Chapman', 'Fruity mixed drink, no alcohol.'],
    ['fresh-juice', 'Fresh fruit juice', 'Freshly squeezed orange juice.'],
    ['soft-drink', 'Soft drink', 'Chilled bottled soft drink.'],
    ['bottled-water', 'Bottled water', 'Cold bottled water.'],
  ]),
  ...plain('drinks', 'Drinks', [
    ['fura-da-nono', 'Fura da nono', 'Millet balls with fresh cow milk yoghurt.'],
    ['sachet-water-bag', 'Pure water, one bag', 'A bag of 20 sachets.'],
  ]),
  ...shown('bakery', 'Fresh from the oven', [
    ['meat-pie', 'Meat pie', 'Flaky pastry filled with minced meat.'],
    ['puff-puff', 'Puff puff', 'Soft, sweet fried dough balls.'],
    ['chin-chin', 'Chin chin', 'Crunchy sweet fried snack.'],
  ]),
  ...plain('bakery', 'Fresh from the oven', [
    ['bread-loaf', 'Family loaf', 'Soft sliced bread, baked today.'],
    ['birthday-cake', 'Birthday cake', 'Say the size, the colours and the name to write on it.'],
    ['doughnuts', 'Doughnuts', 'Soft doughnuts with sugar.'],
    ['small-chops', 'Small chops', 'Samosa, spring rolls, puff puff and chicken.'],
  ]),
  ...plain('meat-fish', 'Meat and fish', [
    ['fresh-beef', 'Fresh beef', 'Sold by the kilo. Say if you want it cut.'],
    ['goat-meat', 'Goat meat', 'Sold by the kilo, cut the way you like.'],
    ['live-chicken', 'Live chicken', 'We can kill and clean it for you.'],
    ['frozen-chicken', 'Frozen chicken', 'Sold by the kilo.'],
    ['catfish', 'Catfish', 'Fresh, sold by the kilo.'],
    ['stockfish', 'Stockfish', 'Dried, cut in pieces.'],
    ['kilishi', 'Kilishi', 'Thin dried beef with groundnut and pepper.'],
    ['crate-of-eggs', 'Eggs, one crate', 'Thirty fresh eggs.'],
  ]),
  ...plain('foodstuff', 'Grains and flour', [
    ['local-rice', 'Local rice', 'Clean, no stones. Sold by the mudu or the bag.'],
    ['foreign-rice-bag', 'Parboiled rice, 50 kg', 'One full bag.'],
    ['white-beans', 'White beans', 'Picked clean. Sold by the mudu or the bag.'],
    ['brown-beans', 'Brown beans (honey beans)', 'Sweet beans, sold by the mudu.'],
    ['white-maize', 'White maize', 'Sold by the mudu or the bag.'],
    ['garri', 'Garri', 'White or yellow, sold by the mudu.'],
    ['semovita', 'Semovita', 'Say the size you want.'],
  ]),
  ...plain('foodstuff', 'Oil and spices', [
    ['palm-oil', 'Palm oil', 'Pure red oil, sold by the litre.'],
    ['groundnut-oil', 'Groundnut oil', 'Sold by the litre.'],
    ['ground-pepper', 'Ground pepper', 'Dry, hot pepper.'],
    ['daddawa', 'Daddawa', 'Local seasoning for soups.'],
  ]),
  ...plain('fruits-vegetables', 'From the farm', [
    ['fresh-tomatoes', 'Fresh tomatoes', 'Sold by the basket or the bucket.'],
    ['fresh-pepper', 'Fresh pepper (tattasai and tarugu)', 'Sold by the basket or the bucket.'],
    ['onions', 'Onions', 'Sold by the mudu or the bag.'],
    ['irish-potatoes', 'Irish potatoes', 'Sold by the mudu or the bag.'],
    ['yam-tubers', 'Yam tubers', 'Big tubers, sold one by one.'],
    ['watermelon', 'Watermelon', 'Sweet and ripe.'],
    ['oranges', 'Oranges', 'Sold by the dozen.'],
  ]),
  ...plain('groceries', 'Provisions', [
    ['noodles-carton', 'Noodles, one carton', 'Forty packs.'],
    ['spaghetti-pack', 'Spaghetti', 'One pack, 500 g.'],
    ['powdered-milk', 'Powdered milk', 'Say the size you want.'],
    ['sugar', 'Sugar', 'White sugar, sold by the kilo.'],
    ['cornflakes', 'Cornflakes', 'One family box.'],
    ['detergent', 'Washing powder', 'Say the size you want.'],
    ['toilet-roll', 'Toilet roll', 'A pack of rolls.'],
  ]),

  // clothes and what goes with them
  ...shown('clothing', 'Tops', [
    ['plain-tshirt', 'Plain T-shirt', 'Soft cotton T-shirt.'],
    ['polo-shirt', 'Polo shirt', 'Neat collared polo shirt.'],
    ['hoodie', 'Hoodie', 'Warm hoodie with a front pocket.'],
    ['pullover-hoodie', 'Pullover hoodie, navy', 'Warm navy hoodie, unisex.'],
    ['ankara-shirt', 'Ankara shirt', 'Colourful Ankara print shirt.'],
    ['long-sleeve-shirt', 'Long-sleeve shirt', 'Smart long-sleeve shirt.'],
    ['sweatshirt', 'Sweatshirt', 'Warm crew-neck sweatshirt.'],
    ['crop-top', 'Crop top', 'Light crop top.'],
    ['kaftan', 'Kaftan', 'Loose kaftan in soft cotton.'],
    ['senator-top', 'Senator top', 'Neat senator-style top.'],
  ]),
  ...shown('clothing', 'Trousers and skirts', [
    ['jeans', 'Jeans', 'Strong denim jeans.'],
    ['jogging-pants', 'Jogging pants', 'Comfortable jogging pants.'],
    ['chinos', 'Chinos', 'Smart chino trousers.'],
    ['shorts', 'Shorts', 'Comfortable shorts.'],
    ['skirt', 'Skirt', 'Flared skirt.'],
    ['leggings', 'Leggings', 'Stretch leggings.'],
  ]),
  ...plain('clothing', 'Native and modest wear', [
    ['babban-riga', 'Babban riga', 'Full set with embroidery.'],
    ['abaya', 'Abaya', 'Say the size and the colour.'],
    ['hijab', 'Hijab', 'Say the length and the colour.'],
    ['hula', 'Hula (Hausa cap)', 'Hand-sewn cap.'],
  ]),
  ...shown('clothing', 'Extras', [
    ['leather-belt', 'Leather belt', 'Strong belt in black or brown.'],
    ['face-cap', 'Face cap', 'Adjustable cap.'],
    ['scarf', 'Scarf', 'Soft scarf or head wrap.'],
    ['socks-pack', 'Socks (pack)', 'A pack of socks.'],
    ['sunglasses', 'Sunglasses', 'Dark glasses with a case.'],
    ['umbrella', 'Umbrella', 'Folding umbrella.'],
  ]),
  ...plain('fabrics', 'By the yard', [
    ['atamfa', 'Atamfa, 6 yards', 'Say the design you want.'],
    ['shadda', 'Shadda, 10 yards', 'Shining brocade for men and women.'],
    ['lace', 'Lace, 5 yards', 'Say the colour you want.'],
    ['yadi', 'Yadi, 4 yards', 'Plain material for senator and kaftan.'],
    ['headtie', 'Head tie', 'Stiff head tie in many colours.'],
  ]),
  ...shown('footwear', 'Shoes', [
    ['canvas-sneakers', 'Canvas sneakers', 'Light canvas sneakers.'],
    ['running-shoes', 'Running shoes', 'Light running shoes.'],
    ['leather-shoes', 'Leather shoes', 'Smart leather shoes.'],
    ['sandals', 'Sandals', 'Open everyday sandals.'],
    ['slippers', 'Slippers', 'Comfortable everyday slippers.'],
    ['heels', 'Heels', 'Heeled shoes for an occasion.'],
  ]),
  ...shown('bags', 'Bags', [
    ['handbag', 'Handbag', 'Handbag with a long and a short strap.'],
    ['tote-bag', 'Tote bag', 'Roomy tote bag.'],
    ['backpack', 'Backpack', 'Roomy backpack with a laptop pocket.'],
    ['wallet', 'Wallet', 'Slim wallet with card slots.'],
    ['laptop-sleeve', 'Laptop sleeve', 'Padded sleeve for a laptop.'],
  ]),
  ...shown('jewellery', 'Jewellery and watches', [
    ['wrist-watch', 'Wrist watch', 'Simple everyday watch.'],
    ['necklace', 'Necklace', 'Light necklace.'],
    ['bracelet', 'Bracelet', 'Light bracelet.'],
    ['wristband', 'Wristband', 'Leather-look wristband.'],
    ['earrings', 'Earrings', 'A pair of earrings.'],
    ['ring', 'Ring', 'Say which size you want.'],
  ]),
  ...shown('beauty', 'Beauty', [
    ['hair-accessories', 'Hair accessories', 'Hair bands, clips and ties.'],
  ]),
  ...plain('beauty', 'Beauty', [
    ['body-cream', 'Body cream', 'Say the size you want.'],
    ['shea-butter', 'Shea butter (man kadanya)', 'Pure and unmixed.'],
    ['henna', 'Henna (lalle)', 'Natural, ready to mix.'],
    ['kohl', 'Kohl (kwalli)', 'For the eyes.'],
    ['human-hair-wig', 'Wig', 'Say the length and the colour.'],
    ['braiding-hair', 'Braiding hair', 'One pack. Say the colour.'],
  ]),
  ...shown('perfume', 'Perfume', [['perfume', 'Perfume', 'Long-lasting perfume.']]),
  ...plain('perfume', 'Perfume', [
    ['humra', 'Humra', 'Thick, sweet body perfume.'],
    ['turaren-wuta', 'Turaren wuta', 'Scented wood for the house and clothes.'],
    ['oil-perfume', 'Oil perfume', 'Small bottle, no alcohol.'],
  ]),
  ...plain('baby-kids', 'For the little ones', [
    ['diapers', 'Diapers', 'Say the size of the baby.'],
    ['baby-clothes-set', 'Baby clothes, a set', 'Soft cotton. Say the age.'],
    ['feeding-bottle', 'Feeding bottle', 'With two teats.'],
    ['school-bag', 'School bag', 'Strong bag for primary school.'],
    ['toy-car', 'Toy car', 'For children from 3 years.'],
  ]),

  // phones, computers, electronics
  ...shown('phones', 'Phones and gadgets', [
    ['phone-charger', 'Phone charger', 'Fast charger with cable.'],
    ['power-bank', 'Power bank', 'Portable battery for your phone.'],
    ['usb-cable', 'Charging cable', 'Say the type your phone takes.'],
    ['earphones', 'Earphones', 'Wired earphones with a microphone.'],
    ['wireless-earbuds', 'Wireless earbuds', 'Bluetooth earbuds with a charging case.'],
    ['phone-case', 'Phone case', 'Say which phone it is for.'],
    ['screen-protector', 'Screen protector', 'Tempered glass. Say which phone it is for.'],
    ['smart-watch', 'Smart watch', 'Counts steps and shows your messages.'],
    ['phone-stand', 'Phone stand', 'Holds the phone on a table.'],
    ['memory-card', 'Memory card', 'For a phone or a camera.'],
  ]),
  ...shown('computers', 'Computers', [
    ['flash-drive', 'Flash drive', 'USB drive for your files.'],
    ['computer-mouse', 'Computer mouse', 'Wireless mouse.'],
    ['keyboard', 'Keyboard', 'With a cable or wireless.'],
    ['laptop-stand', 'Laptop stand', 'Lifts the screen to your eyes.'],
    ['webcam', 'Webcam', 'For meetings and calls.'],
  ]),
  ...shown('electronics', 'Electronics', [
    ['bluetooth-speaker', 'Bluetooth speaker', 'Small and loud.'],
    ['headphones', 'Headphones', 'Over-ear headphones.'],
    ['extension-socket', 'Extension socket', 'Several plugs, one switch.'],
    ['ring-light', 'Ring light', 'Light for photos and video.'],
  ]),
  ...plain('appliances', 'For the house', [
    ['standing-fan', 'Standing fan', 'Three speeds.'],
    ['blender', 'Blender', 'With a mill for pepper.'],
    ['pressing-iron', 'Pressing iron', 'Steam or dry.'],
    ['electric-kettle', 'Electric kettle', 'Boils fast and switches itself off.'],
    ['deep-freezer', 'Deep freezer', 'Say the size you want.'],
  ]),
  ...plain('power-solar', 'Light and power', [
    ['solar-panel', 'Solar panel', 'Say the watts you need.'],
    ['inverter', 'Inverter', 'Say the size. We can come and fix it.'],
    ['solar-battery', 'Battery for solar', 'Say the size you need.'],
    ['rechargeable-lamp', 'Rechargeable lamp', 'Lasts the whole night.'],
    ['small-generator', 'Small generator', 'With a one-year guarantee.'],
  ]),

  // home, work and building
  ...plain('home-kitchen', 'Kitchen', [
    ['cooking-pots', 'Set of cooking pots', 'Pots with covers.'],
    ['food-flask', 'Food flask', 'Keeps food hot for hours.'],
    ['plates-set', 'Set of plates', 'Six plates.'],
    ['gas-cooker', 'Gas cooker', 'Say how many burners.'],
    ['bedsheet', 'Bedsheet set', 'One sheet and two pillow cases.'],
    ['prayer-mat', 'Prayer mat', 'Soft and thick.'],
  ]),
  ...plain('furniture', 'Furniture', [
    ['plastic-chair', 'Plastic chair', 'Strong, with arms.'],
    ['mattress', 'Mattress', 'Say the size and how thick.'],
    ['wardrobe', 'Wardrobe', 'Two or three doors.'],
    ['centre-table', 'Centre table', 'For the sitting room.'],
  ]),
  ...plain('building', 'Building', [
    ['cement', 'Cement, one bag', '50 kg.'],
    ['iron-rods', 'Iron rods', 'Say the size and how many.'],
    ['paint-bucket', 'Paint, one bucket', 'Say the colour. 20 litres.'],
    ['roofing-sheets', 'Roofing sheets', 'Sold by the metre.'],
    ['floor-tiles', 'Floor tiles', 'Sold by the carton.'],
  ]),
  ...plain('auto-parts', 'Car and motorcycle', [
    ['engine-oil', 'Engine oil', 'Say the grade and the litres.'],
    ['car-battery', 'Car battery', 'Say the car it is for.'],
    ['motorcycle-tyre', 'Motorcycle tyre', 'Say the size.'],
    ['helmet', 'Helmet', 'For motorcycle riders.'],
  ]),
  ...plain('farm', 'For the farm', [
    ['fertiliser', 'Fertiliser, one bag', 'Say the type you want.'],
    ['maize-seed', 'Maize seed', 'Improved seed, sold by the kilo.'],
    ['day-old-chicks', 'Day-old chicks', 'Broilers or layers, vaccinated.'],
    ['poultry-feed', 'Poultry feed, one bag', 'Starter, grower or layer.'],
    ['knapsack-sprayer', 'Knapsack sprayer', '16 litres.'],
  ]),

  // paper, play and presents
  ...shown('books', 'Paper and pens', [
    ['exercise-book', 'Exercise book', 'Ruled, sold one by one or by the pack.'],
    ['notebook', 'Notebook', 'Ruled notebook.'],
    ['hardback-notebook', 'Hardback notebook', 'Navy hard cover, ruled.'],
    ['biro-pen-pack', 'Pens (pack)', 'A pack of ballpoint pens.'],
    ['highlighters', 'Highlighters (pack)', 'Bright colours.'],
    ['a4-paper-ream', 'A4 paper (ream)', '500 sheets.'],
    ['geometry-set', 'Geometry set', 'Ruler, protractor, compass and set squares.'],
    ['calculator', 'Scientific calculator', 'For school and exams.'],
    ['sticky-notes', 'Sticky notes', 'A pack in several colours.'],
    ['folder', 'Folder', 'Keeps papers flat.'],
    ['stapler', 'Stapler', 'With a box of pins.'],
    ['flash-cards', 'Flash cards', 'Blank cards for learning.'],
  ]),
  ...shown('sports', 'Sports', [
    ['football', 'Football', 'Size 5.'],
    ['basketball', 'Basketball', 'Size 7.'],
    ['jersey', 'Jersey', 'Say the team and the size.'],
    ['table-tennis-set', 'Table tennis set', 'Two bats and balls.'],
    ['badminton-set', 'Badminton set', 'Rackets and shuttlecocks.'],
    ['skipping-rope', 'Skipping rope', 'For exercise at home.'],
    ['water-bottle', 'Water bottle', 'Use it again and again.'],
  ]),
  ...shown('games', 'Games', [
    ['ludo-board', 'Ludo board', 'With pieces and dice.'],
    ['whot-cards', 'Whot cards', 'One pack.'],
    ['playing-cards', 'Playing cards', 'One full deck.'],
    ['scrabble', 'Scrabble', 'Word game for two to four people.'],
    ['chess-set', 'Chess set', 'Board with pieces.'],
    ['draughts', 'Draughts', 'Board with pieces.'],
    ['ayo-board', 'Ayo board', 'Wooden board with seeds.'],
    ['monopoly', 'Property trading game', 'Buy, sell and collect rent.'],
    ['uno-cards', 'Colour matching card game', 'One pack.'],
    ['jenga', 'Block tower game', 'Wooden blocks.'],
    ['game-controller', 'Game controller', 'For a phone or a console.'],
  ]),
  ...shown('gifts', 'Presents', [
    ['navy-cap', 'Cap for printing', 'Navy cap. We can print a name or a logo.'],
    ['navy-tshirt', 'T-shirt for printing', 'Navy T-shirt. We can print a name or a logo.'],
    ['navy-tote', 'Tote bag for printing', 'Navy tote. We can print a name or a logo.'],
    ['sticker-pack', 'Sticker pack', 'A pack of stickers.'],
  ]),
  ...plain('gifts', 'Presents', [
    ['gift-box', 'Gift box', 'Say what it is for and we fill it.'],
    ['money-bouquet', 'Money bouquet', 'Say the amount and the colours.'],
  ]),

  // work people do for you
  ...shown('printing', 'Printing', [
    ['black-white-print', 'Black and white printing (per page)', 'Clear print on A4.'],
    ['colour-print', 'Colour printing (per page)', 'Full colour on A4.'],
    ['photocopy', 'Photocopy (per page)', 'On A4.'],
    ['scanning', 'Scanning (per page)', 'We send it to your e-mail as a PDF.'],
    ['spiral-binding', 'Spiral binding', 'For notes and reports.'],
    ['project-binding', 'Hard cover binding', 'With the title on the front.'],
    ['lamination', 'Lamination', 'One A4 page.'],
  ]),
  ...plain('printing', 'Printing', [
    ['business-cards', 'Business cards (100)', 'Printed on both sides.'],
    ['banner-print', 'Banner printing', 'Say the size and send the design.'],
  ]),
  ...shown('photography', 'Photos', [
    ['passport-photos', 'Passport photographs', 'Four copies, ready while you wait.'],
  ]),
  ...plain('photography', 'Photos', [
    ['event-photos', 'Photos for an event', 'Say the day and how many hours.'],
    ['photo-frame', 'Photo frame', 'Send the picture, we print and frame it.'],
  ]),
  ...plain('tailoring', 'Sewing', [
    ['sew-kaftan', 'Sewing a kaftan', 'Bring your material or choose ours.'],
    ['sew-blouse-wrapper', 'Sewing a blouse and wrapper', 'Show us the style you want.'],
    ['adjust-trousers', 'Making trousers fit', 'Shorter, smaller or bigger.'],
    ['school-uniform', 'School uniform', 'Say the school and the size.'],
  ]),
  ...plain('laundry', 'Washing and ironing', [
    ['wash-iron-piece', 'Wash and iron, one piece', 'Shirts, trousers and kaftans.'],
    ['wash-babban-riga', 'Wash and starch a babban riga', 'The full set.'],
    ['wash-duvet', 'Wash a duvet or blanket', 'Any size.'],
  ]),
  ...plain('repairs', 'Repairs', [
    ['phone-screen-change', 'Phone screen change', 'Say the phone. Ready the same day.'],
    ['phone-battery-change', 'Phone battery change', 'Say the phone.'],
    ['laptop-service', 'Laptop service', 'Cleaning and a check of what is slow.'],
    ['generator-service', 'Generator service', 'We come to you.'],
  ]),
  ...plain('events', 'For the day', [
    ['chairs-canopy', 'Chairs and canopy for a day', 'Say how many people.'],
    ['cooler-hire', 'Food coolers for a day', 'Say how many you need.'],
    ['sound-system', 'Sound system for a day', 'With someone to run it.'],
  ]),
]

/** A shop for the first word usually sells the others too. */
const TOGETHER: Record<string, string[]> = {
  food: ['drinks', 'bakery'],
  drinks: ['food'],
  bakery: ['drinks'],
  'meat-fish': ['food'],
}

/** The ready-made items for what a shop sells (one category or several). A category without a list adds nothing. */
export function startersFor(categories: string | string[] | null | undefined): StarterItem[] {
  const wanted = new Set(
    (Array.isArray(categories) ? categories : [categories ?? '']).flatMap((c) => [
      c,
      ...(TOGETHER[c] ?? []),
    ]),
  )
  return STARTER_ITEMS.filter((i) => wanted.has(i.category))
}

/** The headings in the order they first appear. */
export const sectionsOf = (items: StarterItem[]): string[] => [
  ...new Set(items.map((i) => i.section)),
]

export const starterPhotoUrl = (i: StarterItem) => `/catalogue/${i.slug}.jpg`
