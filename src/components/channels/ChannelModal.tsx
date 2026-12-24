import {type FormEvent, useEffect, useState} from 'react';
import {Globe, Store, Tag, X, Zap} from 'lucide-react';
import type {Channel, ChannelInput, ChannelType} from '../../types';

interface ChannelModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (input: ChannelInput) => Promise<Channel>;
  onUpdate?: (id: string, input: Partial<ChannelInput>) => Promise<Channel>;
  editingChannel?: Channel | null;
  initialType?: ChannelType;
}

export function ChannelModal({
  open,
  onClose,
  onCreate,
  onUpdate,
  editingChannel = null,
  initialType = 'market',
}: ChannelModalProps) {
  const isEditing = Boolean(editingChannel);
  const [type, setType] = useState<ChannelType>(initialType);
  const [name, setName] = useState('');
  const [standFee, setStandFee] = useState('0');
  const [commissionRate, setCommissionRate] = useState(initialType === 'consignment' ? '25' : '0');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingChannel) {
      setType(editingChannel.type);
      setName(editingChannel.name);
      setStandFee(String(editingChannel.stand_fee ?? 0));
      setCommissionRate(String(editingChannel.commission_rate ?? 0));
      setStartDate(editingChannel.start_date ? editingChannel.start_date.slice(0, 10) : '');
      setEndDate(editingChannel.end_date ? editingChannel.end_date.slice(0, 10) : '');
      setIsActive(editingChannel.is_active);
    } else {
      setType(initialType);
      setName('');
      setStandFee('0');
      setCommissionRate(initialType === 'consignment' ? '25' : '0');
      const today = new Date().toISOString().slice(0, 10);
      setStartDate(initialType === 'market' ? today : '');
      setEndDate(initialType === 'market' ? today : '');
      setIsActive(true);
    }
    setError(null);
  }, [open, editingChannel, initialType]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  function handleSelectType(nextType: ChannelType) {
    if (!isEditing && nextType !== type) {
      if (nextType === 'consignment' && commissionRate === '0') {
        setCommissionRate('25');
      } else if (nextType === 'online' && commissionRate === '25') {
        setCommissionRate('0');
      }
    }
    setType(nextType);
  }

  const supportsCommission = type === 'consignment' || type === 'online';

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Veuillez saisir un nom pour ce canal.');
      return;
    }

    const parsedFee = parseFloat(standFee.replace(',', '.')) || 0;
    const parsedCommission = parseFloat(commissionRate.replace(',', '.')) || 0;

    if (type === 'market' && parsedFee < 0) {
      setError('Les frais de stand doivent être positifs ou nuls.');
      return;
    }

    if (supportsCommission && (parsedCommission < 0 || parsedCommission > 100)) {
      setError('Le taux de commission doit être compris entre 0 % et 100 %.');
      return;
    }

    const normalizedStart = startDate.trim() || null;
    const normalizedEnd = endDate.trim() || (normalizedStart && type === 'market' ? normalizedStart : null);
    if (normalizedStart && normalizedEnd && normalizedEnd < normalizedStart) {
      setError('La date de fin doit être postérieure ou égale à la date de début.');
      return;
    }

    setSubmitting(true);
    try {
      const payload: ChannelInput = {
        name: name.trim(),
        type,
        stand_fee: type === 'market' ? parsedFee : 0,
        commission_rate: supportsCommission ? parsedCommission : 0,
        start_date: normalizedStart,
        end_date: normalizedEnd,
        is_active: isActive,
      };
      if (editingChannel && onUpdate) {
        await onUpdate(editingChannel.id, payload);
      } else {
        await onCreate(payload);
      }
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : editingChannel
            ? 'Erreur lors de la mise à jour du canal.'
            : 'Erreur lors de la création du canal.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="channel-modal-title"
    >
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] p-6 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-4">
          <h2
            id="channel-modal-title"
            className="text-lg font-semibold text-stone-900 dark:text-stone-50"
          >
            {isEditing ? 'Modifier le canal de vente' : 'Nouveau canal de vente'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Fermer la fenêtre canal"
            className="min-h-[40px] min-w-[40px] -mr-2 inline-flex items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-5">
          {/* Channel Type Selector */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-stone-600 dark:text-stone-300">
              Type de canal
            </span>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Type de canal">
              <button
                type="button"
                onClick={() => handleSelectType('market')}
                aria-pressed={type === 'market'}
                className={`min-h-[48px] px-2 rounded-xl border text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  type === 'market'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-stone-200 dark:border-white/10 text-stone-600 dark:text-stone-400 hover:bg-stone-50 dark:hover:bg-white/[0.04]'
                }`}
              >
                <Tag className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Marché</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectType('consignment')}
                aria-pressed={type === 'consignment'}
                className={`min-h-[48px] px-2 rounded-xl border text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  type === 'consignment'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-stone-200 dark:border-white/10 text-stone-600 dark:text-stone-400 hover:bg-stone-50 dark:hover:bg-white/[0.04]'
                }`}
              >
                <Store className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">Dépôt-vente</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectType('direct')}
                aria-pressed={type === 'direct'}
                className={`min-h-[48px] px-2 rounded-xl border text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  type === 'direct'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-stone-200 dark:border-white/10 text-stone-600 dark:text-stone-400 hover:bg-stone-50 dark:hover:bg-white/[0.04]'
                }`}
              >
                <Zap className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Direct</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectType('online')}
                aria-pressed={type === 'online'}
                className={`min-h-[48px] px-2 rounded-xl border text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  type === 'online'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-stone-200 dark:border-white/10 text-stone-600 dark:text-stone-400 hover:bg-stone-50 dark:hover:bg-white/[0.04]'
                }`}
              >
                <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>En ligne</span>
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="channel-name"
              className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
            >
              {type === 'market'
                ? 'Nom du marché / événement'
                : type === 'consignment'
                  ? 'Nom de la boutique partenaire'
                  : type === 'online'
                    ? 'Nom de la boutique en ligne'
                    : 'Nom du canal direct'}
            </label>
            <input
              id="channel-name"
              type="text"
              required
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              placeholder={
                type === 'market'
                  ? 'Ex. Marché de Noël Lyon'
                  : type === 'consignment'
                    ? 'Ex. Concept Store Maison Claire'
                    : type === 'online'
                      ? 'Ex. Site web / Etsy / Instagram'
                      : 'Ex. Atelier'
              }
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
            />
          </div>

          {type === 'market' && (
            <div>
              <label
                htmlFor="channel-stand-fee"
                className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
              >
                Frais de stand (€) — déduits automatiquement de la marge nette
              </label>
              <input
                id="channel-stand-fee"
                type="number"
                step="0.01"
                min="0"
                value={standFee}
                onChange={(e) => {
                  setStandFee(e.target.value);
                  if (error) setError(null);
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono tabular-nums text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              />
            </div>
          )}

          {supportsCommission && (
            <div>
              <label
                htmlFor="channel-commission-rate"
                className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
              >
                {type === 'online'
                  ? 'Taux de commission plateforme (%) — optionnel, déduit de la marge nette'
                  : 'Taux de commission boutique (%) — déduit automatiquement de la marge nette'}
              </label>
              <input
                id="channel-commission-rate"
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={commissionRate}
                onChange={(e) => {
                  setCommissionRate(e.target.value);
                  if (error) setError(null);
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono tabular-nums text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              />
            </div>
          )}

          {/* Dates (used for automatic SumUp transaction attribution) */}
          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="channel-start-date"
                  className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
                >
                  Date de début{type !== 'market' ? ' (optionnelle)' : ''}
                </label>
                <input
                  id="channel-start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono text-sm text-stone-900 dark:text-stone-100 [color-scheme:light] dark:[color-scheme:dark] focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
              </div>
              <div>
                <label
                  htmlFor="channel-end-date"
                  className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
                >
                  Date de fin{type !== 'market' ? ' (optionnelle)' : ''}
                </label>
                <input
                  id="channel-end-date"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono text-sm text-stone-900 dark:text-stone-100 [color-scheme:light] dark:[color-scheme:dark] focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
              </div>
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400">
              Utilisées pour rattacher automatiquement les ventes SumUp importées à la bonne date.
            </p>
          </div>

          <label className="flex items-center gap-3 pt-1 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 rounded accent-amber-500"
            />
            <span className="text-sm text-stone-700 dark:text-stone-300">
              Canal actif (proposé en priorité dans la Caisse)
            </span>
          </label>

          {error && (
            <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[44px] px-4 rounded-xl border border-stone-200 dark:border-white/10 text-sm font-medium text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/[0.05] cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] px-5 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {submitting
                ? 'Enregistrement...'
                : isEditing
                  ? 'Enregistrer'
                  : 'Créer et activer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
