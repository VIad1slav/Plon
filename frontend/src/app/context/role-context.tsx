import React, { createContext, useContext, useState } from 'react';
import { useAuth } from './auth-context';

export type UserRole = 'restaurant' | 'farmer' | 'logistics';

interface RoleContextType {
  role: UserRole;
  setRole: (role: UserRole) => void;
}

const RoleContext = createContext<RoleContextType | undefined>(undefined);

RoleContext.displayName = 'RoleContext';

/**
 * Роль интерфейса берётся у вошедшего пользователя — с сервера, а не из выбора на экране.
 * setRole оставлен для экранов входа и регистрации: до входа он задаёт роль-подсказку.
 */
export const RoleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [preferredRole, setPreferredRole] = useState<UserRole>('restaurant');
  const role = user?.role ?? preferredRole;

  return <RoleContext.Provider value={{ role, setRole: setPreferredRole }}>{children}</RoleContext.Provider>;
};

RoleProvider.displayName = 'RoleProvider';

// Хук устойчив к горячей перезагрузке модулей: без провайдера отдаёт безопасные значения.
export const useRole = (): RoleContextType => {
  const context = useContext(RoleContext);
  if (!context) {
    return {
      role: 'restaurant' as UserRole,
      setRole: () => {},
    };
  }
  return context;
};
