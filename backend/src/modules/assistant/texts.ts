/**
 * Шаблоны ответов помощника на четырёх языках интерфейса Plon.
 * Справочные ответы описывают только то, что в системе действительно есть.
 */

export type Lang = 'PL' | 'UA' | 'RU' | 'EN';

interface Line {
  name: string;
  price: string;
  unit: string;
  supplier: string;
  stock: number;
}

type Texts = {
  greeting: string;
  thanks: string;
  help: string;
  unknown: string;
  askWhichProduct: string;
  notFound: (term: string) => string;
  found: (count: number) => string;
  line: (l: Line) => string;
  single: (l: Line) => string;
  category: (name: string, total: number) => string;
  emptyCategory: (name: string) => string;
  tagLocal: (total: number) => string;
  tagFast: (total: number) => string;
  tagRecommended: (total: number) => string;
  cheapest: (scope: string | null) => string;
  mostExpensive: (scope: string | null) => string;
  farmerOnly: string;
  farmerStock: (s: { total: number; available: number; winning: number; low: number }) => string;
  faq: Record<'order' | 'delivery' | 'payment' | 'registration' | 'pricing_explained' | 'become_supplier' | 'contact', string>;
  suggestions: string[];
  farmerSuggestions: string[];
};

const stockWord = {
  RU: (n: number) => (n > 0 ? `в наличии ${n}` : 'нет в наличии'),
  UA: (n: number) => (n > 0 ? `в наявності ${n}` : 'немає в наявності'),
  PL: (n: number) => (n > 0 ? `na stanie ${n}` : 'brak na stanie'),
  EN: (n: number) => (n > 0 ? `${n} in stock` : 'out of stock'),
};

export const TEXTS: Record<Lang, Texts> = {
  RU: {
    greeting: 'Здравствуйте! Я помощник Plon. Подскажу цены и наличие товаров, покажу категории и местных фермеров, расскажу про заказ и доставку.',
    thanks: 'Пожалуйста! Если что-то ещё понадобится — спрашивайте.',
    help: 'Я умею:\n• называть цену и наличие: «сколько стоит лосось»\n• показывать категории: «что есть из молочки»\n• подбирать товары местных фермеров и с быстрой доставкой\n• находить самое дешёвое: «самые дешёвые овощи»\n• объяснять, как оформить заказ, доставку и оплату.',
    unknown: 'Не совсем понял вопрос. Попробуйте, например, так:',
    askWhichProduct: 'Какой товар вас интересует? Напишите, например: «сколько стоит лосось».',
    notFound: (term) => `Не нашёл в каталоге «${term}». Попробуйте другое название или посмотрите категории.`,
    found: (count) => `Нашёл товаров: ${count}.`,
    line: (l) => `• ${l.name} — ${l.price}/${l.unit}, ${l.supplier}, ${stockWord.RU(l.stock)} ${l.unit}`,
    single: (l) => `${l.name}: ${l.price} за ${l.unit}. Поставщик — ${l.supplier}, ${stockWord.RU(l.stock)} ${l.unit}.`,
    category: (name, total) => `В категории «${name}» товаров: ${total}. Вот несколько:`,
    emptyCategory: (name) => `В категории «${name}» сейчас нет товаров в продаже.`,
    tagLocal: (total) => `Товаров от местных фермеров: ${total}. Вот несколько:`,
    tagFast: (total) => `С быстрой доставкой (⚡ 2h) товаров: ${total}. Вот несколько:`,
    tagRecommended: (total) => `Рекомендуемых товаров: ${total}. Вот они:`,
    cheapest: (scope) => (scope ? `Самое дешёвое в категории «${scope}»:` : 'Самые дешёвые товары сейчас:'),
    mostExpensive: (scope) => (scope ? `Самое дорогое в категории «${scope}»:` : 'Самые дорогие товары сейчас:'),
    farmerOnly: 'Склад есть у фермеров. Войдите как фермер, чтобы спросить о своих товарах.',
    farmerStock: (s) =>
      `На вашем складе позиций: ${s.total}, в продаже: ${s.available}. Ваша цена сейчас в каталоге у ${s.winning} из них. Заканчиваются: ${s.low}.`,
    faq: {
      order: 'Добавьте товары в корзину кнопкой «+» в каталоге или «Добавить в заказ» на карточке товара, затем откройте «Корзину» и нажмите «Оформить заказ».',
      delivery: 'Доставка приходит в окно, указанное для вашего заведения (например, 06:00–10:00) — его можно изменить в настройках. Товары с меткой ⚡ 2h доставляются быстрее.',
      payment: 'Оплата — банковским переводом по фактуре VAT, срок оплаты 14 дней. Фактуры открываются из раздела «Заказы».',
      registration: 'Нажмите «Регистрация», выберите роль — ресторан, фермер или водитель — и укажите компанию и NIP: 10 цифр, можно с дефисами, система проверяет контрольную сумму.',
      pricing_explained: 'Цены дают поставщики. Plon выбирает лучшее предложение: сначала то, что есть в наличии, затем самое дешёвое. Фермер меняет цену на своём складе — и она сразу видна в каталоге.',
      become_supplier: 'Зарегистрируйтесь с ролью «Фермер» — откроется «Склад»: добавляйте товары, цены и остатки, и они сразу появятся в каталоге ресторанов.',
      contact: 'Я отвечаю на вопросы о каталоге, ценах, заказах и доставке. По остальным вопросам — администратор площадки (в демо-версии admin@plon.local).',
    },
    suggestions: ['Сколько стоит лосось?', 'Что есть из молочки?', 'Покажи местных фермеров', 'Как оформить заказ?'],
    farmerSuggestions: ['Мой склад', 'Откуда берутся цены?', 'Самые дешёвые овощи'],
  },
  UA: {
    greeting: 'Вітаю! Я помічник Plon. Підкажу ціни й наявність товарів, покажу категорії та місцевих фермерів, розповім про замовлення і доставку.',
    thanks: 'Будь ласка! Якщо ще щось знадобиться — питайте.',
    help: 'Я вмію:\n• називати ціну й наявність: «скільки коштує лосось»\n• показувати категорії: «що є з молочки»\n• добирати товари місцевих фермерів і зі швидкою доставкою\n• знаходити найдешевше: «найдешевші овочі»\n• пояснювати, як оформити замовлення, доставку й оплату.',
    unknown: 'Не зовсім зрозумів питання. Спробуйте, наприклад, так:',
    askWhichProduct: 'Який товар вас цікавить? Напишіть, наприклад: «скільки коштує лосось».',
    notFound: (term) => `Не знайшов у каталозі «${term}». Спробуйте іншу назву або перегляньте категорії.`,
    found: (count) => `Знайшов товарів: ${count}.`,
    line: (l) => `• ${l.name} — ${l.price}/${l.unit}, ${l.supplier}, ${stockWord.UA(l.stock)} ${l.unit}`,
    single: (l) => `${l.name}: ${l.price} за ${l.unit}. Постачальник — ${l.supplier}, ${stockWord.UA(l.stock)} ${l.unit}.`,
    category: (name, total) => `У категорії «${name}» товарів: ${total}. Ось кілька:`,
    emptyCategory: (name) => `У категорії «${name}» зараз немає товарів у продажу.`,
    tagLocal: (total) => `Товарів від місцевих фермерів: ${total}. Ось кілька:`,
    tagFast: (total) => `Зі швидкою доставкою (⚡ 2h) товарів: ${total}. Ось кілька:`,
    tagRecommended: (total) => `Рекомендованих товарів: ${total}. Ось вони:`,
    cheapest: (scope) => (scope ? `Найдешевше в категорії «${scope}»:` : 'Найдешевші товари зараз:'),
    mostExpensive: (scope) => (scope ? `Найдорожче в категорії «${scope}»:` : 'Найдорожчі товари зараз:'),
    farmerOnly: 'Склад є у фермерів. Увійдіть як фермер, щоб запитати про свої товари.',
    farmerStock: (s) =>
      `На вашому складі позицій: ${s.total}, у продажу: ${s.available}. Ваша ціна зараз у каталозі в ${s.winning} з них. Закінчуються: ${s.low}.`,
    faq: {
      order: 'Додайте товари до кошика кнопкою «+» у каталозі або «Додати до замовлення» на картці товару, потім відкрийте «Кошик» і натисніть «Оформити замовлення».',
      delivery: 'Доставка приходить у вікно, вказане для вашого закладу (наприклад, 06:00–10:00) — його можна змінити в налаштуваннях. Товари з позначкою ⚡ 2h доставляються швидше.',
      payment: 'Оплата — банківським переказом за фактурою VAT, строк оплати 14 днів. Фактури відкриваються з розділу «Замовлення».',
      registration: 'Натисніть «Реєстрація», оберіть роль — ресторан, фермер або водій — і вкажіть компанію та NIP: 10 цифр, можна з дефісами, система перевіряє контрольну суму.',
      pricing_explained: 'Ціни дають постачальники. Plon обирає найкращу пропозицію: спершу ту, що є в наявності, потім найдешевшу. Фермер змінює ціну на своєму складі — і вона одразу видна в каталозі.',
      become_supplier: 'Зареєструйтеся з роллю «Фермер» — відкриється «Склад»: додавайте товари, ціни й залишки, і вони одразу з’являться в каталозі ресторанів.',
      contact: 'Я відповідаю на питання про каталог, ціни, замовлення й доставку. З інших питань — адміністратор майданчика (у демо-версії admin@plon.local).',
    },
    suggestions: ['Скільки коштує лосось?', 'Що є з молочки?', 'Покажи місцевих фермерів', 'Як оформити замовлення?'],
    farmerSuggestions: ['Мій склад', 'Звідки беруться ціни?', 'Найдешевші овочі'],
  },
  PL: {
    greeting: 'Cześć! Jestem asystentem Plon. Podam ceny i dostępność produktów, pokażę kategorie i lokalnych rolników, wyjaśnię zamówienia i dostawy.',
    thanks: 'Proszę bardzo! Jeśli czegoś jeszcze potrzebujesz — pytaj.',
    help: 'Potrafię:\n• podać cenę i dostępność: „ile kosztuje łosoś”\n• pokazać kategorie: „co macie z nabiału”\n• dobrać produkty lokalnych rolników i z szybką dostawą\n• znaleźć najtańsze: „najtańsze warzywa”\n• wyjaśnić zamówienie, dostawę i płatność.',
    unknown: 'Nie do końca rozumiem pytanie. Spróbuj na przykład tak:',
    askWhichProduct: 'Jaki produkt Cię interesuje? Napisz na przykład: „ile kosztuje łosoś”.',
    notFound: (term) => `Nie znalazłem w katalogu „${term}”. Spróbuj innej nazwy albo zajrzyj do kategorii.`,
    found: (count) => `Znalazłem produktów: ${count}.`,
    line: (l) => `• ${l.name} — ${l.price}/${l.unit}, ${l.supplier}, ${stockWord.PL(l.stock)} ${l.unit}`,
    single: (l) => `${l.name}: ${l.price} za ${l.unit}. Dostawca — ${l.supplier}, ${stockWord.PL(l.stock)} ${l.unit}.`,
    category: (name, total) => `W kategorii „${name}” jest produktów: ${total}. Oto kilka:`,
    emptyCategory: (name) => `W kategorii „${name}” nie ma teraz produktów w sprzedaży.`,
    tagLocal: (total) => `Produktów od lokalnych rolników: ${total}. Oto kilka:`,
    tagFast: (total) => `Z szybką dostawą (⚡ 2h) produktów: ${total}. Oto kilka:`,
    tagRecommended: (total) => `Polecanych produktów: ${total}. Oto one:`,
    cheapest: (scope) => (scope ? `Najtańsze w kategorii „${scope}”:` : 'Najtańsze produkty teraz:'),
    mostExpensive: (scope) => (scope ? `Najdroższe w kategorii „${scope}”:` : 'Najdroższe produkty teraz:'),
    farmerOnly: 'Magazyn mają rolnicy. Zaloguj się jako rolnik, aby zapytać o swoje produkty.',
    farmerStock: (s) =>
      `W Twoim magazynie pozycji: ${s.total}, w sprzedaży: ${s.available}. Twoja cena jest teraz w katalogu dla ${s.winning} z nich. Kończą się: ${s.low}.`,
    faq: {
      order: 'Dodaj produkty do koszyka przyciskiem „+” w katalogu albo „Dodaj do zamówienia” na karcie produktu, potem otwórz „Koszyk” i kliknij „Złóż zamówienie”.',
      delivery: 'Dostawa przychodzi w oknie ustawionym dla Twojego lokalu (np. 06:00–10:00) — zmienisz je w ustawieniach. Produkty z oznaczeniem ⚡ 2h dostarczamy szybciej.',
      payment: 'Płatność przelewem bankowym na podstawie faktury VAT, termin 14 dni. Faktury otworzysz z sekcji „Zamówienia”.',
      registration: 'Kliknij „Rejestracja”, wybierz rolę — restauracja, rolnik albo kierowca — i podaj firmę oraz NIP: 10 cyfr, można z myślnikami, system sprawdza sumę kontrolną.',
      pricing_explained: 'Ceny podają dostawcy. Plon wybiera najlepszą ofertę: najpierw dostępną, potem najtańszą. Rolnik zmienia cenę w swoim magazynie — i od razu widać ją w katalogu.',
      become_supplier: 'Zarejestruj się z rolą „Rolnik” — otworzy się „Magazyn”: dodawaj produkty, ceny i stany, a od razu pojawią się w katalogu restauracji.',
      contact: 'Odpowiadam na pytania o katalog, ceny, zamówienia i dostawy. W innych sprawach — administrator platformy (w wersji demo admin@plon.local).',
    },
    suggestions: ['Ile kosztuje łosoś?', 'Co macie z nabiału?', 'Pokaż lokalnych rolników', 'Jak złożyć zamówienie?'],
    farmerSuggestions: ['Mój magazyn', 'Skąd biorą się ceny?', 'Najtańsze warzywa'],
  },
  EN: {
    greeting: 'Hi! I’m the Plon assistant. I can check prices and stock, show categories and local farmers, and explain ordering and delivery.',
    thanks: 'You’re welcome! Ask me anything else you need.',
    help: 'I can:\n• tell price and stock: “how much is salmon”\n• show categories: “what dairy do you have”\n• find products from local farmers and with fast delivery\n• find the cheapest: “cheapest vegetables”\n• explain ordering, delivery and payment.',
    unknown: 'I didn’t quite get that. Try, for example:',
    askWhichProduct: 'Which product are you interested in? For example: “how much is salmon”.',
    notFound: (term) => `I couldn’t find “${term}” in the catalog. Try another name or browse the categories.`,
    found: (count) => `Found ${count} products.`,
    line: (l) => `• ${l.name} — ${l.price}/${l.unit}, ${l.supplier}, ${stockWord.EN(l.stock)} ${l.unit}`,
    single: (l) => `${l.name}: ${l.price} per ${l.unit}. Supplier — ${l.supplier}, ${stockWord.EN(l.stock)} ${l.unit}.`,
    category: (name, total) => `“${name}” has ${total} products. Here are a few:`,
    emptyCategory: (name) => `“${name}” has no products on sale right now.`,
    tagLocal: (total) => `Products from local farmers: ${total}. Here are a few:`,
    tagFast: (total) => `Products with fast delivery (⚡ 2h): ${total}. Here are a few:`,
    tagRecommended: (total) => `Recommended products: ${total}. Here they are:`,
    cheapest: (scope) => (scope ? `Cheapest in “${scope}”:` : 'Cheapest products right now:'),
    mostExpensive: (scope) => (scope ? `Most expensive in “${scope}”:` : 'Most expensive products right now:'),
    farmerOnly: 'Warehouses belong to farmers. Sign in as a farmer to ask about your products.',
    farmerStock: (s) =>
      `Your warehouse has ${s.total} items, ${s.available} on sale. Your price is live in the catalog for ${s.winning} of them. Running low: ${s.low}.`,
    faq: {
      order: 'Add products to the cart with “+” in the catalog or “Add to order” on the product page, then open “Cart” and press “Checkout”.',
      delivery: 'Deliveries arrive in the window set for your venue (e.g. 06:00–10:00) — you can change it in settings. Products marked ⚡ 2h are delivered faster.',
      payment: 'Payment is by bank transfer against a VAT invoice, due in 14 days. Invoices open from the “Orders” section.',
      registration: 'Press “Sign up”, choose a role — restaurant, farmer or driver — and enter your company and NIP: 10 digits, dashes allowed; the system checks the checksum.',
      pricing_explained: 'Suppliers set the prices. Plon picks the best offer: in stock first, then the cheapest. When a farmer changes a price in their warehouse, the catalog shows it immediately.',
      become_supplier: 'Sign up with the “Farmer” role — you get a “Warehouse” where you add products, prices and stock, and they appear in restaurants’ catalog right away.',
      contact: 'I answer questions about the catalog, prices, orders and delivery. For anything else, contact the platform administrator (admin@plon.local in the demo).',
    },
    suggestions: ['How much is salmon?', 'What dairy do you have?', 'Show local farmers', 'How do I place an order?'],
    farmerSuggestions: ['My products', 'Where do prices come from?', 'Cheapest vegetables'],
  },
};
