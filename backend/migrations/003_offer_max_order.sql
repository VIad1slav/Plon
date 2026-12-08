-- Максимальный объём одного заказа у предложения: фермер задаёт его в карточке товара.
ALTER TABLE supplier_offers ADD COLUMN max_order integer;
ALTER TABLE supplier_offers ADD CONSTRAINT supplier_offers_max_order_check
  CHECK (max_order IS NULL OR max_order >= min_order);
