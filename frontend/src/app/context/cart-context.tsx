import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Product } from '../data/products';
import { useAuth } from './auth-context';

interface CartItem {
  product: Product;
  quantity: number;
}

interface CartContextType {
  cart: CartItem[];
  addToCart: (productId: string, quantity?: number) => void;
  removeFromCart: (productId: string) => void;
  updateQuantity: (productId: string, quantity: number) => void;
  clearCart: () => void;
  getCartTotal: () => number;
  getCartItemQuantity: (productId: string) => number;
  /**
   * Экраны каталога сообщают корзине о загруженных товарах: так addToCart(id)
   * находит товар, а цены в корзине обновляются вместе с каталогом.
   */
  registerProducts: (products: Product[]) => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

const storageKey = (userId: string | undefined) => `plon.cart.${userId ?? 'guest'}`;

function loadCart(key: string): CartItem[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as CartItem[]) : [];
  } catch {
    return [];
  }
}

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const key = storageKey(user?.id);
  const [cart, setCart] = useState<CartItem[]>(() => loadCart(key));
  const known = useRef(new Map<string, Product>());

  // У каждого пользователя своя корзина; при смене пользователя подгружаем его.
  useEffect(() => {
    setCart(loadCart(key));
  }, [key]);

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(cart));
    } catch {
      // Хранилище недоступно — корзина просто не переживёт перезагрузку.
    }
  }, [cart, key]);

  const registerProducts = useCallback((products: Product[]) => {
    for (const p of products) known.current.set(p.id, p);
    // Цена и остаток в корзине — всегда по последним данным каталога.
    setCart((prev) => {
      let changed = false;
      const next = prev.map((item) => {
        const fresh = known.current.get(item.product.id);
        if (fresh && (fresh.price !== item.product.price || fresh.stock !== item.product.stock)) {
          changed = true;
          return { ...item, product: fresh };
        }
        return item;
      });
      return changed ? next : prev;
    });
  }, []);

  const addToCart = (productId: string, quantity = 1) => {
    const product = known.current.get(productId) ?? cart.find((i) => i.product.id === productId)?.product;
    if (!product) return;

    setCart((prev) => {
      const existing = prev.find((item) => item.product.id === productId);
      if (existing) {
        return prev.map((item) => (item.product.id === productId ? { ...item, quantity: item.quantity + quantity } : item));
      }
      return [...prev, { product, quantity }];
    });
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  };

  const updateQuantity = (productId: string, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(productId);
      return;
    }
    setCart((prev) => prev.map((item) => (item.product.id === productId ? { ...item, quantity } : item)));
  };

  const clearCart = () => setCart([]);

  const getCartTotal = () => cart.reduce((sum, item) => sum + item.product.price * item.quantity, 0);

  const getCartItemQuantity = (productId: string) => cart.find((item) => item.product.id === productId)?.quantity ?? 0;

  return (
    <CartContext.Provider
      value={{
        cart,
        addToCart,
        removeFromCart,
        updateQuantity,
        clearCart,
        getCartTotal,
        getCartItemQuantity,
        registerProducts,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

// Хук устойчив к горячей перезагрузке модулей: без провайдера отдаёт безопасные значения.
export const useCart = (): CartContextType => {
  const context = useContext(CartContext);
  if (!context) {
    return {
      cart: [],
      addToCart: () => {},
      removeFromCart: () => {},
      updateQuantity: () => {},
      clearCart: () => {},
      getCartTotal: () => 0,
      getCartItemQuantity: () => 0,
      registerProducts: () => {},
    };
  }
  return context;
};
