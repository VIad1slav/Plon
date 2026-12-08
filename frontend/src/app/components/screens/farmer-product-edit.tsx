import React, { useState } from 'react';
import { ArrowLeft, Save, Package, TrendingUp, DollarSign, Archive, Eye, EyeOff, Loader2, Trash2 } from 'lucide-react';
import { useLanguage } from '../../context/language-context';
import { Switch } from '../ui/switch';
import { farmerApi, localName, type FarmerItem } from '../../lib/api';
import { errorText } from '../../lib/error-text';

interface FarmerProductEditProps {
  /** Позиция склада фермера — его предложение в каталоге. */
  item: FarmerItem;
  onBack: () => void;
}

export const FarmerProductEdit: React.FC<FarmerProductEditProps> = ({ item: initial, onBack }) => {
  const { t, language } = useLanguage();
  const [item, setItem] = useState(initial);

  const product = {
    image: item.emoji ?? '📦',
    name: localName(item.name, item.nameI18n, language),
    category: item.category ? localName(item.category.name, item.category.nameI18n, language) : '',
    unit: item.unit,
  };

  const [formData, setFormData] = useState({
    price: item.price.amount,
    stock: item.stock,
    isAvailable: item.isAvailable,
    minOrder: item.minOrder,
    maxOrder: item.maxOrder ?? 0,
  });

  const [saved, setSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    setError(null);
    if (formData.maxOrder > 0 && formData.maxOrder < formData.minOrder) {
      setError(t('maxBelowMin'));
      return;
    }
    setIsSaving(true);
    try {
      const { item: updated } = await farmerApi.update(item.offerId, {
        price: formData.price,
        stock: formData.stock,
        isAvailable: formData.isAvailable,
        minOrder: formData.minOrder,
        maxOrder: formData.maxOrder > 0 ? formData.maxOrder : null,
      });
      setItem(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(t('confirmDeleteProduct'))) return;
    try {
      await farmerApi.remove(item.offerId);
      onBack();
    } catch (err) {
      setError(errorText(err, t));
    }
  };

  return (
    <div className="min-h-screen bg-background pb-20 lg:pb-6">
      {/* Header */}
      <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-border">
        <div className="max-w-7xl mx-auto px-4 lg:px-8 py-4">
          <button
            onClick={onBack}
            className="flex items-center gap-2 text-foreground hover:text-primary transition-colors group"
          >
            <ArrowLeft className="w-5 h-5 group-hover:-translate-x-1 transition-transform" />
            <span className="font-medium">{t('warehouse')}</span>
          </button>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 lg:px-8 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Left Column - Product Info */}
          <div className="space-y-6">
            {/* Product Image & Basic Info */}
            <div className="bg-card rounded-2xl border border-border p-6 shadow-sm">
              <div className="aspect-square bg-gradient-to-br from-primary/10 to-purple-500/10 rounded-xl mb-4 flex items-center justify-center">
                <span className="text-8xl">{product.image}</span>
              </div>
              <h1 className="text-3xl font-bold text-foreground mb-2">{product.name}</h1>
              <p className="text-muted-foreground">{product.category}</p>
            </div>

            {/* Место в каталоге */}
            <div className="bg-card rounded-2xl border border-border p-6 shadow-sm">
              <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-primary" />
                {t('catalogPrice')}
              </h3>
              <div className="space-y-4">
                <div className="flex items-center justify-between p-3 bg-secondary rounded-lg">
                  <span className="text-sm text-muted-foreground">{t('catalogPrice')}</span>
                  <span className="text-lg font-bold text-foreground">
                    {item.retailPrice ? `${item.retailPrice.amount.toFixed(2)} zł / ${product.unit}` : '—'}
                  </span>
                </div>
                <div
                  className={`flex items-center justify-between p-3 rounded-lg border ${
                    item.isBestOffer
                      ? 'bg-emerald-500/10 border-emerald-500/20'
                      : 'bg-orange-500/10 border-orange-500/20'
                  }`}
                >
                  <span className={`text-sm font-semibold ${item.isBestOffer ? 'text-emerald-600 dark:text-emerald-400' : 'text-orange-600 dark:text-orange-400'}`}>
                    {item.isAvailable ? (item.isBestOffer ? t('yourPriceWins') : t('cheaperOfferExists')) : t('outOfStock')}
                  </span>
                </div>
                {!item.canEditProduct && <p className="text-xs text-muted-foreground">{t('sharedProductHint')}</p>}
              </div>
            </div>
          </div>

          {/* Right Column - Edit Form */}
          <div className="space-y-6">
            {/* Availability Toggle */}
            <div className="bg-card rounded-2xl border border-border p-6 shadow-sm">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
                    {formData.isAvailable ? (
                      <Eye className="w-5 h-5 text-emerald-600" />
                    ) : (
                      <EyeOff className="w-5 h-5 text-muted-foreground" />
                    )}
                    {t('available')}
                  </h3>
                  <p className="text-sm text-muted-foreground mt-1">
                    {formData.isAvailable ? t('visibleInCatalog') : t('hiddenInCatalog')}
                  </p>
                </div>
                <Switch
                  checked={formData.isAvailable}
                  onCheckedChange={(checked) => setFormData({ ...formData, isAvailable: checked })}
                  className="data-[state=checked]:bg-emerald-500"
                />
              </div>
            </div>

            {/* Price Edit */}
            <div className="bg-card rounded-2xl border border-border p-6 shadow-sm">
              <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-primary" />
                {t('editPrice')}
              </h3>
              <div className="space-y-4">
                <div>
                  <label className="text-sm text-muted-foreground mb-2 block">
                    {t('pricePerUnitLabel')}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      value={formData.price}
                      onChange={(e) => setFormData({ ...formData, price: parseFloat(e.target.value) || 0 })}
                      step="0.10"
                      min="0"
                      className="flex-1 px-4 py-3 bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50 text-foreground"
                    />
                    <span className="text-muted-foreground font-medium">zł / {product.unit}</span>
                  </div>
                </div>
                <div className="p-4 bg-blue-500/10 border border-blue-500/20 rounded-lg">
                  <p className="text-sm text-blue-600 dark:text-blue-400">
                    💡 {language === 'PL' ? 'Cena w katalogu zmieni się od razu po zapisaniu — restauracje zobaczą najlepszą ofertę.' :
                        language === 'RU' ? 'Цена в каталоге изменится сразу после сохранения — рестораны видят лучшее предложение.' :
                        language === 'UA' ? 'Ціна в каталозі зміниться одразу після збереження — ресторани бачать найкращу пропозицію.' :
                        'The catalog price updates as soon as you save — restaurants see the best offer.'}
                  </p>
                </div>
              </div>
            </div>

            {/* Stock Management */}
            <div className="bg-card rounded-2xl border border-border p-6 shadow-sm">
              <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
                <Archive className="w-5 h-5 text-primary" />
                {t('stockLevel')}
              </h3>
              <div className="space-y-4">
                <div>
                  <label className="text-sm text-muted-foreground mb-2 block">
                    {t('currentStock')}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      value={formData.stock}
                      onChange={(e) => setFormData({ ...formData, stock: parseInt(e.target.value, 10) || 0 })}
                      min="0"
                      className="flex-1 px-4 py-3 bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50 text-foreground"
                    />
                    <span className="text-muted-foreground font-medium">{product.unit}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-sm text-muted-foreground mb-2 block">
                      {t('minimumOrderShort')}
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        value={formData.minOrder}
                        onChange={(e) => setFormData({ ...formData, minOrder: parseInt(e.target.value, 10) || 1 })}
                        min="1"
                        className="w-full px-4 py-3 bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50 text-foreground"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground mb-2 block">
                      {t('maximumOrderShort')}
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        value={formData.maxOrder}
                        onChange={(e) => setFormData({ ...formData, maxOrder: parseInt(e.target.value, 10) || 0 })}
                        min="1"
                        className="w-full px-4 py-3 bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50 text-foreground"
                      />
                    </div>
                  </div>
                </div>

                {formData.stock < 50 && (
                  <div className="p-4 bg-orange-500/10 border border-orange-500/20 rounded-lg">
                    <p className="text-sm text-orange-600 dark:text-orange-400">
                      ⚠️ {language === 'PL' ? 'Niski stan magazynowy. Rozważ uzupełnienie zapasów.' :
                          language === 'RU' ? 'Мало на складе. Стоит пополнить запас.' :
                          language === 'UA' ? 'Мало на складі. Варто поповнити запас.' :
                          'Low stock. Consider restocking.'}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Save Button */}
            <button
              onClick={handleSave}
              disabled={isSaving}
              className="w-full px-6 py-4 bg-primary text-primary-foreground rounded-xl font-bold hover:opacity-90 transition-all shadow-lg hover:shadow-xl flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {isSaving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
              {saved ? t('changesSaved') : t('saveChanges')}
            </button>

            <button
              onClick={handleDelete}
              className="w-full px-6 py-3 bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 rounded-xl font-semibold hover:bg-red-100 dark:hover:bg-red-950/50 transition-all flex items-center justify-center gap-2"
            >
              <Trash2 className="w-4 h-4" />
              {t('delete')}
            </button>

            {error && (
              <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-lg">
                <p className="text-sm text-red-600 dark:text-red-400 text-center font-semibold">{error}</p>
              </div>
            )}

            {saved && (
              <div className="p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-lg animate-in fade-in slide-in-from-top-2">
                <p className="text-sm text-emerald-600 dark:text-emerald-400 text-center font-semibold">
                  ✓ {t('changesSaved')}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

FarmerProductEdit.displayName = 'FarmerProductEdit';
