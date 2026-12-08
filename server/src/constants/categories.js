// Single source of truth for item categories. The client reads them from GET /api/reports/categories.
const CATEGORIES = [
  { id: 'phone', label: 'Phone' },
  { id: 'laptop_tablet', label: 'Laptop or tablet' },
  { id: 'wallet_purse', label: 'Wallet or purse' },
  { id: 'keys', label: 'Keys' },
  { id: 'bag', label: 'Bag or backpack' },
  { id: 'id_cards', label: 'ID or cards' },
  { id: 'clothing', label: 'Clothing' },
  { id: 'jewellery_accessories', label: 'Jewellery or accessories' },
  { id: 'books_stationery', label: 'Books or stationery' },
  { id: 'other_electronics', label: 'Other electronics' },
  { id: 'water_bottle', label: 'Water bottle' },
  { id: 'other', label: 'Other' },
];

const CATEGORY_IDS = CATEGORIES.map((c) => c.id);

module.exports = { CATEGORIES, CATEGORY_IDS };