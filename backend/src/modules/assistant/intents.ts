/**
 * Распознавание намерений помощника Plon — без нейросети: нормализация текста,
 * поиск ключевых основ слов на четырёх языках (PL / UA / RU / EN) и выделение
 * предмета вопроса («сколько стоит лосось» → «лосось»).
 *
 * Правила проверяются по порядку, побеждает первое совпавшее: так «стать фермером»
 * не путается с «покажи фермеров», а «быстрая доставка» — с вопросом о доставке.
 */

export type Intent =
  | 'greeting'
  | 'thanks'
  | 'help'
  | 'farmer_stock'
  | 'become_supplier'
  | 'pricing_explained'
  | 'registration'
  | 'payment'
  | 'contact'
  | 'tag_local'
  | 'tag_fast'
  | 'tag_recommended'
  | 'delivery'
  | 'order'
  | 'cheapest'
  | 'most_expensive'
  | 'price'
  | 'category'
  | 'product_search'
  | 'unknown';

export interface ParsedQuestion {
  intent: Intent;
  /** Предмет вопроса без служебных слов — что искать в каталоге. */
  term: string;
  /** Категория каталога, если она названа в вопросе. */
  categorySlug: string | null;
  normalized: string;
}

/** Нижний регистр, «ё» → «е», без знаков препинания (польские буквы сохраняются). */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{N}%\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const has = (text: string, stems: readonly string[]) => stems.some((s) => text.includes(s));

// ---------------------------------- Словари ----------------------------------

const RULES: { intent: Intent; stems: readonly string[]; maxWords?: number }[] = [
  { intent: 'thanks', stems: ['спасиб', 'благодар', 'дякую', 'dziękuj', 'dziekuj', 'thank'] },
  {
    intent: 'greeting',
    stems: ['привет', 'здравствуй', 'добрый день', 'доброе утро', 'привіт', 'вітаю', 'добрий день', 'cześć', 'czesc', 'dzień dobry', 'dzien dobry', 'witam', 'hej', 'hello', 'hi', 'hey'],
    maxWords: 4,
  },
  {
    intent: 'help',
    stems: ['что ты умеешь', 'что умеешь', 'помощь', 'помоги', 'що ти вмієш', 'допомож', 'допомог', 'co potrafisz', 'co umiesz', 'pomoc', 'pomóż', 'help', 'what can you'],
  },
  {
    intent: 'farmer_stock',
    stems: ['мой склад', 'мои товары', 'моих товар', 'мій склад', 'мої товари', 'моїх товар', 'mój magazyn', 'moj magazyn', 'moje produkty', 'my stock', 'my products', 'my warehouse'],
  },
  {
    intent: 'become_supplier',
    stems: ['стать поставщ', 'стать фермер', 'как продавать', 'хочу продавать', 'стати постачальн', 'стати фермер', 'продавати', 'zostać dostawc', 'zostac dostawc', 'zostać rolnik', 'sprzedawać', 'sprzedawac', 'become a supplier', 'become a seller', 'sell on', 'sell my'],
  },
  {
    intent: 'pricing_explained',
    stems: ['откуда цен', 'как формир', 'почему цен', 'почему такая цен', 'звідки ціна', 'як формуєть', 'чому ціна', 'skąd cen', 'skad cen', 'jak powstaje cen', 'dlaczego cen', 'how are prices', 'how is the price', 'why is the price', 'where do prices'],
  },
  {
    intent: 'registration',
    stems: ['регистр', 'зарегистр', 'реєстрац', 'зареєстр', 'rejestr', 'załóż kont', 'zaloz kont', 'register', 'sign up', 'signup', 'nip'],
  },
  {
    intent: 'payment',
    stems: ['оплат', 'платеж', 'счет', 'фактур', 'рахун', 'płatn', 'platn', 'zapłat', 'zaplat', 'faktur', 'payment', 'pay ', 'invoice'],
  },
  {
    intent: 'contact',
    stems: ['контакт', 'поддержк', 'связаться', 'оператор', 'підтримк', 'звязат', 'kontakt', 'wsparci', 'support', 'contact'],
  },
  { intent: 'tag_fast', stems: ['быстр', 'срочн', 'швидк', 'терміново', 'szybk', 'ekspres', 'fast', 'express', 'urgent'] },
  {
    intent: 'tag_local',
    stems: ['местн', 'фермер', 'локальн', 'місцев', 'фермер', 'lokaln', 'rolnik', 'gospodarstw', 'local', 'farmer'],
  },
  {
    intent: 'tag_recommended',
    stems: ['рекоменд', 'посовет', 'советуешь', 'порадь', 'рекоменд', 'polec', 'rekomend', 'recommend', 'suggest'],
  },
  { intent: 'delivery', stems: ['доставк', 'доставят', 'привез', 'достав', 'dostaw', 'dowóz', 'dowoz', 'delivery', 'deliver', 'shipping'] },
  {
    intent: 'order',
    stems: ['оформ', 'как заказ', 'сделать заказ', 'корзин', 'замовлен', 'замовити', 'кошик', 'zamów', 'zamow', 'zamówien', 'zamowien', 'koszyk', 'how to order', 'place an order', 'checkout', 'cart'],
  },
  { intent: 'cheapest', stems: ['дешев', 'недорог', 'подешевле', 'дешевш', 'дешев', 'najtań', 'najtan', 'tani', 'tańsz', 'cheap', 'lowest price'] },
  { intent: 'most_expensive', stems: ['самый дорог', 'самое дорог', 'самые дорог', 'найдорожч', 'najdroż', 'najdroz', 'most expensive'] },
  {
    intent: 'price',
    stems: ['сколько стоит', 'сколько стоят', 'почем', 'цена', 'цены', 'стоимост', 'есть ли', 'в наличии', 'скільки коштує', 'скільки коштують', 'ціна', 'ціни', 'в наявності', 'ile kosztuje', 'ile kosztują', 'ile kosztuja', 'cena', 'ceny', 'czy jest', 'czy są', 'czy macie', 'how much', 'price', 'cost', 'in stock', 'do you have'],
  },
];

/** Категории каталога: основы слов на четырёх языках → слаг категории. */
const CATEGORY_STEMS: { slug: string; stems: readonly string[] }[] = [
  { slug: 'dairy-eggs', stems: ['молочк', 'молочн', 'яйц', 'молочк', 'яєц', 'яйц', 'nabiał', 'nabial', 'jaj', 'dairy', 'egg'] },
  { slug: 'meat-fish', stems: ['мяс', 'рыб', 'мяс', 'мясн', 'мяс', 'м ясо', 'мясо', 'риб', 'mięs', 'mies', 'ryb', 'meat', 'fish'] },
  { slug: 'vegetables-fruits', stems: ['овощ', 'фрукт', 'овоч', 'фрукт', 'warzyw', 'owoc', 'vegetabl', 'fruit', 'veggie'] },
  { slug: 'bakery', stems: ['выпечк', 'хлеб', 'булочк', 'випічк', 'хліб', 'pieczyw', 'chleb', 'bułk', 'bulk', 'bakery', 'bread'] },
  { slug: 'dry-goods', stems: ['бакале', 'круп', 'мука', 'муку', 'бакалі', 'борошн', 'produkty such', 'sypk', 'mąk', 'dry goods', 'flour'] },
  { slug: 'herbs-spices', stems: ['трав', 'специ', 'приправ', 'зелень', 'спеці', 'прянощ', 'zioł', 'ziol', 'przypraw', 'herb', 'spice'] },
  { slug: 'oils-fats', stems: ['раститель', 'олія', 'olej', 'tłuszcz', 'tluszcz', 'oil'] },
  { slug: 'beverages', stems: ['напит', 'напо', 'napoj', 'napój', 'drink', 'beverage'] },
];

/** Служебные слова — не предмет вопроса. */
const STOPWORDS = new Set([
  // RU
  'сколько', 'стоит', 'стоят', 'цена', 'цены', 'стоимость', 'почем', 'почём', 'есть', 'ли', 'в', 'во', 'наличии', 'на', 'а',
  'у', 'вас', 'и', 'по', 'за', 'кг', 'килограмм', 'покажи', 'покажите', 'найди', 'найдите', 'нужен', 'нужна', 'нужно',
  'нужны', 'хочу', 'мне', 'какая', 'какой', 'какие', 'что', 'это', 'пожалуйста', 'подскажи', 'подскажите', 'скажи', 'сейчас',
  'из', 'самый', 'самое', 'самая', 'самые', 'дешевый', 'дешевое', 'дешевая', 'дешевые', 'дорогой', 'дорогое', 'дорогая',
  // UA
  'скільки', 'коштує', 'коштують', 'ціна', 'ціни', 'є', 'наявності', 'знайди', 'будь', 'ласка', 'мені', 'яка', 'який',
  'які', 'що', 'зараз', 'з',
  // PL
  'ile', 'kosztuje', 'kosztują', 'kosztuja', 'cena', 'ceny', 'czy', 'jest', 'są', 'sa', 'macie', 'stanie', 'dostępne',
  'dostępny', 'pokaż', 'pokaz', 'znajdź', 'znajdz', 'proszę', 'prosze', 'mi', 'w', 'jaka', 'jaki', 'jakie', 'co', 'teraz',
  'najtańszy', 'najtańsze', 'najtańsza', 'najtansze', 'z',
  // EN
  'how', 'much', 'is', 'are', 'the', 'a', 'an', 'price', 'of', 'for', 'cost', 'costs', 'does', 'do', 'you', 'have', 'in',
  'stock', 'show', 'me', 'find', 'please', 'what', 'available', 'any', 'cheapest', 'some', 'i', 'need', 'want', 'kg',
]);

export function detectCategory(normalized: string): string | null {
  for (const { slug, stems } of CATEGORY_STEMS) if (has(normalized, stems)) return slug;
  return null;
}

/** Предмет вопроса: всё, что осталось после удаления служебных слов. */
export function extractTerm(normalized: string): string {
  return normalized
    .split(' ')
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .join(' ')
    .trim();
}

export function parseQuestion(text: string): ParsedQuestion {
  const normalized = normalize(text);
  const words = normalized ? normalized.split(' ').length : 0;
  const categorySlug = detectCategory(normalized);
  const term = extractTerm(normalized);

  if (!normalized) return { intent: 'unknown', term, categorySlug, normalized };

  // Пробелы по краям — чтобы короткие слова («hi», «pay») не срабатывали внутри других.
  const padded = ` ${normalized} `;
  for (const rule of RULES) {
    if (rule.maxWords !== undefined && words > rule.maxWords) continue;
    const matched = rule.stems.some((s) => (s.length <= 3 ? padded.includes(` ${s} `) : padded.includes(s)));
    if (matched) return { intent: rule.intent, term, categorySlug, normalized };
  }

  if (categorySlug) return { intent: 'category', term, categorySlug, normalized };
  if (term) return { intent: 'product_search', term, categorySlug, normalized };
  return { intent: 'unknown', term, categorySlug, normalized };
}

// --------------------------- Поиск по неточному слову ---------------------------

/** Разговорные названия → как товар назван в каталоге. */
const SYNONYMS: Record<string, string> = {
  помидор: 'томат',
  помидоры: 'томаты',
  помидоров: 'томат',
  помідор: 'томат',
  помідори: 'томат',
  картошка: 'картофель',
  картошку: 'картофель',
  картошки: 'картофель',
  курица: 'кури',
  курицу: 'кури',
  курицы: 'кури',
  курятина: 'кури',
  pomidor: 'pomidory',
  kurczak: 'kurczak',
  tomato: 'tomatoes',
  potato: 'potatoes',
  chicken: 'chicken',
};

/**
 * Варианты поискового слова от точного к грубому: само слово, синоним из словаря,
 * основа без окончания («лосося» → «лосос», «молока» → «молок»).
 */
export function searchVariants(term: string): string[] {
  const variants: string[] = [];
  const push = (v: string) => {
    const s = v.trim();
    if (s.length >= 3 && !variants.includes(s)) variants.push(s);
  };

  push(term);
  const words = term.split(' ').filter(Boolean).sort((a, b) => b.length - a.length);
  for (const word of words) {
    push(word);
    if (SYNONYMS[word]) push(SYNONYMS[word]!);
    if (word.length > 4) push(word.slice(0, -1));
    if (word.length > 5) push(word.slice(0, -2));
  }
  return variants;
}
