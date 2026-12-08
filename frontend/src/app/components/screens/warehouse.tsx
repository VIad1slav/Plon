import React, { useEffect, useState, useMemo } from 'react';
import { Package, Plus, Edit2, Trash2, Search, ArrowUpDown, ArrowUp, ArrowDown, Loader2 } from 'lucide-react';
import { useLanguage } from '../../context/language-context';
import { Switch } from '../ui/switch';
import { farmerApi, localName, type FarmerItem } from '../../lib/api';
import { errorText } from '../../lib/error-text';

/** Единица склада -> ключ, по которому экран выбирает порог «мало на складе». */
const unitKind = (unit: string) => (unit === 'szt' || unit === 'pcs' ? 'pcs' : unit === 'pęczek' || unit === 'bunch' ? 'bunch' : 'kg');

export const Warehouse: React.FC<{ onAddProduct: () => void; onProductClick: (item: FarmerItem) => void }> = ({
  onAddProduct,
  onProductClick,
}) => {
  const { t, language } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  // Use 'ALL' constant for default selection to match the button highlight
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  // Sorting state
  type SortField = 'name' | 'category' | 'price' | 'stock' | 'available';
  type SortDirection = 'asc' | 'desc' | null;
  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>(null);

  // Склад фермера — его предложения в каталоге Plon.
  const [items, setItems] = useState<FarmerItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    farmerApi
      .list()
      .then(({ items }) => setItems(items))
      .catch((err) => setError(errorText(err, t)))
      .finally(() => setIsLoading(false));
    // t меняется вместе с языком — перезагружать склад из-за этого не нужно
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const products = items.map((item) => ({ ...item, id: item.offerId, available: item.isAvailable }));

  // Translate products dynamically when language changes
  const translatedProducts = useMemo(() => {
    return items.map((item) => ({
      id: item.offerId,
      item,
      name: localName(item.name, item.nameI18n, language),
      category: item.category ? localName(item.category.name, item.category.nameI18n, language) : '—',
      unit: item.unit,
      price: item.price.amount,
      stock: item.stock,
      image: item.emoji ?? '📦',
      available: item.isAvailable,
      isBestOffer: item.isBestOffer,
      // Keep unitKey for logic that needs to check the unit type
      originalUnitKey: unitKind(item.unit),
    }));
  }, [items, language]);

  const categories = [t('all'), ...Array.from(new Set(translatedProducts.map((p) => p.category))).sort()];

  // Доступность сохраняется сразу; при ошибке переключатель возвращается назад.
  const handleToggleAvailability = async (offerId: string) => {
    const current = items.find((i) => i.offerId === offerId);
    if (!current) return;
    const next = !current.isAvailable;
    setItems((prev) => prev.map((i) => (i.offerId === offerId ? { ...i, isAvailable: next } : i)));
    try {
      const { item } = await farmerApi.update(offerId, { isAvailable: next });
      setItems((prev) => prev.map((i) => (i.offerId === offerId ? item : i)));
    } catch (err) {
      setItems((prev) => prev.map((i) => (i.offerId === offerId ? current : i)));
      setError(errorText(err, t));
    }
  };

  const handleDelete = async (offerId: string) => {
    if (!window.confirm(t('confirmDeleteProduct'))) return;
    try {
      await farmerApi.remove(offerId);
      setItems((prev) => prev.filter((i) => i.offerId !== offerId));
      setError(null);
    } catch (err) {
      setError(errorText(err, t));
    }
  };

  const handleProductEdit = (product: { item: FarmerItem }) => {
    onProductClick(product.item);
  };

  const filteredProducts = translatedProducts.filter(product => {
    const matchesSearch = product.name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = selectedCategory === 'ALL' || product.category === selectedCategory;
    return matchesSearch && matchesCategory;
  });

  const sortedProducts = [...filteredProducts].sort((a, b) => {
    if (!sortField || !sortDirection) return 0;
    
    const aValue = a[sortField];
    const bValue = b[sortField];
    
    // Handle string values
    if (typeof aValue === 'string' && typeof bValue === 'string') {
      return sortDirection === 'asc' ? aValue.localeCompare(bValue) : bValue.localeCompare(aValue);
    }
    
    // Handle number values
    if (typeof aValue === 'number' && typeof bValue === 'number') {
      return sortDirection === 'asc' ? aValue - bValue : bValue - aValue;
    }
    
    // Handle boolean values
    if (typeof aValue === 'boolean' && typeof bValue === 'boolean') {
      const aNum = aValue ? 1 : 0;
      const bNum = bValue ? 1 : 0;
      return sortDirection === 'asc' ? aNum - bNum : bNum - aNum;
    }
    
    return 0;
  });

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const getSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-4 h-4 opacity-50" />;
    }
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-4 h-4" />
    ) : (
      <ArrowDown className="w-4 h-4" />
    );
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl lg:text-3xl font-bold text-foreground">{t('warehouse')}</h1>
          <p className="text-muted-foreground mt-1">{t('warehouseSubtitle')}</p>
        </div>
        <button
          onClick={onAddProduct}
          className="w-full sm:w-auto px-6 py-3 bg-primary text-primary-foreground rounded-xl font-bold hover:opacity-90 transition-all shadow-lg hover:shadow-xl flex items-center justify-center gap-2"
        >
          <Plus className="w-5 h-5" />
          <span className="hidden sm:inline">{t('addNewProduct')}</span>
          <span className="sm:hidden">{t('add')}</span>
        </button>
      </div>

      {/* Search and Filters */}
      <div className="flex flex-col gap-4">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <input
            type="text"
            placeholder={t('searchProducts')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-3 bg-card border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary text-foreground"
          />
        </div>
        <div className="flex gap-2 overflow-x-auto pb-2 -mx-4 px-4 sm:mx-0 sm:px-0">
          {categories.map((category) => {
            // Check if this is the "All" category button
            const isAllCategory = category === t('all');
            // Button is active if: it's "All" and selectedCategory is 'ALL', or it matches the selected category
            const isActive = (isAllCategory && selectedCategory === 'ALL') || selectedCategory === category;
            
            return (
              <button
                key={category}
                onClick={() => setSelectedCategory(isAllCategory ? 'ALL' : category)}
                className={`px-4 py-3 rounded-lg font-medium transition-all whitespace-nowrap ${
                  isActive
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-card border border-border text-foreground hover:bg-accent'
                }`}
              >
                {isAllCategory ? t('allCategories') : category}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-lg border border-red-500/30 bg-red-500/10 text-sm text-red-600 dark:text-red-400">
          {error}
        </div>
      )}
      {isLoading && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" />
          {t('loading')}
        </div>
      )}

      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-gradient-to-br from-emerald-500/10 to-emerald-600/5 rounded-xl border border-emerald-500/20 p-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 bg-emerald-500/20 rounded-lg flex items-center justify-center">
              <Package className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <p className="text-sm text-muted-foreground">{t('totalProducts')}</p>
              <p className="text-2xl font-bold text-foreground">{products.length}</p>
            </div>
          </div>
        </div>
        <div className="bg-gradient-to-br from-blue-500/10 to-blue-600/5 rounded-xl border border-blue-500/20 p-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 bg-blue-500/20 rounded-lg flex items-center justify-center">
              <Package className="w-6 h-6 text-blue-600 dark:text-blue-400" />
            </div>
            <div>
              <p className="text-sm text-muted-foreground">{t('availableProducts')}</p>
              <p className="text-2xl font-bold text-foreground">
                {products.filter(p => p.available).length}
              </p>
            </div>
          </div>
        </div>
        <div className="bg-gradient-to-br from-orange-500/10 to-orange-600/5 rounded-xl border border-orange-500/20 p-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 bg-orange-500/20 rounded-lg flex items-center justify-center">
              <Package className="w-6 h-6 text-orange-600 dark:text-orange-400" />
            </div>
            <div>
              <p className="text-sm text-muted-foreground">{t('lowStock')}</p>
              <p className="text-2xl font-bold text-foreground">
                {products.filter(p => {
                  // Different thresholds for different units
                  const kind = unitKind(p.unit);
                  const threshold = kind === 'bunch' ? 100 : kind === 'pcs' ? 150 : 200;
                  return p.stock < threshold && p.stock > 0;
                }).length}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Products Table - Desktop */}
      <div className="hidden lg:block bg-card rounded-xl border border-border overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-secondary border-b border-border">
              <tr>
                <th 
                  className="px-6 py-4 text-left text-sm font-semibold text-foreground cursor-pointer hover:bg-accent transition-colors"
                  onClick={() => handleSort('name')}
                >
                  <div className="flex items-center gap-2">
                    {t('product')}
                    {getSortIcon('name')}
                  </div>
                </th>
                <th 
                  className="px-6 py-4 text-left text-sm font-semibold text-foreground cursor-pointer hover:bg-accent transition-colors"
                  onClick={() => handleSort('category')}
                >
                  <div className="flex items-center gap-2">
                    {t('category')}
                    {getSortIcon('category')}
                  </div>
                </th>
                <th 
                  className="px-6 py-4 text-left text-sm font-semibold text-foreground cursor-pointer hover:bg-accent transition-colors"
                  onClick={() => handleSort('price')}
                >
                  <div className="flex items-center gap-2">
                    {t('price')}
                    {getSortIcon('price')}
                  </div>
                </th>
                <th 
                  className="px-6 py-4 text-left text-sm font-semibold text-foreground cursor-pointer hover:bg-accent transition-colors"
                  onClick={() => handleSort('stock')}
                >
                  <div className="flex items-center gap-2">
                    {t('stock')}
                    {getSortIcon('stock')}
                  </div>
                </th>
                <th 
                  className="px-6 py-4 text-left text-sm font-semibold text-foreground cursor-pointer hover:bg-accent transition-colors"
                  onClick={() => handleSort('available')}
                >
                  <div className="flex items-center gap-2">
                    {t('availability')}
                    {getSortIcon('available')}
                  </div>
                </th>
                <th className="px-6 py-4 text-left text-sm font-semibold text-foreground">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sortedProducts.map((product) => (
                <tr key={product.id} className="hover:bg-accent transition-colors">
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 bg-gradient-to-br from-primary/5 to-purple-500/5 dark:from-primary/10 dark:to-purple-500/10 rounded-lg flex items-center justify-center text-2xl flex-shrink-0">
                        {product.image}
                      </div>
                      <div>
                        <p className="font-semibold text-foreground">{product.name}</p>
                        {product.available && (
                          <p className={`text-xs ${product.isBestOffer ? 'text-emerald-600 dark:text-emerald-400' : 'text-orange-600 dark:text-orange-400'}`}>
                            {product.isBestOffer ? t('yourPriceWins') : t('cheaperOfferExists')}
                          </p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <span className="text-sm text-muted-foreground">{product.category}</span>
                  </td>
                  <td className="px-6 py-4">
                    <p className="font-semibold text-foreground">{product.price.toFixed(2)} zł</p>
                    <p className="text-xs text-muted-foreground">{t('pricePerUnit')} {product.unit}</p>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2">
                      <span className={`font-semibold ${
                        product.stock === 0 
                          ? 'text-red-600 dark:text-red-400' 
                          : (() => {
                              const threshold = product.originalUnitKey === 'bunch' ? 100 : product.originalUnitKey === 'pcs' ? 150 : 200;
                              return product.stock < threshold ? 'text-orange-600 dark:text-orange-400' : 'text-foreground';
                            })()
                      }`}>
                        {product.stock} {product.unit}
                      </span>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <Switch
                      checked={product.available}
                      onCheckedChange={() => handleToggleAvailability(product.id)}
                      disabled={product.stock === 0}
                    />
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleProductEdit(product)}
                        className="p-2 hover:bg-accent rounded-lg transition-colors text-foreground"
                        title={t('edit')}
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(product.id)}
                        className="p-2 hover:bg-accent rounded-lg transition-colors text-red-600 dark:text-red-400"
                        title={t('delete')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Empty State */}
        {!isLoading && filteredProducts.length === 0 && (
          <div className="py-12 text-center">
            <Package className="w-16 h-16 text-muted-foreground mx-auto mb-4 opacity-50" />
            <p className="text-muted-foreground">{t('noProductsFound')}</p>
          </div>
        )}
      </div>

      {/* Products Grid - Mobile & Tablet */}
      <div className="lg:hidden space-y-4">
        {sortedProducts.map((product) => (
          <div key={product.id} className="bg-card rounded-xl border border-border p-4 shadow-sm">
            <div className="flex items-start gap-4">
              {/* Product Image */}
              <div className="w-16 h-16 bg-gradient-to-br from-primary/10 to-purple-500/10 dark:from-primary/20 dark:to-purple-500/20 rounded-lg flex items-center justify-center text-3xl flex-shrink-0">
                {product.image}
              </div>

              {/* Product Info */}
              <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="flex-1 min-w-0">
                    <h3 className="font-semibold text-foreground truncate">{product.name}</h3>
                    <p className="text-sm text-muted-foreground truncate">{product.category}</p>
                    {product.available && (
                      <p className={`text-xs ${product.isBestOffer ? 'text-emerald-600 dark:text-emerald-400' : 'text-orange-600 dark:text-orange-400'}`}>
                        {product.isBestOffer ? t('yourPriceWins') : t('cheaperOfferExists')}
                      </p>
                    )}
                  </div>
                  <Switch
                    checked={product.available}
                    onCheckedChange={() => handleToggleAvailability(product.id)}
                    disabled={product.stock === 0}
                  />
                </div>

                <div className="flex items-center justify-between mt-3">
                  <div>
                    <p className="text-lg font-bold text-foreground">{product.price.toFixed(2)} zł</p>
                    <p className="text-xs text-muted-foreground">{t('pricePerUnit')} {product.unit}</p>
                  </div>
                  <div className="text-right">
                    <p className={`font-semibold ${
                      product.stock === 0 
                        ? 'text-red-600 dark:text-red-400' 
                        : (() => {
                            const threshold = product.originalUnitKey === 'bunch' ? 100 : product.originalUnitKey === 'pcs' ? 150 : 200;
                            return product.stock < threshold ? 'text-orange-600 dark:text-orange-400' : 'text-foreground';
                          })()
                    }`}>
                      {product.stock} {product.unit}
                    </p>
                    <p className="text-xs text-muted-foreground">{t('stock')}</p>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 mt-4">
                  <button
                    onClick={() => handleProductEdit(product)}
                    className="flex-1 px-4 py-2 bg-primary text-primary-foreground rounded-lg hover:opacity-90 transition-all font-medium flex items-center justify-center gap-2"
                  >
                    <Edit2 className="w-4 h-4" />
                    {t('edit')}
                  </button>
                  <button
                    onClick={() => handleDelete(product.id)}
                    title={t('delete')}
                    className="px-4 py-2 bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 rounded-lg hover:bg-red-100 dark:hover:bg-red-950/50 transition-all flex items-center justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        ))}

        {/* Empty State - Mobile */}
        {!isLoading && filteredProducts.length === 0 && (
          <div className="py-12 text-center">
            <Package className="w-16 h-16 text-muted-foreground mx-auto mb-4 opacity-50" />
            <p className="text-muted-foreground">{t('noProductsFound')}</p>
          </div>
        )}
      </div>
    </div>
  );
};

Warehouse.displayName = 'Warehouse';