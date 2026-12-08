# Plon — интерфейс

React-приложение Plon из Figma Make ([исходный макет](https://www.figma.com/design/Rjp08dgAS3GBTJGRKvs3V2/Responsive-B2B-AI-Platform)),
подключённое к API из `../backend`.

```bash
npm install
npm run dev        # Vite на :5173, запросы /api уходят на бэкенд :3100
npm run build      # сборка в dist/ — её раздаёт бэкенд на своём порту
npm run typecheck  # проверка типов TypeScript
```

Адрес бэкенда для разработки меняется переменной `PLON_API_URL`
(по умолчанию `http://127.0.0.1:3100`).

Сборка с `VITE_DEMO_LOGIN=false` убирает с экрана входа кнопки быстрого входа
под демо-учётками — так нужно для публичного стенда.

## Где что

- `src/app/lib/api.ts` — клиент API: токены, автообновление сессии, типы ответов;
- `src/app/data/products.ts` — форма товара для экранов и перевод ответа API в неё;
- `src/app/context/` — вход (`auth`), роль (берётся у пользователя), корзина, заведение;
- `src/app/components/screens/` — экраны дизайна; каталог, карточка товара и склад
  фермера работают с сервером, остальные пока на демо-данных макета.
