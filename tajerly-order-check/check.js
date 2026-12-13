// منطق الفحص — نسخة مطابقة لحساب الموقع (calcFee / calcItemDeduction / couponDiscountAmount)
const num = v => Number(v) || 0;

export function fees(m, price, exempt) {
  const max = num(m.feeExemptMaxPrice);
  if ((max > 0 && price <= max) || exempt) return { customer: 0, merchant: 0, exempt: true };
  const amt = v => m.feeType === 'percent' ? Math.round(price * num(v) / 100) : num(v);
  if (m.feeSource === 'both') return { customer: amt(m.feeCustomer), merchant: amt(m.feeMerchant) };
  if (m.feeSource === 'customer') return { customer: amt(m.feeAmount), merchant: 0 };
  return { customer: 0, merchant: amt(m.feeAmount) };
}

export function deduction(m, price) {
  const pct = Math.min(100, Math.max(0, num(m.itemDeductionPercent)));
  return Math.round(Math.max(0, num(m.itemDeduction)) + price * pct / 100);
}

function maxDiscount(coupon, subtotal) {
  if (!coupon || !coupon.active || (coupon.minOrder && subtotal < coupon.minOrder)) return 0;
  let d = coupon.type === 'percent' ? Math.round(subtotal * coupon.value / 100) : num(coupon.value);
  if (coupon.type === 'percent' && coupon.maxDiscount) d = Math.min(d, coupon.maxDiscount);
  return Math.min(d, subtotal);
}

// null = ما نقدر نتحقق (تسعيرة المندوب مو عامة)
function expectedShipping(m, settings, o) {
  if (m.ownDelivery) {
    const a = m.ownDeliveryAreaPrices?.[o.governorate]?.[o.area];
    if (a == null) return num(m.ownDeliveryPrice);
    return num(typeof a === 'number' ? a : a.price);
  }
  if (m.deliveryPriceSource === 'agent') return null;
  if (!settings.shippingEnabled) return 0;
  const zones = settings.shippingZones || [];
  const z = zones.find(x => x.name === o.governorate) || zones.find(x => x.name === 'باقي المحافظات');
  if (z) return num(o.shippingSpeed === 'fast' ? z.fastPrice : z.slowPrice);
  return num(m.shippingAmount);
}

// orders: كل طلبات نفس الفاتورة. ترجع Map(رقم الطلب ← قائمة الملاحظات)
export function checkGroup(orders, m, exemptIds, settings) {
  const flags = new Map(orders.map(o => [o.id, []]));
  const all = msg => orders.forEach(o => flags.get(o.id).push(msg));
  if (!m) { all('المتجر غير معروف'); return flags; }
  let subtotal = 0, discount = 0, shipping = 0;
  for (const o of orders) {
    const f = flags.get(o.id);
    const p = (m.products || []).find(x => x.id === o.productId);
    if (o.merchantId !== m.id) f.push('الطلب مربوط بمتجر غلط');
    if (!p) f.push('المنتج غير موجود بالمتجر');
    const price = num(p ? p.price : o.price);
    if (p && num(o.price) !== price) f.push(`السعر ${o.price} بينما سعر المنتج ${price}`);
    const fee = fees(m, price, exemptIds.has(o.productId));
    if (num(o.feeFromCustomer) !== fee.customer) f.push(`رسوم الزبون لازم ${fee.customer}`);
    if (num(o.feeFromMerchant) !== fee.merchant) f.push(`عمولة التاجر لازم ${fee.merchant}`);
    const ded = fee.exempt ? 0 : deduction(m, price);
    if (num(o.itemDeduction) !== ded) f.push(`استقطاع القطعة لازم ${ded}`);
    subtotal += price; discount += num(o.couponDiscount); shipping += num(o.shippingFee);
  }
  if (discount > 0) {
    const code = orders.find(o => o.couponCode)?.couponCode;
    const max = maxDiscount((m.coupons || []).find(c => c.code === code), subtotal);
    if (discount > max) all(`خصم الكوبون ${discount} والمسموح ${max}`);
  }
  const exp = expectedShipping(m, settings, orders[0]);
  if (exp !== null && shipping !== exp) all(`أجرة التوصيل ${shipping} والمحسوبة ${exp}`);
  return flags;
}
