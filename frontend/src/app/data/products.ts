// Товар витрины в том виде, в каком его рисуют экраны каталога, корзины и карточки.
// Раньше здесь лежал захардкоженный список; теперь товары приходят из API,
// а fromApi приводит ответ сервера к этой же форме — разметка экранов не меняется.

import type { ApiProduct, Lang } from '../lib/api';

export interface Product {
  id: string;
  slug: string;
  namePL: string;
  nameUA: string;
  nameRU: string;
  nameEN: string;
  category: string;
  price: number;
  currency: string;
  unit: string;
  stock: number;
  minOrder: number;
  image: string;
  supplier: string;
  supplierCity: string | null;
  isAIRecommended?: boolean;
  isLocalFarmer?: boolean;
  isFastDelivery?: boolean;
}

export function fromApi(p: ApiProduct): Product {
  const n = p.nameI18n ?? {};
  const fallback = n.PL || n.EN || p.name;
  return {
    id: p.id,
    slug: p.slug,
    namePL: n.PL || fallback,
    nameUA: n.UA || n.RU || fallback,
    nameRU: n.RU || n.UA || fallback,
    nameEN: n.EN || fallback,
    category: p.category?.slug ?? '',
    price: p.price?.amount ?? 0,
    currency: p.price?.currency ?? 'PLN',
    unit: p.unit,
    stock: p.stock,
    minOrder: p.minOrder,
    image: p.emoji ?? '📦',
    supplier: p.supplier?.name ?? '—',
    supplierCity: p.supplier?.city ?? null,
    isAIRecommended: p.tags.includes('ai-recommended'),
    isLocalFarmer: p.tags.includes('local-farmers'),
    isFastDelivery: p.tags.includes('fast-delivery'),
  };
}

export function productName(p: Pick<Product, 'namePL' | 'nameUA' | 'nameRU' | 'nameEN'>, lang: Lang): string {
  if (lang === 'PL') return p.namePL;
  if (lang === 'UA') return p.nameUA;
  if (lang === 'RU') return p.nameRU;
  return p.nameEN;
}
