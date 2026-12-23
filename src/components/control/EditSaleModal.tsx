import {type FormEvent, useEffect, useMemo, useState} from 'react';
import {
  Banknote,
  ChevronDown,
  CreditCard,
  Minus,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Channel,
  ChannelProduct,
  PaymentMethod,
  Product,
  Sale,
  SaleItemInput,
  UpdateSalePayload,
} from '../../types';
import {
  computeChannelCommissionAmount,
  formatCurrency,
  formatPercent,
  fromDateTimeLocalInputValue,
  getChannelTypeLabel,
  isDiscountSaleItem,
  resolveEffectiveChannelPrice,
  roundCurrency,
  toDateTimeLocalInputValue,
} from '../../utils/analytics';

interface EditSaleModalProps {
  sale: Sale | null;
  channels: Channel[];
  products: Product[];
  channelProducts?: ChannelProduct[];
  onClose: () => void;
  onSave: (id: string, payload: UpdateSalePayload) => Promise<Sale>;
}

interface EditableLine extends SaleItemInput {
  key: string;
  quantity_input: string;
  unit_price_input: string;
  unit_cost_input: string;
}

function parseDecimalInput(raw: string): number {
  const normalized = raw.trim().replace(',', '.');
  if (!normalized) return NaN;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : NaN;
}

let nextLineSeq = 1;
function makeLineKey(): string {
  nextLineSeq += 1;
  return `line-${nextLineSeq}`;
}

export function EditSaleModal({
  sale,
  channels,
  products,
  channelProducts = [],
  onClose,
  onSave,
}: EditSaleModalProps) {
  const [channelId, setChannelId] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CB');
  const [eventName, setEventName] = useState('');
  const [dateTimeLocal, setDateTimeLocal] = useState('');
  const [lines, setLines] = useState<EditableLine[]>([]);
  const [selectedProductToAdd, setSelectedProductToAdd] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!sale) return;
    setChannelId(sale.channel_id ?? '');
    setPaymentMethod(sale.payment_method);
    setEventName(sale.event_name ?? '');
    setDateTimeLocal(toDateTimeLocalInputValue(sale.created_at));
    setLines(
      (sale.items ?? []).map((item) => {
        const qty = Math.max(1, item.quantity);
        return {
          key: makeLineKey(),
          product_id: item.product_id,
          product_name: item.product_name,
          quantity: qty,
          unit_price: item.unit_price,
          unit_cost: item.unit_cost,
          quantity_input: String(qty),
          unit_price_input: String(item.unit_price),
          unit_cost_input: String(item.unit_cost),
        };
      })
    );
    setSelectedProductToAdd(products[0]?.id ?? '');
    setFormError(null);
  }, [sale, products]);

  useEffect(() => {
    if (!sale) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [sale, submitting, onClose]);

  const selectedChannel = useMemo(
    () => (channelId ? channels.find((c) => c.id === channelId) ?? null : null),
    [channels, channelId]
  );

  const overridePriceByProductId = useMemo(() => {
    const map = new Map<string, number>();
    if (!channelId) return map;
    for (const cp of channelProducts) {
      if (cp.channel_id !== channelId) continue;
      if (cp.override_price !== null && cp.override_price !== undefined) {
        const parsed = Number(cp.override_price);
        if (Number.isFinite(parsed)) map.set(cp.product_id, parsed);
      }
    }
    return map;
  }, [channelId, channelProducts]);

  const totals = useMemo(() => {
    const revenue = roundCurrency(
      lines.reduce((sum, line) => sum + line.unit_price * line.quantity, 0)
    );
    const cost = roundCurrency(
      lines.reduce((sum, line) => sum + line.unit_cost * line.quantity, 0)
    );
    const grossMargin = roundCurrency(revenue - cost);
    const commission = computeChannelCommissionAmount(revenue, selectedChannel);
    const margin = roundCurrency(grossMargin - commission);
    const marginRate = revenue > 0 ? roundCurrency((margin / revenue) * 100) : 0;
    const productCount = lines.reduce(
      (sum, line) => (isDiscountSaleItem(line) ? sum : sum + line.quantity),
      0
    );
    return {revenue, cost, grossMargin, commission, margin, marginRate, productCount};
  }, [lines, selectedChannel]);

  if (!sale) return null;

  function updateLine(key: string, patch: Partial<EditableLine>) {
    setLines((prev) =>
      prev.map((line) => (line.key === key ? {...line, ...patch} : line))
    );
  }

  function removeLine(key: string) {
    setLines((prev) => prev.filter((line) => line.key !== key));
  }

  function handleAddCatalogProduct() {
    const product = products.find((p) => p.id === selectedProductToAdd);
    if (!product) return;

    const unitPrice = resolveEffectiveChannelPrice(
      product.sale_price,
      overridePriceByProductId.get(product.id)
    );

    setLines((prev) => {
      const existingIdx = prev.findIndex(
        (line) => line.product_id === product.id && line.unit_price === unitPrice
      );
      if (existingIdx >= 0) {
        return prev.map((line, idx) => {
          if (idx !== existingIdx) return line;
          const nextQty = line.quantity + 1;
          return {...line, quantity: nextQty, quantity_input: String(nextQty)};
        });
      }
      return [
        ...prev,
        {
          key: makeLineKey(),
          product_id: product.id,
          product_name: product.name,
          quantity: 1,
          unit_price: unitPrice,
          unit_cost: product.cost_price,
          quantity_input: '1',
          unit_price_input: String(unitPrice),
          unit_cost_input: String(product.cost_price),
        },
      ];
    });
  }

  function handleAddCustomLine(isDiscount: boolean) {
    const defaultPrice = isDiscount ? -5 : 15;
    setLines((prev) => [
      ...prev,
      {
        key: makeLineKey(),
        product_id: null,
        product_name: isDiscount ? 'Remise' : 'Article libre',
        quantity: 1,
        unit_price: defaultPrice,
        unit_cost: 0,
        quantity_input: '1',
        unit_price_input: String(defaultPrice),
        unit_cost_input: '0',
      },
    ]);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!sale) return;
    setFormError(null);

    if (lines.length === 0) {
      setFormError('Le ticket doit contenir au moins une ligne.');
      return;
    }

    const parsedItems: SaleItemInput[] = [];
    for (const line of lines) {
      if (!line.product_name.trim()) {
        setFormError('Chaque ligne doit avoir un libellé.');
        return;
      }
      const parsedQty =
        line.quantity_input.trim() === ''
          ? NaN
          : Number.parseInt(line.quantity_input.trim(), 10);
      if (!Number.isFinite(parsedQty) || parsedQty < 1) {
        setFormError('Les quantités doivent être supérieures ou égales à 1.');
        return;
      }
      const parsedPrice = parseDecimalInput(line.unit_price_input);
      const parsedCost =
        line.unit_cost_input.trim() === '' ? 0 : parseDecimalInput(line.unit_cost_input);
      if (!Number.isFinite(parsedPrice) || !Number.isFinite(parsedCost) || parsedCost < 0) {
        setFormError('Les prix et coûts doivent être des nombres valides.');
        return;
      }
      parsedItems.push({
        product_id: line.product_id,
        product_name: line.product_name.trim(),
        quantity: Math.round(parsedQty),
        unit_price: roundCurrency(parsedPrice),
        unit_cost: roundCurrency(Math.max(0, parsedCost)),
      });
    }

    if (totals.revenue < 0) {
      setFormError('Le montant total de la vente ne peut pas être négatif.');
      return;
    }

    setSubmitting(true);
    try {
      const selectedChannel = channelId
        ? channels.find((c) => c.id === channelId) ?? null
        : null;
      const cleanedEvent = eventName.trim() || selectedChannel?.name || null;

      await onSave(sale.id, {
        channel_id: channelId || null,
        payment_method: paymentMethod,
        event_name: cleanedEvent,
        created_at: fromDateTimeLocalInputValue(dateTimeLocal, sale.created_at),
        items: parsedItems,
      });
      onClose();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Modification de la vente impossible.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-sale-modal-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="w-full sm:max-w-2xl max-h-[92vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-stone-200/80 dark:border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="edit-sale-modal-title"
              className="text-base sm:text-lg font-semibold text-stone-900 dark:text-stone-50"
            >
              Modifier la vente
            </h2>
            {sale.sumup_transaction_id && (
              <p className="text-xs font-mono text-stone-500 dark:text-stone-400 truncate">
                SumUp {sale.sumup_transaction_id}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Fermer la fenêtre"
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer disabled:opacity-50"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col min-h-0 flex-1">
          <div className="p-5 overflow-y-auto space-y-5">
            {formError && (
              <div
                role="alert"
                className="rounded-xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-800 dark:text-red-200"
              >
                {formError}
              </div>
            )}

            {/* Metadata grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="edit-sale-channel"
                  className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
                >
                  Canal / marché
                </label>
                <div className="relative">
                  <select
                    id="edit-sale-channel"
                    value={channelId}
                    onChange={(e) => setChannelId(e.target.value)}
                    className="appearance-none w-full min-h-[42px] pl-3.5 pr-9 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50 cursor-pointer"
                  >
                    <option value="">Non rattachée / Direct</option>
                    {channels.map((channel) => (
                      <option key={channel.id} value={channel.id}>
                        {channel.name} ({getChannelTypeLabel(channel.type)})
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="h-4 w-4 absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
                    aria-hidden="true"
                  />
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5">
                  Mode de paiement
                </span>
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Mode de paiement">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('CB')}
                    aria-pressed={paymentMethod === 'CB'}
                    className={`min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border text-sm font-medium transition-colors cursor-pointer ${
                      paymentMethod === 'CB'
                        ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    <CreditCard className="h-4 w-4" aria-hidden="true" />
                    <span>CB</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('Espèces')}
                    aria-pressed={paymentMethod === 'Espèces'}
                    className={`min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border text-sm font-medium transition-colors cursor-pointer ${
                      paymentMethod === 'Espèces'
                        ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    <Banknote className="h-4 w-4" aria-hidden="true" />
                    <span>Espèces</span>
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="edit-sale-date"
                  className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
                >
                  Date et heure
                </label>
                <input
                  id="edit-sale-date"
                  type="datetime-local"
                  value={dateTimeLocal}
                  onChange={(e) => setDateTimeLocal(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 [color-scheme:light] dark:[color-scheme:dark] focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-sale-event"
                  className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
                >
                  Libellé / événement
                </label>
                <input
                  id="edit-sale-event"
                  type="text"
                  value={eventName}
                  onChange={(e) => setEventName(e.target.value)}
                  placeholder="Ex. Marché de Noël"
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
              </div>
            </div>

            {/* Ticket lines */}
            <div className="space-y-3 pt-2 border-t border-stone-200/70 dark:border-white/[0.06]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                  Articles du ticket ({totals.productCount})
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleAddCustomLine(false)}
                    className="min-h-[34px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.04] text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.08] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Ligne libre</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddCustomLine(true)}
                    className="min-h-[34px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                  >
                    <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Remise</span>
                  </button>
                </div>
              </div>

              {products.length > 0 && (
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <select
                      value={selectedProductToAdd}
                      onChange={(e) => setSelectedProductToAdd(e.target.value)}
                      aria-label="Choisir un article du catalogue à ajouter"
                      className="appearance-none w-full min-h-[40px] pl-3 pr-9 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-xs sm:text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50 cursor-pointer"
                    >
                      {products.map((product) => (
                        <option key={product.id} value={product.id}>
                          {product.name} — {formatCurrency(product.sale_price)} (stock {product.stock})
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="h-4 w-4 absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
                      aria-hidden="true"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddCatalogProduct}
                    className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 rounded-xl bg-stone-900 text-white dark:bg-amber-500 dark:text-stone-950 text-xs font-semibold hover:opacity-90 shrink-0 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Ajouter</span>
                  </button>
                </div>
              )}

              {lines.length === 0 ? (
                <p className="rounded-xl border border-dashed border-stone-300 dark:border-white/15 py-6 text-center text-sm text-stone-500 dark:text-stone-400">
                  Aucun article. Ajoutez une ligne pour enregistrer cette vente.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {lines.map((line) => {
                    const isDiscount = isDiscountSaleItem(line);
                    const lineTotal = roundCurrency(line.unit_price * line.quantity);
                    return (
                      <div
                        key={line.key}
                        className={`rounded-xl border p-3 space-y-2.5 ${
                          isDiscount
                            ? 'border-amber-500/35 bg-amber-50/40 dark:bg-amber-500/[0.06]'
                            : 'border-stone-200 dark:border-white/[0.08] bg-stone-50/70 dark:bg-white/[0.02]'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={line.product_name}
                            onChange={(e) => updateLine(line.key, {product_name: e.target.value})}
                            aria-label="Libellé de la ligne"
                            className="flex-1 min-w-0 min-h-[36px] px-2.5 rounded-lg border border-stone-200 dark:border-white/10 bg-white dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                          />
                          <span className="font-mono tabular-nums text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100 shrink-0 min-w-[64px] text-right">
                            {formatCurrency(lineTotal)}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeLine(line.key)}
                            aria-label={`Retirer ${line.product_name}`}
                            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-stone-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer shrink-0"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[10px] font-medium text-stone-500 dark:text-stone-400 mb-1">
                              Qté
                            </label>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  const next = Math.max(1, line.quantity - 1);
                                  updateLine(line.key, {
                                    quantity: next,
                                    quantity_input: String(next),
                                  });
                                }}
                                aria-label="Diminuer la quantité"
                                className="min-h-[34px] min-w-[30px] inline-flex items-center justify-center rounded-lg border border-stone-200 dark:border-white/10 bg-white dark:bg-[#0d0e11] text-stone-700 dark:text-stone-200 cursor-pointer"
                              >
                                <Minus className="h-3 w-3" aria-hidden="true" />
                              </button>
                              <input
                                type="text"
                                inputMode="numeric"
                                value={line.quantity_input}
                                placeholder="1"
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const parsed = Number.parseInt(raw.trim(), 10);
                                  updateLine(line.key, {
                                    quantity_input: raw,
                                    quantity:
                                      Number.isFinite(parsed) && parsed >= 1 ? parsed : 0,
                                  });
                                }}
                                aria-label="Quantité"
                                className="w-full min-w-0 min-h-[34px] px-1 text-center rounded-lg border border-stone-200 dark:border-white/10 bg-white dark:bg-[#0d0e11] font-mono tabular-nums text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const next = Math.max(0, line.quantity) + 1;
                                  updateLine(line.key, {
                                    quantity: next,
                                    quantity_input: String(next),
                                  });
                                }}
                                aria-label="Augmenter la quantité"
                                className="min-h-[34px] min-w-[30px] inline-flex items-center justify-center rounded-lg border border-stone-200 dark:border-white/10 bg-white dark:bg-[#0d0e11] text-stone-700 dark:text-stone-200 cursor-pointer"
                              >
                                <Plus className="h-3 w-3" aria-hidden="true" />
                              </button>
                            </div>
                          </div>

                          <div>
                            <label className="block text-[10px] font-medium text-stone-500 dark:text-stone-400 mb-1">
                              Prix unit. (€)
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={line.unit_price_input}
                              placeholder="0"
                              onChange={(e) => {
                                const raw = e.target.value;
                                const parsed = parseDecimalInput(raw);
                                updateLine(line.key, {
                                  unit_price_input: raw,
                                  unit_price: Number.isFinite(parsed) ? parsed : 0,
                                });
                              }}
                              aria-label="Prix unitaire en euros"
                              className="w-full min-h-[34px] px-2.5 rounded-lg border border-stone-200 dark:border-white/10 bg-white dark:bg-[#0d0e11] font-mono tabular-nums text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-medium text-stone-500 dark:text-stone-400 mb-1">
                              Coût unit. (€)
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={line.unit_cost_input}
                              placeholder="0"
                              onChange={(e) => {
                                const raw = e.target.value;
                                const parsed = parseDecimalInput(raw);
                                updateLine(line.key, {
                                  unit_cost_input: raw,
                                  unit_cost:
                                    Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
                                });
                              }}
                              aria-label="Coût unitaire en euros"
                              className="w-full min-h-[34px] px-2.5 rounded-lg border border-stone-200 dark:border-white/10 bg-white dark:bg-[#0d0e11] font-mono tabular-nums text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Sticky Footer with Live Totals */}
          <div className="px-5 py-4 border-t border-stone-200/80 dark:border-white/[0.08] bg-stone-50/80 dark:bg-[#0f1116] space-y-3 shrink-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="text-xs text-stone-600 dark:text-stone-400">
                {totals.commission > 0 ? 'Marge nette : ' : 'Marge : '}
                <span className="font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                  {formatCurrency(totals.margin)} ({formatPercent(totals.marginRate)})
                </span>
                {totals.commission > 0 && selectedChannel && (
                  <span className="ml-2 font-mono tabular-nums text-stone-500 dark:text-stone-400">
                    (com. {formatPercent(selectedChannel.commission_rate, 0)} : −
                    {formatCurrency(totals.commission)})
                  </span>
                )}
              </div>
              <div className="text-right">
                <span className="text-xs text-stone-500 dark:text-stone-400 mr-2">Total</span>
                <span className="font-mono tabular-nums text-xl font-semibold text-stone-900 dark:text-stone-50">
                  {formatCurrency(totals.revenue)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="min-h-[42px] px-4 rounded-xl border border-stone-300 dark:border-white/15 bg-white dark:bg-transparent text-sm font-medium text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={submitting || lines.length === 0}
                className="min-h-[42px] px-5 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Enregistrement...' : 'Enregistrer les modifications'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
