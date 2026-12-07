import type { CatalogSection } from '@invoice/shared';

/*
 * Ready-made counter keys for each kind of shop: common fast-selling items in tabs, with a usual
 * price the owner checks before adding. A group ("Milk 500ml") becomes one key with its versions.
 * Medical store: only over-the-counter products (no prescription / Schedule H medicines).
 */

/** [name, price ₹, unit?] or a group: [name, [[version, price ₹], …], unit?]. */
export type StarterRow = [string, number, string?] | [string, [string, number][], string?];
export interface StarterTab {
  tab: string;
  rows: StarterRow[];
}

const KIRANA: StarterTab[] = [
  { tab: 'Dairy', rows: [['Milk 500ml', [['Amul', 33], ['Mother Dairy', 34]]], ['Milk 1L', [['Amul Gold', 68], ['Mother Dairy', 66]]], ['Curd 400g', [['Amul', 35], ['Mother Dairy', 35]]], ['Butter', [['100g', 60], ['500g', 285]]], ['Paneer 200g', 90], ['Amul cheese slices', 140], ['Buttermilk', 15], ['Lassi', 25]] },
  { tab: 'Bread & eggs', rows: [['Bread', [['White', 45], ['Brown', 55], ['Milk', 40]]], ['Eggs', [['1 egg', 7], ['6 eggs', 42], ['12 eggs', 84], ['30 tray', 200]]], ['Pav 6 pcs', 30], ['Rusk', 40], ['Bun', 10]] },
  { tab: 'Atta, dal, rice', rows: [['Sugar', 44, 'kg'], ['Rice (loose)', 52, 'kg'], ['Toor dal', 140, 'kg'], ['Chana dal', 90, 'kg'], ['Moong dal', 120, 'kg'], ['Atta 5kg', [['Aashirvaad', 260], ['Pillsbury', 250]]], ['Salt 1kg', [['Tata', 28], ['Aashirvaad', 25]]], ['Poha', 60, 'kg']] },
  { tab: 'Oil & masala', rows: [['Mustard oil 1L', 170], ['Sunflower oil 1L', 150], ['Turmeric 100g', 35], ['Red chilli 100g', 45], ['Jeera 100g', 60], ['Tea 250g', [['Tata Tea', 140], ['Red Label', 145]]]] },
  { tab: 'Chips & namkeen', rows: [["Lay's", [['₹10', 10], ['₹20', 20], ['₹50', 50]]], ['Kurkure', [['₹10', 10], ['₹20', 20]]], ['Bingo', 10], ['Haldiram bhujia', [['₹10', 10], ['₹55', 55]]], ['Peanuts 200g', 40]] },
  { tab: 'Biscuits', rows: [['Parle-G', [['₹5', 5], ['₹10', 10], ['₹25', 25]]], ['Good Day', [['₹10', 10], ['₹30', 30]]], ['Marie Gold', 30], ['Bourbon', 30], ['Hide & Seek', 30], ['Oreo', [['₹10', 10], ['₹30', 30]]]] },
  { tab: 'Cold drinks', rows: [['Coke', [['250ml', 20], ['750ml', 40], ['2L', 95]]], ['Thums Up', [['250ml', 20], ['750ml', 40], ['2L', 95]]], ['Sprite 750ml', 40], ['Frooti', [['₹10', 10], ['₹20', 20]]], ['Water', [['500ml', 10], ['1L', 20]]], ['Red Bull', 125]] },
  { tab: 'Daily needs', rows: [['Matchbox', 2], ['Soap', [['Lux', 38], ['Lifebuoy', 35], ['Dettol', 45]]], ['Surf Excel 500g', 75], ['Vim bar', 10], ['Colgate 100g', 55], ['Agarbatti', 30], ['Candle', 5]] },
];

const FRUITS_VEG: StarterTab[] = [
  { tab: 'Vegetables', rows: [['Potato', 30, 'kg'], ['Onion', 40, 'kg'], ['Tomato', 40, 'kg'], ['Cauliflower', 50, 'kg'], ['Cabbage', 30, 'kg'], ['Brinjal', 40, 'kg'], ['Lady finger', 60, 'kg'], ['Capsicum', 80, 'kg'], ['Carrot', 50, 'kg'], ['Peas', 80, 'kg'], ['Cucumber', 40, 'kg'], ['Bottle gourd', 30, 'kg']] },
  { tab: 'Leafy & herbs', rows: [['Coriander bunch', 10], ['Mint bunch', 10], ['Spinach bunch', 20], ['Methi bunch', 20], ['Green chilli', 80, 'kg'], ['Ginger', 120, 'kg'], ['Garlic', 200, 'kg'], ['Lemon', 5]] },
  { tab: 'Fruits', rows: [['Banana (dozen)', 60], ['Apple', 160, 'kg'], ['Orange', 80, 'kg'], ['Papaya', 40, 'kg'], ['Pomegranate', 160, 'kg'], ['Grapes', 100, 'kg'], ['Watermelon', 30, 'kg'], ['Guava', 60, 'kg'], ['Chikoo', 80, 'kg'], ['Coconut', 40]] },
];

const PHARMACY: StarterTab[] = [
  { tab: 'Fever & pain', rows: [['Dolo 650 (strip)', 34], ['Crocin Advance (strip)', 30], ['Calpol 500 (strip)', 16], ['Combiflam (strip)', 45], ['Disprin (strip)', 12], ['Moov 50g', 185], ['Volini gel 30g', 150], ['Iodex 40g', 120]] },
  { tab: 'Cold & cough', rows: [['Vicks VapoRub', [['25ml', 110], ['50ml', 190]]], ['Vicks Action 500 (strip)', 50], ['Benadryl syrup 100ml', 125], ['Strepsils (strip)', 45], ['Halls', 10], ['Otrivin nasal spray', 110], ['Cetirizine (strip)', 20]] },
  { tab: 'Stomach', rows: [['ORS', [['Electral 21g', 22], ['ORSL 200ml', 40]]], ['Eno', [['Sachet', 10], ['100g', 150]]], ['Digene', [['Tablets strip', 25], ['Syrup 200ml', 140]]], ['Pudin Hara', 40], ['Hajmola', 30], ['Isabgol 100g', 150], ['Gelusil (strip)', 30]] },
  { tab: 'First aid', rows: [['Band-Aid (10)', 25], ['Dettol liquid', [['60ml', 45], ['125ml', 90]]], ['Savlon 100ml', 80], ['Cotton 50g', 40], ['Crepe bandage', 120], ['Betadine 15g', 110], ['Burnol 20g', 70], ['Soframycin 30g', 75]] },
  { tab: 'Baby care', rows: [['Diapers', [['Small', 15], ['Medium', 17], ['Large', 19]]], ["Johnson's baby powder 100g", 120], ["Johnson's baby oil 100ml", 160], ['Gripe water', 70], ['Baby wipes', 99], ['Cerelac 300g', 260]] },
  { tab: 'Personal care', rows: [['Sanitary pads', [['Whisper 7', 45], ['Stayfree 6', 40]]], ['Hand sanitizer 100ml', 50], ['Face mask', 10], ['Toothpaste 100g', 55], ['Vaseline 50ml', 75], ['Boroline', 45], ['Condoms', [['3 pack', 50], ['10 pack', 150]]]] },
  { tab: 'Supplements', rows: [['Glucon-D 500g', 190], ['Horlicks 500g', 290], ['Revital H (10)', 110], ['Becosules (strip)', 50], ['Limcee (strip)', 25], ['Shelcal 500 (strip)', 120]] },
];

const BAKERY: StarterTab[] = [
  { tab: 'Cakes', rows: [['Pastry', [['Black Forest', 70], ['Pineapple', 60], ['Chocolate', 80]]], ['Cake 500g', [['Black Forest', 400], ['Pineapple', 350], ['Chocolate truffle', 500]]], ['Cake 1kg', [['Black Forest', 750], ['Pineapple', 650], ['Chocolate truffle', 950]]], ['Cupcake', 40], ['Brownie', 60], ['Plum cake', 120]] },
  { tab: 'Breads', rows: [['Bread', [['White', 45], ['Brown', 55], ['Multigrain', 65]]], ['Pav 6 pcs', 30], ['Bun', 15], ['Garlic bread', 80], ['Rusk 300g', 70], ['Burger bun (4)', 50]] },
  { tab: 'Snacks', rows: [['Puff', [['Veg', 25], ['Paneer', 35], ['Egg', 30]]], ['Patties', 25], ['Sandwich', [['Veg', 50], ['Grilled', 70]]], ['Pizza slice', 60], ['Samosa', 15], ['Khari 200g', 60]] },
  { tab: 'Cookies & sweets', rows: [['Cookies 250g', [['Butter', 120], ['Atta', 100], ['Choco chip', 150]]], ['Nankhatai 250g', 110], ['Doughnut', 50], ['Muffin', 45], ['Cream roll', 25]] },
  { tab: 'Drinks', rows: [['Cold coffee', 80], ['Soft drink 250ml', 20], ['Water 1L', 20], ['Tea', 15], ['Coffee', 25]] },
];

const HARDWARE: StarterTab[] = [
  { tab: 'Electrical', rows: [['LED bulb', [['9W', 90], ['12W', 130], ['20W', 220]]], ['Tube light 20W', 250], ['Switch', [['6A', 25], ['16A', 60]]], ['Socket', [['6A', 40], ['16A', 90]]], ['Wire (per metre)', [['1 sq mm', 15], ['1.5 sq mm', 22], ['2.5 sq mm', 35]]], ['Holder', 30], ['Extension board', 250], ['Insulation tape', 15], ['Plug top', 40]] },
  { tab: 'Plumbing', rows: [['PVC pipe (per ft)', [['½ inch', 12], ['¾ inch', 18], ['1 inch', 25]]], ['Tap', [['Plastic', 80], ['Brass', 350]]], ['Elbow', 10], ['Tee', 12], ['Teflon tape', 15], ['M-seal', 40], ['Hose pipe (per m)', 30]] },
  { tab: 'Tools', rows: [['Screwdriver', 80], ['Hammer', 250], ['Plier', 180], ['Measuring tape 5m', 150], ['Hacksaw blade', 30], ['Drill bit', 40]] },
  { tab: 'Fasteners', rows: [['Screws (packet)', 40], ['Nails (per kg)', 120], ['Wall plug (packet)', 30], ['Nut bolt', 5], ['Hinge', 60], ['Tower bolt', 70], ['Lock', [['Small', 120], ['Medium', 250]]]] },
  { tab: 'Paint & glue', rows: [['Fevicol', [['50g', 20], ['250g', 75], ['1kg', 260]]], ['Fevikwik', 10], ['Paint brush', [['1 inch', 30], ['2 inch', 50], ['4 inch', 100]]], ['Sandpaper', 10], ['Putty 1kg', 70], ['Thinner 500ml', 90]] },
];

const GARMENTS: StarterTab[] = [
  { tab: 'Men', rows: [['T-shirt', [['S', 299], ['M', 299], ['L', 299], ['XL', 349]]], ['Shirt', [['M', 699], ['L', 699], ['XL', 749]]], ['Jeans', [['30', 999], ['32', 999], ['34', 999], ['36', 1099]]], ['Vest', 120], ['Brief', 150], ['Socks pair', 80], ['Handkerchief', 40]] },
  { tab: 'Women', rows: [['Kurti', [['S', 499], ['M', 499], ['L', 499], ['XL', 549]]], ['Leggings', 299], ['Dupatta', 249], ['Nightie', 399], ['Saree', 999], ['Bra', 299]] },
  { tab: 'Kids', rows: [['Kids T-shirt', [['2-3 yr', 199], ['4-5 yr', 229], ['6-7 yr', 249]]], ['Kids shorts', 199], ['Frock', 399], ['School socks', 60], ['Baby romper', 299]] },
  { tab: 'Accessories', rows: [['Belt', 299], ['Cap', 149], ['Wallet', 299], ['Towel', 199], ['Bag', 99]] },
];

const LISTS: Partial<Record<CatalogSection, StarterTab[]>> = { kirana: KIRANA, fruits_veg: FRUITS_VEG, pharmacy: PHARMACY, bakery: BAKERY, hardware: HARDWARE, garments: GARMENTS };

/** The ready-made keys for the shop's kinds (first kind that has a list), or null. */
export function starterFor(sections: CatalogSection[] | undefined): { section: CatalogSection; tabs: StarterTab[] } | null {
  for (const s of sections ?? []) if (LISTS[s]) return { section: s, tabs: LISTS[s]! };
  return null;
}

/** Items a starter tab makes (versions counted). */
export const starterCount = (t: StarterTab) => t.rows.reduce((a, r) => a + (Array.isArray(r[1]) ? r[1].length : 1), 0);
