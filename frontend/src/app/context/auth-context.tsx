import React, { createContext, useContext, useEffect, useState } from 'react';
import { authApi, getStoredUser, onSessionChange, type ApiUser } from '../lib/api';

/** Роли интерфейса Plon. Сотрудники площадки (manager/admin) видят интерфейс ресторана. */
export type UiRole = 'restaurant' | 'farmer' | 'logistics';

export interface User {
  id: string;
  email: string;
  companyName: string;
  fullName: string | null;
  phone: string | null;
  nip: string | null;
  role: UiRole;
  /** Настоящая роль на сервере, включая manager/admin. */
  apiRole: ApiUser['role'];
  profile: Record<string, unknown>;
}

interface AuthContextType {
  isAuthenticated: boolean;
  /** Идёт проверка сохранённой сессии при загрузке страницы. */
  isRestoring: boolean;
  user: User | null;
  login: (email: string, password: string) => Promise<void>;
  signup: (data: SignupData) => Promise<void>;
  logout: () => void;
}

export interface SignupData {
  companyName: string;
  nip: string;
  email: string;
  phone: string;
  password: string;
  role: UiRole;
  agreeToTerms?: boolean;
  // Фермер: типы хозяйства (можно несколько)
  farmType?: string[];
  // Ресторан: первое заведение
  firstVenueName?: string;
  firstVenueAddress?: string;
  cuisineType?: string;
  deliveryWindowFrom?: string;
  deliveryWindowTo?: string;
  // Водитель
  driverLicenseCategory?: 'B' | 'C' | 'CE';
  vehicleTypeSelected?: 'car' | 'van' | 'truck35' | 'refrigerator';
}

const toUser = (u: ApiUser): User => ({
  id: u.id,
  email: u.email,
  companyName: u.companyName ?? u.fullName ?? u.email,
  fullName: u.fullName,
  phone: u.phone,
  nip: u.nip,
  role: u.role === 'farmer' || u.role === 'logistics' ? u.role : 'restaurant',
  apiRole: u.role,
  profile: u.profile ?? {},
});

/** В профиль уходят только поля, относящиеся к выбранной роли. */
function profileFor(data: SignupData): Record<string, string | string[]> {
  const pick = (entries: [string, string | string[] | undefined][]) =>
    Object.fromEntries(entries.filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0))) as Record<
      string,
      string | string[]
    >;

  if (data.role === 'farmer') return pick([['farmType', data.farmType]]);
  if (data.role === 'logistics') {
    return pick([
      ['driverLicenseCategory', data.driverLicenseCategory],
      ['vehicleTypeSelected', data.vehicleTypeSelected],
    ]);
  }
  return pick([
    ['firstVenueName', data.firstVenueName],
    ['firstVenueAddress', data.firstVenueAddress],
    ['cuisineType', data.cuisineType],
    ['deliveryWindowFrom', data.deliveryWindowFrom],
    ['deliveryWindowTo', data.deliveryWindowTo],
  ]);
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

AuthContext.displayName = 'AuthContext';

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const stored = getStoredUser();
  const [user, setUser] = useState<User | null>(stored ? toUser(stored) : null);
  const [isRestoring, setIsRestoring] = useState(Boolean(stored));

  useEffect(() => {
    // Сессия может закончиться где угодно (истёк refresh-токен) — интерфейс узнаёт об этом здесь.
    const unsubscribe = onSessionChange((next) => setUser(next ? toUser(next) : null));
    authApi.restore().finally(() => setIsRestoring(false));
    return () => {
      unsubscribe();
    };
  }, []);

  const login = async (email: string, password: string) => {
    await authApi.login(email, password);
  };

  const signup = async (data: SignupData) => {
    await authApi.signup({
      email: data.email,
      password: data.password,
      role: data.role,
      ...(data.companyName ? { companyName: data.companyName } : {}),
      ...(data.nip ? { nip: data.nip } : {}),
      ...(data.phone ? { phone: data.phone } : {}),
      profile: profileFor(data),
    });
  };

  const logout = () => {
    void authApi.logout();
  };

  return (
    <AuthContext.Provider value={{ isAuthenticated: user !== null, isRestoring, user, login, signup, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

AuthProvider.displayName = 'AuthProvider';

// Хук устойчив к горячей перезагрузке модулей: без провайдера отдаёт безопасные значения.
export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    return {
      isAuthenticated: false,
      isRestoring: false,
      user: null,
      login: async () => {},
      signup: async () => {},
      logout: () => {},
    };
  }
  return context;
};
