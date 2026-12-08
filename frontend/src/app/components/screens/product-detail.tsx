import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Plus, Minus, MapPin, Package, TrendingUp, Sparkles, Users, Globe, Scale, ShoppingCart } from 'lucide-react';
import { useLanguage } from '../../context/language-context';
import { useTheme } from '../../context/theme-context';
import { useCart } from '../../context/cart-context';
import { productName, type Product } from '../../data/products';
import { catalogApi, localName, type ApiProductDetail, type PriceTrend } from '../../lib/api';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';

interface ProductDetailProps {
  product: Product;
  onBack: () => void;
}

const LOCALE = { PL: 'pl-PL', UA: 'uk-UA', RU: 'ru-RU', EN: 'en-GB' } as const;

export const ProductDetail: React.FC<ProductDetailProps> = ({ product, onBack }) => {
  const { t, language } = useLanguage();
  const { resolvedTheme } = useTheme();
  const { addToCart, getCartItemQuantity } = useCart();
  const isDark = resolvedTheme === 'dark';

  // Generate unique ID for chart elements
  const chartId = React.useId();

  const [quantity, setQuantity] = useState(Math.max(1, product.minOrder));
  const [detail, setDetail] = useState<ApiProductDetail | null>(null);
  const [trend, setTrend] = useState<PriceTrend | null>(null);
  const [justAdded, setJustAdded] = useState(false);

  // Карточка и динамика цены — с сервера: цена меняется вместе с прайсами поставщиков.
  useEffect(() => {
    let cancelled = false;
    catalogApi
      .product(product.id)
      .then(({ product: d }) => {
        if (!cancelled) setDetail(d);
      })
      .catch(() => undefined);
    catalogApi
      .priceTrend(product.id, 30)
      .then((data) => {
        if (!cancelled) setTrend(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [product.id]);

  const name = productName(product, language);
  const categoryName = detail?.category ? localName(detail.category.name, detail.category.nameI18n, language) : '';
  const price = detail?.price?.amount ?? product.price;
  const stock = detail?.stock ?? product.stock;
  const unit = detail?.unit ?? product.unit;

  // Точки графика: реальные изменения цены за 30 дней плюс текущая цена «сегодня».
  const priceTrendData = useMemo(() => {
    const dateLabel = (iso: string) =>
      new Date(iso).toLocaleDateString(LOCALE[language], { day: '2-digit', month: '2-digit' });
    const points = (trend?.points ?? []).map((p) => ({ day: dateLabel(p.at), price: p.price.amount }));
    const today = dateLabel(new Date().toISOString());
    if (points.length === 0 || points[points.length - 1]!.day !== today) points.push({ day: today, price });
    return points;
  }, [trend, price, language]);
  const priceChanged = new Set(priceTrendData.map((p) => p.price)).size > 1;

  const minQuantity = Math.max(1, product.minOrder);
  const handleIncrease = () => setQuantity((prev) => prev + 1);
  const handleDecrease = () => setQuantity((prev) => Math.max(minQuantity, prev - 1));

  const handleAddToOrder = () => {
    addToCart(product.id, quantity);
    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 2500);
  };

  // Метка спроса — по признакам витрины
  const getDemandBadge = () => {
    if (product.isAIRecommended) return t('highDemand');
    if (stock < 50) return t('mediumDemand');
    return t('lowDemand');
  };

  const supplierData = {
    name: detail?.supplier?.name ?? product.supplier,
    location: [detail?.supplier?.city ?? product.supplierCity, 'Polska'].filter(Boolean).join(', '),
    isLocal: detail?.supplier?.isLocal ?? product.isLocalFarmer ?? false,
    stockLevel: stock,
  };

  // Факты о товаре, которые действительно известны системе.
  const specifications = {
    unit,
    minOrder: `${minQuantity} ${unit}`,
    offers: detail ? String(detail.offersCount) : '—',
    localSupplier: supplierData.isLocal ? t('yes') : t('no'),
  };

  return (
    <div className="min-h-screen bg-background">
      {/* Back Button */}
      <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-border">
        <div className="max-w-7xl mx-auto px-4 lg:px-8 py-4">
          <button
            onClick={onBack}
            className="flex items-center gap-2 text-foreground hover:text-primary transition-colors group"
          >
            <ArrowLeft className="w-5 h-5 group-hover:-translate-x-1 transition-transform" />
            <span className="font-medium">{t('backToCatalog')}</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-4 lg:px-8 py-8">
        {/* Desktop: Split Screen Layout | Mobile: Vertical Stack */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12">
          {/* Left Side: Hero Image */}
          <div className="space-y-4">
            <div className="relative aspect-square rounded-2xl overflow-hidden bg-secondary border border-border shadow-xl">
              <div
                role="img"
                aria-label={name}
                className="w-full h-full flex items-center justify-center bg-gradient-to-br from-primary/10 to-purple-500/10 dark:from-primary/20 dark:to-purple-500/20"
              >
                <span className="text-[9rem] leading-none">{product.image}</span>
              </div>
              {/* AI Status Badge */}
              <div className="absolute top-4 right-4 bg-purple-600 text-white px-4 py-2 rounded-full shadow-lg flex items-center gap-2 backdrop-blur-sm bg-opacity-90">
                <Sparkles className="w-4 h-4" />
                <span className="text-sm font-medium">{getDemandBadge()}</span>
              </div>
            </div>

            {/* Price Trend Chart */}
            <div className="bg-card p-6 rounded-xl border border-border shadow-sm">
              <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-primary" />
                {t('priceTrend')}
              </h3>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={priceTrendData}>
                    <XAxis
                      key={`xaxis-${chartId}`}
                      dataKey="day"
                      stroke={isDark ? '#94A3B8' : '#6b7280'}
                      tick={{ fontSize: 12 }}
                    />
                    <YAxis
                      key={`yaxis-${chartId}`}
                      stroke={isDark ? '#94A3B8' : '#6b7280'}
                      tick={{ fontSize: 12 }}
                      domain={['dataMin - 1', 'dataMax + 1']}
                    />
                    <Tooltip
                      key={`tooltip-${chartId}`}
                      contentStyle={{
                        backgroundColor: isDark ? '#1E293B' : '#fff',
                        border: `1px solid ${isDark ? '#334155' : '#e5e7eb'}`,
                        borderRadius: '8px',
                        color: isDark ? '#F9FAFB' : '#1F2937',
                      }}
                      formatter={(value: number) => [`${value.toFixed(2)} zł`, t('price')]}
                      labelFormatter={(label) => String(label)}
                    />
                    <Line
                      key={`line-${chartId}`}
                      type="monotone"
                      dataKey="price"
                      stroke={isDark ? '#10B981' : '#00875A'}
                      strokeWidth={3}
                      dot={{ fill: isDark ? '#10B981' : '#00875A', r: 4 }}
                      activeDot={{ r: 6 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              {trend && !priceChanged && <p className="text-xs text-muted-foreground mt-2">{t('priceStable')}</p>}
            </div>
          </div>

          {/* Right Side: Product Info */}
          <div className="space-y-6">
            {/* Product Title & Price */}
            <div>
              <h1 className="text-3xl lg:text-4xl font-bold text-foreground mb-2">
                {name}
              </h1>
              <p className="text-muted-foreground text-lg">{categoryName}</p>
              <div className="mt-4 flex items-baseline gap-2">
                <span className="text-4xl font-bold text-primary">
                  {price.toFixed(2)} zł
                </span>
                <span className="text-lg text-muted-foreground">
                  {t('pricePerUnit')} {unit}
                </span>
              </div>
            </div>

            {/* Supplier Info */}
            <div className="bg-card p-6 rounded-xl border border-border shadow-sm">
              <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
                <Package className="w-5 h-5 text-primary" />
                {t('supplierInfo')}
              </h3>
              <div className="space-y-3">
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">{t('supplierName')}</span>
                  <span className="font-medium text-foreground">{supplierData.name}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground flex items-center gap-2">
                    <MapPin className="w-4 h-4" />
                    {t('location')}
                  </span>
                  <span className="font-medium text-foreground">{supplierData.location}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">{t('stockLevel')}</span>
                  <span className={`font-medium flex items-center gap-2 ${stock > 0 ? 'text-primary' : 'text-red-600 dark:text-red-400'}`}>
                    {supplierData.stockLevel} {unit}
                    <span className={`text-xs px-2 py-1 rounded-full ${stock > 0 ? 'bg-primary/10 text-primary' : 'bg-red-500/10 text-red-600 dark:text-red-400'}`}>
                      {stock > 0 ? t('inStock') : t('outOfStock')}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            {/* Product Specifications */}
            <div className="bg-card p-6 rounded-xl border border-border shadow-sm">
              <h3 className="text-lg font-bold text-foreground mb-4">{t('productSpecs')}</h3>
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1">
                  <span className="text-sm text-muted-foreground flex items-center gap-2">
                    <Scale className="w-4 h-4" />
                    {t('unitOfSale')}
                  </span>
                  <span className="font-medium text-foreground">{specifications.unit}</span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-sm text-muted-foreground flex items-center gap-2">
                    <Package className="w-4 h-4" />
                    {t('minimumOrderShort')}
                  </span>
                  <span className="font-medium text-foreground">{specifications.minOrder}</span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-sm text-muted-foreground flex items-center gap-2">
                    <Users className="w-4 h-4" />
                    {t('offersFromSuppliers')}
                  </span>
                  <span className="font-medium text-foreground">{specifications.offers}</span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-sm text-muted-foreground flex items-center gap-2">
                    <Globe className="w-4 h-4" />
                    {t('localSupplier')}
                  </span>
                  <span className="font-medium text-foreground">{specifications.localSupplier}</span>
                </div>
              </div>
            </div>

            {/* AI Insights */}
            <div className="bg-gradient-to-br from-purple-500/10 to-purple-600/5 p-6 rounded-xl border border-purple-500/20 shadow-sm relative overflow-hidden">
              <div className="absolute top-0 right-0 w-32 h-32 bg-purple-500/10 rounded-full blur-3xl"></div>
              <h3 className="text-lg font-bold text-foreground mb-3 flex items-center gap-2 relative z-10">
                <Sparkles className="w-5 h-5 text-purple-600 dark:text-purple-400" />
                {t('aiInsights')}
              </h3>
              <p className="text-foreground/90 leading-relaxed relative z-10">
                {t('aiSuggestion')}
              </p>
            </div>

            {/* Quantity Selector & Add to Order */}
            <div className="bg-card p-6 rounded-xl border border-border shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <label className="text-lg font-bold text-foreground">{t('quantity')}</label>
                <div className="flex items-center gap-3">
                  <button
                    onClick={handleDecrease}
                    className="w-10 h-10 rounded-lg bg-secondary border border-border flex items-center justify-center hover:bg-primary hover:text-primary-foreground hover:border-primary transition-all"
                  >
                    <Minus className="w-5 h-5" />
                  </button>
                  <span className="text-2xl font-bold text-foreground min-w-[3rem] text-center">
                    {quantity}
                  </span>
                  <button
                    onClick={handleIncrease}
                    className="w-10 h-10 rounded-lg bg-secondary border border-border flex items-center justify-center hover:bg-primary hover:text-primary-foreground hover:border-primary transition-all"
                  >
                    <Plus className="w-5 h-5" />
                  </button>
                </div>
              </div>
              
              <div className="flex items-center justify-between text-sm text-muted-foreground mb-6">
                <span>{t('total')}</span>
                <span className="text-2xl font-bold text-foreground">
                  {(price * quantity).toFixed(2)} zł
                </span>
              </div>

              <button
                onClick={handleAddToOrder}
                disabled={stock <= 0}
                className="w-full py-4 bg-primary text-primary-foreground rounded-xl font-bold text-lg hover:opacity-90 transition-all shadow-lg hover:shadow-xl flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {justAdded ? <ShoppingCart className="w-5 h-5" /> : <Package className="w-5 h-5" />}
                {justAdded ? `${t('addedToCart')} · ${getCartItemQuantity(product.id)} ${unit}` : t('addToOrder')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};