// Plon B2B AI Supply Chain Platform - Main Application Entry Point
import React, { useEffect, useState } from 'react';
import { LanguageProvider } from './context/language-context';
import { ThemeProvider } from './context/theme-context';
import { AuthProvider } from './context/auth-context';
import { RoleProvider } from './context/role-context';
import { VenueProvider } from './context/venue-context';
import { CartProvider } from './context/cart-context';
import { NavProvider } from './context/nav-context';
import { Toaster } from './components/ui/sonner';
import { toast } from 'sonner';
import { Sidebar } from './components/navigation/sidebar';
import { BottomNav } from './components/navigation/bottom-nav';
import { MobileMenu } from './components/navigation/mobile-menu';
import { AIChatbot } from './components/ai/chatbot';
import { Dashboard } from './components/screens/dashboard';
import { RestaurantDashboard } from './components/screens/restaurant-dashboard';
import { FarmerDashboard } from './components/screens/farmer-dashboard';
import { DriverDashboard } from './components/screens/driver-dashboard';
import { DriverAvailableRoutes } from './components/screens/driver-available-routes';
import { DriverWallet } from './components/screens/driver-wallet';
import { DriverDeliveryHistory } from './components/screens/driver-delivery-history';
import { DriverVehicle } from './components/screens/driver-vehicle';
import { Catalog } from './components/screens/catalog';
import { Orders } from './components/screens/orders';
import { Logistics } from './components/screens/logistics';
import { Suppliers } from './components/screens/suppliers';
import { Warehouse } from './components/screens/warehouse';
import { Analytics } from './components/screens/analytics';
import { Settings } from './components/screens/settings';
import { ProductDetail } from './components/screens/product-detail';
import { FarmerProductEdit } from './components/screens/farmer-product-edit';
import { FarmerProductAdd } from './components/screens/farmer-product-add';
import { FarmerOrderDetail } from './components/screens/farmer-order-detail';
import { SuccessOverlay } from './components/success-overlay';
import { Login } from './components/auth/login';
import { Signup } from './components/auth/signup';
import { DriverMap } from './components/screens/driver-map';
import { AIHub } from './components/screens/ai-hub';
import { useAuth } from './context/auth-context';
import { useRole } from './context/role-context';
import type { Product } from './data/products';
import type { FarmerItem } from './lib/api';

type Screen =
  | 'dashboard'
  | 'catalog'
  | 'orders'
  | 'logistics'
  | 'suppliers'
  | 'warehouse'
  | 'analytics'
  | 'settings'
  | 'product-detail'
  | 'driver-map'
  | 'farmer-product-edit'
  | 'farmer-product-add'
  | 'farmer-order-detail'
  | 'available-routes'
  | 'wallet'
  | 'delivery-history'
  | 'vehicle'
  | 'ai-hub';
type AuthScreen = 'login' | 'signup';

/** Экраны «во весь экран»: без боковой панели и нижней навигации. */
const FULLSCREEN: Screen[] = ['product-detail', 'farmer-product-edit', 'farmer-product-add', 'farmer-order-detail', 'driver-map'];

function AppContent() {
  const { isAuthenticated, isRestoring, user } = useAuth();
  const { role } = useRole();
  const [activeScreen, setActiveScreen] = useState<Screen>('dashboard');
  const [authScreen, setAuthScreen] = useState<AuthScreen>('login');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showSuccessOverlay, setShowSuccessOverlay] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedFarmerItem, setSelectedFarmerItem] = useState<FarmerItem | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  // Поисковый запрос, с которым открывается каталог из других экранов (ИИ-инструменты).
  const [catalogQuery, setCatalogQuery] = useState('');

  // Новый пользователь начинает с панели управления: экран предыдущего
  // (например, склад фермера) не должен достаться ресторану после смены учётки.
  useEffect(() => {
    setActiveScreen('dashboard');
    setSelectedProduct(null);
    setSelectedFarmerItem(null);
    setSelectedOrderId(null);
    setCatalogQuery('');
    toast.dismiss();
  }, [user?.id]);

  // Навигация приходит из меню строкой — принимаем только известные экраны.
  const navigate = (screen: string) => {
    setCatalogQuery('');
    setActiveScreen(screen as Screen);
  };

  const handlePlaceOrder = () => {
    setShowSuccessOverlay(true);
  };

  // Карточку товара из каталога открывают все роли; редактирование фермер делает на складе.
  const handleProductClick = (product: Product) => {
    setSelectedProduct(product);
    setActiveScreen('product-detail');
  };

  const nav = {
    openCatalog: (query = '') => {
      setCatalogQuery(query);
      setActiveScreen('catalog');
    },
    openProduct: handleProductClick,
  };

  const handleWarehouseItemClick = (item: FarmerItem) => {
    setSelectedFarmerItem(item);
    setActiveScreen('farmer-product-edit');
  };

  const handleBackToCatalog = () => {
    setActiveScreen('catalog');
    setSelectedProduct(null);
  };

  const handleBackToWarehouse = () => {
    setActiveScreen('warehouse');
    setSelectedFarmerItem(null);
  };

  const handleBackToDashboard = () => {
    setActiveScreen('dashboard');
    setSelectedProduct(null);
    setSelectedOrderId(null);
  };

  const handleOrderClick = (orderId: string) => {
    setSelectedOrderId(orderId);
    setActiveScreen('farmer-order-detail');
  };

  const warehouse = (
    <Warehouse onAddProduct={() => setActiveScreen('farmer-product-add')} onProductClick={handleWarehouseItemClick} />
  );

  const renderScreen = () => {
    switch (activeScreen) {
      case 'dashboard':
        // Render role-specific dashboard
        if (role === 'restaurant') {
          return <RestaurantDashboard onMakeOrder={() => setActiveScreen('catalog')} />;
        } else if (role === 'farmer') {
          return (
            <FarmerDashboard
              onAddProduct={() => setActiveScreen('farmer-product-add')}
              onOrderClick={handleOrderClick}
              onOpenWarehouse={() => setActiveScreen('warehouse')}
            />
          );
        } else if (role === 'logistics') {
          // For logistics role, dashboard shows the new driver dashboard
          return <DriverDashboard />;
        }
        return <Dashboard />;
      case 'catalog':
        return (
          <Catalog
            key={catalogQuery}
            initialQuery={catalogQuery}
            onCheckout={handlePlaceOrder}
            onProductClick={handleProductClick}
            onEditInWarehouse={role === 'farmer' ? () => setActiveScreen('warehouse') : undefined}
          />
        );
      case 'orders':
        return <Orders onPlaceOrder={handlePlaceOrder} />;
      case 'logistics':
        // Logistics screen now shows routes/trasy for logistics role
        if (role === 'logistics') {
          return <DriverMap />;
        }
        return <Logistics />;
      case 'suppliers':
        // For farmer role, show warehouse instead of suppliers
        if (role === 'farmer') return warehouse;
        return <Suppliers />;
      case 'warehouse':
        // Склад есть только у фермера.
        return role === 'farmer' ? warehouse : <Dashboard />;
      case 'analytics':
        return <Analytics />;
      case 'ai-hub':
        return <AIHub />;
      case 'settings':
        return <Settings />;
      case 'product-detail':
        return selectedProduct ? (
          <ProductDetail product={selectedProduct} onBack={handleBackToCatalog} />
        ) : (
          <Catalog onProductClick={handleProductClick} />
        );
      case 'driver-map':
        return <DriverMap />;
      case 'farmer-product-edit':
        return role === 'farmer' && selectedFarmerItem ? (
          <FarmerProductEdit item={selectedFarmerItem} onBack={handleBackToWarehouse} />
        ) : (
          warehouse
        );
      case 'farmer-product-add':
        return <FarmerProductAdd onBack={handleBackToWarehouse} />;
      case 'farmer-order-detail':
        return selectedOrderId ? (
          <FarmerOrderDetail orderId={selectedOrderId} onBack={handleBackToDashboard} />
        ) : (
          <FarmerDashboard onAddProduct={() => setActiveScreen('farmer-product-add')} onOrderClick={handleOrderClick} />
        );
      case 'available-routes':
        return <DriverAvailableRoutes />;
      case 'wallet':
        return <DriverWallet />;
      case 'delivery-history':
        return <DriverDeliveryHistory />;
      case 'vehicle':
        return <DriverVehicle />;
      default:
        return <Dashboard />;
    }
  };

  // Пока проверяется сохранённая сессия, не показываем экран входа — иначе он мелькает при обновлении.
  if (isRestoring) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-12 h-12 border-4 border-primary/30 border-t-primary rounded-full animate-spin" />
      </div>
    );
  }

  // Show auth screens if not authenticated
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-background">
        {authScreen === 'login' ? (
          <Login onSwitchToSignup={() => setAuthScreen('signup')} />
        ) : (
          <Signup onSwitchToLogin={() => setAuthScreen('login')} />
        )}
      </div>
    );
  }

  const hideNavigation = FULLSCREEN.includes(activeScreen);
  const navScreen = hideNavigation ? 'dashboard' : activeScreen;

  return (
    <NavProvider value={nav}>
    <div className="h-screen flex overflow-hidden bg-background">
      {/* Desktop Sidebar - Hide on Product Detail and Driver Map */}
      {!hideNavigation && (
        <Sidebar
          activeScreen={navScreen}
          onNavigate={navigate}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        />
      )}

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto">
        <div className={hideNavigation ? '' : 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 lg:py-8 pb-24 lg:pb-8'}>
          {renderScreen()}
        </div>
      </main>

      {/* Mobile Bottom Navigation - Hide on Product Detail and Driver Map */}
      {!hideNavigation && (
        <BottomNav activeScreen={navScreen} onNavigate={navigate} onMenuOpen={() => setMobileMenuOpen(true)} />
      )}

      {/* Mobile Menu */}
      <MobileMenu
        isOpen={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        activeScreen={navScreen}
        onNavigate={navigate}
      />

      {/* AI Chatbot - Hide on Product Detail and Driver Map */}
      {!hideNavigation && <AIChatbot onOpenProduct={handleProductClick} />}

      {/* Success Overlay */}
      <SuccessOverlay isOpen={showSuccessOverlay} onClose={() => setShowSuccessOverlay(false)} />
    </div>
    </NavProvider>
  );
}

AppContent.displayName = 'AppContent';

export default function App() {
  return (
    <LanguageProvider>
      <ThemeProvider>
        <AuthProvider>
          <RoleProvider>
            <VenueProvider>
              <CartProvider>
                <AppContent />
                <Toaster position="top-center" richColors closeButton />
              </CartProvider>
            </VenueProvider>
          </RoleProvider>
        </AuthProvider>
      </ThemeProvider>
    </LanguageProvider>
  );
}

App.displayName = 'App';
