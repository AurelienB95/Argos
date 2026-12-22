import {type FormEvent, useEffect, useMemo, useState} from 'react';
import {AlertTriangle, Check, ChevronDown, Pencil, Plus, Tag, Trash2, X} from 'lucide-react';
import type {Product} from '../../types';
import {
  findCategoryMatch,
  normalizeProductCategory,
  normalizeSearchText,
} from '../../utils/analytics';

interface CategoriesManagerModalProps {
  open: boolean;
  onClose: () => void;
  categories: string[];
  products: Product[];
  onAddCategory: (name: string) => void;
  onRenameOrMergeCategory: (fromName: string, toName: string) => Promise<void>;
  onDeleteCategory: (name: string, reassignTo?: string) => Promise<void>;
}

export function CategoriesManagerModal({
  open,
  onClose,
  categories,
  products,
  onAddCategory,
  onRenameOrMergeCategory,
  onDeleteCategory,
}: CategoriesManagerModalProps) {
  const [newCategoryName, setNewCategoryName] = useState('');
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deletingCategory, setDeletingCategory] = useState<string | null>(null);
  const [reassignTarget, setReassignTarget] = useState<string>('Classiques');
  const [busyCategory, setBusyCategory] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalSuccess, setModalSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setNewCategoryName('');
      setEditingCategory(null);
      setRenameValue('');
      setDeletingCategory(null);
      setBusyCategory(null);
      setModalError(null);
      setModalSuccess(null);
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (editingCategory !== null) {
          setEditingCategory(null);
          setRenameValue('');
          setModalError(null);
        } else if (deletingCategory !== null) {
          setDeletingCategory(null);
          setModalError(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, editingCategory, deletingCategory, onClose]);

  const countsByNormalizedKey = useMemo(() => {
    const map = new Map<string, {total: number; active: number}>();
    for (const product of products) {
      const normalized = normalizeProductCategory(product.category);
      const key = normalizeSearchText(normalized);
      const current = map.get(key) ?? {total: 0, active: 0};
      current.total += 1;
      if (product.is_active) current.active += 1;
      map.set(key, current);
    }
    return map;
  }, [products]);

  const renameConflictMatch = useMemo(() => {
    if (!editingCategory) return null;
    const trimmed = renameValue.trim();
    if (!trimmed) return null;
    const match = findCategoryMatch(categories, trimmed);
    if (!match) return null;
    if (normalizeSearchText(match) === normalizeSearchText(editingCategory)) return null;
    return match;
  }, [categories, editingCategory, renameValue]);

  const deleteTargetOptions = useMemo(() => {
    if (!deletingCategory) return [];
    const deletingKey = normalizeSearchText(deletingCategory);
    const others = categories.filter((cat) => normalizeSearchText(cat) !== deletingKey);
    const hasClassiques =
      others.some((cat) => normalizeSearchText(cat) === normalizeSearchText('Classiques')) ||
      deletingKey === normalizeSearchText('Classiques');
    return hasClassiques
      ? others
      : ['Classiques', ...others].sort((a, b) => a.localeCompare(b, 'fr'));
  }, [categories, deletingCategory]);

  if (!open) return null;

  function clearMessages() {
    setModalError(null);
    setModalSuccess(null);
  }

  function handleAddSubmit(event: FormEvent) {
    event.preventDefault();
    clearMessages();
    const trimmed = newCategoryName.trim();
    if (!trimmed) {
      setModalError('Veuillez saisir un nom de catégorie.');
      return;
    }
    const duplicate = findCategoryMatch(categories, trimmed);
    if (duplicate) {
      setModalError(`La catégorie « ${duplicate} » existe déjà.`);
      return;
    }
    onAddCategory(trimmed);
    setNewCategoryName('');
    setModalSuccess(`Catégorie « ${trimmed} » ajoutée.`);
  }

  function startEditing(category: string) {
    clearMessages();
    setDeletingCategory(null);
    setEditingCategory(category);
    setRenameValue(category);
  }

  async function handleConfirmRename(event: FormEvent, fromName: string) {
    event.preventDefault();
    clearMessages();
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setModalError('Le nom de la catégorie ne peut pas être vide.');
      return;
    }
    if (trimmed === fromName) {
      setEditingCategory(null);
      return;
    }
    const targetName = renameConflictMatch ?? trimmed;
    const isMerge = Boolean(renameConflictMatch);
    const count = countsByNormalizedKey.get(normalizeSearchText(fromName))?.total ?? 0;

    setBusyCategory(fromName);
    try {
      await onRenameOrMergeCategory(fromName, targetName);
      setEditingCategory(null);
      setRenameValue('');
      if (isMerge) {
        setModalSuccess(
          count > 0
            ? `« ${fromName} » fusionnée dans « ${targetName} » (${count} produit${count > 1 ? 's' : ''} mis à jour).`
            : `« ${fromName} » fusionnée dans « ${targetName} ».`
        );
      } else {
        setModalSuccess(
          count > 0
            ? `« ${fromName} » renommée en « ${targetName} » (${count} produit${count > 1 ? 's' : ''} mis à jour).`
            : `« ${fromName} » renommée en « ${targetName} ».`
        );
      }
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Erreur lors du renommage.');
    } finally {
      setBusyCategory(null);
    }
  }

  async function handleDeleteClick(category: string) {
    clearMessages();
    setEditingCategory(null);
    const count = countsByNormalizedKey.get(normalizeSearchText(category))?.total ?? 0;

    if (count === 0) {
      setBusyCategory(category);
      try {
        await onDeleteCategory(category);
        setModalSuccess(`Catégorie « ${category} » supprimée.`);
      } catch (err) {
        setModalError(err instanceof Error ? err.message : 'Suppression impossible.');
      } finally {
        setBusyCategory(null);
      }
      return;
    }

    const deletingKey = normalizeSearchText(category);
    const fallback =
      categories.find((cat) => normalizeSearchText(cat) !== deletingKey) ?? 'Classiques';
    setReassignTarget(fallback);
    setDeletingCategory(category);
  }

  async function handleConfirmDeleteWithReassign(category: string) {
    clearMessages();
    const count = countsByNormalizedKey.get(normalizeSearchText(category))?.total ?? 0;
    const destination = normalizeProductCategory(reassignTarget);
    if (normalizeSearchText(destination) === normalizeSearchText(category)) {
      setModalError('Choisissez une autre catégorie de destination.');
      return;
    }

    setBusyCategory(category);
    try {
      await onDeleteCategory(category, destination);
      setDeletingCategory(null);
      setModalSuccess(
        `Catégorie « ${category} » supprimée (${count} produit${count > 1 ? 's' : ''} déplacé${count > 1 ? 's' : ''} vers « ${destination} »).`
      );
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setBusyCategory(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="categories-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4 border-b border-stone-200 dark:border-white/[0.08] shrink-0">
          <div className="min-w-0">
            <h2
              id="categories-modal-title"
              className="text-lg font-semibold text-stone-900 dark:text-stone-50 flex items-center gap-2"
            >
              <Tag className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span>Gérer les catégories</span>
            </h2>
            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
              Les renommages, fusions et suppressions se répercutent aussitôt dans Produits, Canaux et Caisse.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la gestion des catégories"
            className="min-h-[40px] min-w-[40px] -mr-2 -mt-1 inline-flex items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Add Category Form */}
        <form
          onSubmit={handleAddSubmit}
          className="px-6 py-4 border-b border-stone-200/80 dark:border-white/[0.07] bg-stone-50/70 dark:bg-white/[0.02] shrink-0"
        >
          <label
            htmlFor="new-category-input"
            className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
          >
            Ajouter une catégorie
          </label>
          <div className="flex gap-2">
            <input
              id="new-category-input"
              type="text"
              value={newCategoryName}
              onChange={(e) => {
                setNewCategoryName(e.target.value);
                if (modalError) setModalError(null);
              }}
              placeholder="Ex. Florales, Édition limitée..."
              className="flex-1 min-w-0 min-h-[42px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Ajouter</span>
            </button>
          </div>
        </form>

        {/* Feedback / Errors */}
        {(modalSuccess || modalError) && (
          <div className="px-6 pt-3 shrink-0">
            {modalError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-800 dark:text-red-200"
              >
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{modalError}</span>
              </div>
            )}
            {modalSuccess && !modalError && (
              <div
                role="status"
                className="flex items-center justify-between gap-2 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.04] px-3.5 py-2.5 text-xs text-stone-800 dark:text-stone-200"
              >
                <span className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                  <span>{modalSuccess}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setModalSuccess(null)}
                  aria-label="Fermer la confirmation"
                  className="text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Category List */}
        <div className="flex-1 overflow-y-auto px-6 py-3">
          {categories.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                Aucune catégorie enregistrée
              </p>
              <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                Ajoutez une catégorie ci-dessus pour organiser vos bougies.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-stone-200/70 dark:divide-white/[0.06]">
              {categories.map((category) => {
                const counts = countsByNormalizedKey.get(normalizeSearchText(category)) ?? {
                  total: 0,
                  active: 0,
                };
                const isEditing = editingCategory === category;
                const isDeleting = deletingCategory === category;
                const isBusy = busyCategory === category;

                return (
                  <li key={category} className="py-3">
                    {isEditing ? (
                      <form
                        onSubmit={(e) => void handleConfirmRename(e, category)}
                        className="space-y-2.5"
                      >
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            autoFocus
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            aria-label={`Nouveau nom pour ${category}`}
                            className="flex-1 min-w-0 min-h-[40px] px-3 rounded-lg border border-amber-500/60 bg-stone-50 dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                          />
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="submit"
                              disabled={isBusy}
                              className="min-h-[40px] px-3.5 rounded-lg bg-amber-500 text-stone-950 text-xs font-semibold hover:bg-amber-400 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                            >
                              {isBusy
                                ? 'Enregistrement...'
                                : renameConflictMatch
                                  ? 'Fusionner'
                                  : 'Valider'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCategory(null);
                                setRenameValue('');
                                setModalError(null);
                              }}
                              className="min-h-[40px] px-3 rounded-lg border border-stone-200 dark:border-white/10 text-xs text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/[0.05] cursor-pointer"
                            >
                              Annuler
                            </button>
                          </div>
                        </div>
                        {renameConflictMatch && (
                          <p className="text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              « {renameConflictMatch} » existe déjà : les produits seront fusionnés dedans.
                            </span>
                          </p>
                        )}
                      </form>
                    ) : isDeleting ? (
                      <div className="rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-500/10 p-3.5 space-y-3">
                        <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <p>
                            <strong>« {category} »</strong> contient{' '}
                            <strong>
                              {counts.total} produit{counts.total > 1 ? 's' : ''}
                            </strong>
                            . Choisissez une catégorie de remplacement avant de supprimer :
                          </p>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <div className="relative flex-1 min-w-0">
                            <select
                              value={reassignTarget}
                              onChange={(e) => setReassignTarget(e.target.value)}
                              aria-label={`Réaffecter les produits de ${category} vers`}
                              className="appearance-none w-full min-h-[40px] pl-3 pr-9 rounded-lg border border-amber-400/50 bg-white dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50 cursor-pointer"
                            >
                              {deleteTargetOptions.map((option) => (
                                <option key={option} value={option}>
                                  {option}
                                </option>
                              ))}
                            </select>
                            <ChevronDown
                              className="h-4 w-4 absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
                              aria-hidden="true"
                            />
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleConfirmDeleteWithReassign(category)}
                              className="min-h-[40px] px-3.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                            >
                              {isBusy ? 'Suppression...' : 'Réaffecter & supprimer'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingCategory(null)}
                              className="min-h-[40px] px-3 rounded-lg border border-stone-200 dark:border-white/10 bg-white dark:bg-transparent text-xs text-stone-700 dark:text-stone-300 cursor-pointer"
                            >
                              Annuler
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                            {category}
                          </p>
                          <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                            {counts.total === 0
                              ? 'Non utilisée'
                              : `${counts.total} produit${counts.total > 1 ? 's' : ''} · ${counts.active} actif${counts.active > 1 ? 's' : ''}`}
                          </p>
                        </div>
                        <div className="inline-flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => startEditing(category)}
                            aria-label={`Renommer « ${category} »`}
                            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer disabled:opacity-50"
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteClick(category)}
                            aria-label={`Supprimer « ${category} »`}
                            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:text-red-600 dark:text-stone-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-stone-200 dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
            {categories.length} catégorie{categories.length > 1 ? 's' : ''}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl border border-stone-200 dark:border-white/10 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.05] cursor-pointer"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}
