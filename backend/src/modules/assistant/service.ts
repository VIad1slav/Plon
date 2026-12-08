import type { Db } from '../../db/index.js';
import { CatalogService, type ProductFilters, type ProductListItem } from '../catalog/service.js';
import { FarmerService } from '../farmer/service.js';
import { parseQuestion, searchVariants, type Intent } from './intents.js';
import { TEXTS, type Lang } from './texts.js';

/**
 * Помощник Plon на правилах: распознаёт намерение, достаёт данные из каталога
 * и собирает ответ по шаблону. Нейросети нет — ответы предсказуемы, бесплатны
 * и опираются только на реальные данные базы.
 */

export interface AssistantReply {
  intent: Intent;
  text: string;
  /** Товары для карточек в чате — с ценой для покупателя, без закупочной. */
  products: ProductListItem[];
  /** Подсказки — готовые вопросы, которые можно нажать. */
  suggestions: string[];
}

export interface AssistantUser {
  id: string;
  role: string;
}

const SHOWN = 5;

export class AssistantService {
  private readonly catalog: CatalogService;
  private readonly farmer: FarmerService;

  constructor(db: Db) {
    this.catalog = new CatalogService(db);
    this.farmer = new FarmerService(db);
  }

  async answer(text: string, lang: Lang, user: AssistantUser | null): Promise<AssistantReply> {
    const t = TEXTS[lang];
    const q = parseQuestion(text);
    const isFarmer = user?.role === 'farmer';
    const suggestions = isFarmer ? t.farmerSuggestions : t.suggestions;
    const reply = (intent: Intent, body: string, products: ProductListItem[] = [], tips: string[] = []) => ({
      intent,
      text: body,
      products,
      suggestions: tips,
    });

    switch (q.intent) {
      case 'greeting':
        return reply('greeting', t.greeting, [], suggestions);
      case 'thanks':
        return reply('thanks', t.thanks);
      case 'help':
        return reply('help', t.help, [], suggestions);
      case 'order':
      case 'delivery':
      case 'payment':
      case 'registration':
      case 'pricing_explained':
      case 'become_supplier':
      case 'contact':
        return reply(q.intent, t.faq[q.intent]);

      case 'farmer_stock': {
        if (!user || !isFarmer) return reply('farmer_stock', t.farmerOnly);
        const { items } = await this.farmer.listProducts(user.id);
        const available = items.filter((i) => i.isAvailable);
        return reply(
          'farmer_stock',
          t.farmerStock({
            total: items.length,
            available: available.length,
            winning: available.filter((i) => i.isBestOffer).length,
            low: available.filter((i) => i.stock > 0 && i.stock < 50).length,
          }),
        );
      }

      case 'tag_local':
      case 'tag_fast':
      case 'tag_recommended': {
        const tag = { tag_local: 'local-farmers', tag_fast: 'fast-delivery', tag_recommended: 'ai-recommended' }[q.intent];
        const found = await this.find({ tags: [tag], categories: q.categorySlug ? [q.categorySlug] : undefined, inStock: true });
        const title = { tag_local: t.tagLocal, tag_fast: t.tagFast, tag_recommended: t.tagRecommended }[q.intent];
        return reply(q.intent, `${title(found.total)}\n${this.lines(found.items, lang)}`, found.items);
      }

      case 'cheapest':
      case 'most_expensive': {
        const found = await this.find({
          categories: q.categorySlug ? [q.categorySlug] : undefined,
          inStock: true,
          sort: q.intent === 'cheapest' ? 'price_asc' : 'price_desc',
        });
        const scope = q.categorySlug ? await this.categoryName(q.categorySlug, lang) : null;
        const title = q.intent === 'cheapest' ? t.cheapest(scope) : t.mostExpensive(scope);
        return reply(q.intent, `${title}\n${this.lines(found.items.slice(0, 3), lang)}`, found.items.slice(0, 3));
      }

      case 'price':
      case 'product_search': {
        if (!q.term) {
          // «Сколько стоит?» без товара, но с категорией — покажем категорию.
          if (q.categorySlug) return this.categoryReply(q.categorySlug, lang);
          return reply(q.intent, t.askWhichProduct, [], suggestions);
        }
        const items = await this.searchProducts(q.term);
        if (items.length === 1) return reply(q.intent, t.single(this.line(items[0]!, lang)), items);
        if (items.length > 1) {
          return reply(q.intent, `${t.found(items.length)}\n${this.lines(items, lang)}`, items);
        }
        // Товар не нашёлся, но названа категория («сколько стоит рыба») — покажем её.
        if (q.categorySlug) return this.categoryReply(q.categorySlug, lang);
        return reply(q.intent, t.notFound(q.term), [], suggestions);
      }

      case 'category':
        return this.categoryReply(q.categorySlug!, lang);

      default:
        return reply('unknown', t.unknown, [], suggestions);
    }
  }

  // ------------------------------ Вспомогательное ------------------------------

  private async find(filters: ProductFilters) {
    const result = await this.catalog.listProducts({ hasPrice: true, sort: 'name', ...filters }, { page: 1, limit: SHOWN });
    return { items: result.items, total: result.meta.total };
  }

  /** Поиск по неточному слову: точное совпадение → синоним → основа без окончания. */
  private async searchProducts(term: string): Promise<ProductListItem[]> {
    for (const variant of searchVariants(term)) {
      const { items } = await this.find({ q: variant });
      if (items.length > 0) return items;
    }
    return [];
  }

  private async categoryReply(slug: string, lang: Lang): Promise<AssistantReply> {
    const t = TEXTS[lang];
    const name = await this.categoryName(slug, lang);
    const found = await this.find({ categories: [slug] });
    if (found.total === 0) return { intent: 'category', text: t.emptyCategory(name), products: [], suggestions: t.suggestions };
    return {
      intent: 'category',
      text: `${t.category(name, found.total)}\n${this.lines(found.items, lang)}`,
      products: found.items,
      suggestions: [],
    };
  }

  private async categoryName(slug: string, lang: Lang): Promise<string> {
    const categories = await this.catalog.listCategories();
    const flat = (nodes: typeof categories): typeof categories => nodes.flatMap((n) => [n, ...flat(n.children)]);
    const category = flat(categories).find((c) => c.slug === slug);
    return category?.nameI18n[lang] ?? category?.name ?? slug;
  }

  private line(p: ProductListItem, lang: Lang) {
    return {
      name: p.nameI18n[lang] ?? p.nameI18n.PL ?? p.name,
      price: p.price ? `${p.price.amount.toFixed(2)} zł` : '—',
      unit: p.unit,
      supplier: p.supplier?.name ?? '—',
      stock: p.stock,
    };
  }

  private lines(items: ProductListItem[], lang: Lang): string {
    return items.map((p) => TEXTS[lang].line(this.line(p, lang))).join('\n');
  }
}
