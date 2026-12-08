import React, { createContext, useContext } from 'react';
import { fromApi, type Product } from '../data/products';
import { catalogApi } from '../lib/api';

/**
 * Переходы между экранами для глубоко вложенных компонентов (ИИ-инструменты,
 * виджеты панелей), чтобы не протаскивать колбэки через несколько уровней.
 */
interface NavContextType {
  /** Открыть каталог, при необходимости сразу с поисковым запросом. */
  openCatalog: (query?: string) => void;
  openProduct: (product: Product) => void;
}

const NavContext = createContext<NavContextType>({
  openCatalog: () => {},
  openProduct: () => {},
});

export const NavProvider = NavContext.Provider;

export const useNav = () => useContext(NavContext);

/** Первый товар каталога с ценой, подходящий под название (на любом из языков). */
export async function findProduct(name: string): Promise<Product | null> {
  const { items } = await catalogApi.products({ q: name, limit: 1 });
  return items.length ? fromApi(items[0]) : null;
}
