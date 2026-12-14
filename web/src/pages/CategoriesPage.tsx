import { useState } from 'react';
import { useNavigate } from 'react-router';
import { FolderPlus, Search, Star, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { AppShell } from '@/components/AppShell';
import { useI18n } from '@/i18n';
import { queryKeys } from '@/queries/keys';
import { useBookmarkLink, useCategories } from '@/queries/library';
import { useJobs } from '@/stores/jobs';

export function CategoriesPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useJobs();
  const { t, formatCount, translateError } = useI18n();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const { data: categories = [], isLoading } = useCategories();
  const { data: bookmarkLink } = useBookmarkLink();
  const bookmarkId = bookmarkLink?.category_id || '';

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      await api.createCategory({ name: name.trim(), search: searchQuery.trim() || undefined });
      setName('');
      setSearchQuery('');
      setCreating(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.categories });
      notify(t('categories.created'), 'success');
    } catch (err) {
      notify(translateError(err, 'categories.createFailed'), 'error');
    }
  };

  const handleDelete = async (id: string, catName: string) => {
    if (!window.confirm(t('categories.deleteConfirm', { name: catName }))) return;
    try {
      await api.deleteCategory(id);
      await queryClient.invalidateQueries({ queryKey: queryKeys.categories });
      notify(t('categories.deleted'));
    } catch (err) {
      notify(translateError(err, 'categories.deleteFailed'), 'error');
    }
  };

  const handleSetBookmark = async (id: string) => {
    try {
      await api.setBookmarkLink(id);
      await queryClient.invalidateQueries({ queryKey: queryKeys.bookmarkLink });
      notify(t('categories.bookmarkSet'), 'success');
    } catch (err) {
      notify(translateError(err, 'categories.bookmarkSetFailed'), 'error');
    }
  };

  return (
    <AppShell
      title={t('nav.categories')}
      onTitleClick={() => setCreating(false)}
      headerRight={
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white"
        >
          <FolderPlus className="h-3.5 w-3.5" /> {t('common.new')}
        </button>
      }
    >
      {creating && (
        <form
          onSubmit={handleCreate}
          className="mb-4 flex flex-col gap-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm"
        >
          <h2 className="text-sm font-bold">{t('categories.createHeading')}</h2>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('categories.namePlaceholder')}
            required
            className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-base focus:border-[var(--accent)] focus:outline-none sm:text-sm"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('categories.queryPlaceholder')}
            className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-base focus:border-[var(--accent)] focus:outline-none sm:text-sm"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="rounded-full bg-[var(--surface-2)] px-4 py-1.5 text-xs font-semibold"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-white"
            >
              {t('common.create')}
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <p className="py-12 text-center text-sm text-[var(--fg-muted)]">{t('common.loading')}</p>
      ) : categories.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[var(--border)] py-16 text-center text-sm text-[var(--fg-muted)]">
          {t('categories.empty')}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {categories.map((cat) => {
            const isBookmark = cat.id === bookmarkId;
            return (
              <div
                key={cat.id}
                onClick={() =>
                  navigate(`/?category=${encodeURIComponent(cat.id)}&categoryName=${encodeURIComponent(cat.name)}`)
                }
                className="flex cursor-pointer flex-col justify-between gap-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-xs transition hover:shadow-md"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-bold leading-snug">{cat.name}</h3>
                    <span className="shrink-0 rounded-full bg-[var(--surface-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--fg-muted)]">
                      {cat.dynamic ? t('categories.dynamic') : formatCount('book', cat.archives.length)}
                    </span>
                  </div>
                  {cat.dynamic && (
                    <p className="mt-1.5 flex items-center gap-1 text-xs text-[var(--fg-muted)]">
                      <Search className="h-3 w-3 shrink-0" />
                      <span className="truncate">{cat.search}</span>
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-[var(--border)] pt-2.5">
                  {!cat.dynamic ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleSetBookmark(cat.id);
                      }}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                        isBookmark
                          ? 'bg-amber-400/20 text-amber-600 dark:text-amber-300'
                          : 'text-[var(--fg-muted)] hover:bg-[var(--surface-2)]'
                      }`}
                    >
                      <Star className={`h-3.5 w-3.5 ${isBookmark ? 'fill-current' : ''}`} />
                      {isBookmark ? t('categories.bookmarkLinked') : t('categories.setAsBookmark')}
                    </button>
                  ) : (
                    <span className="text-xs text-[var(--fg-muted)]">{t('categories.dynamicDesc')}</span>
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDelete(cat.id, cat.name);
                    }}
                    className="rounded-full p-1.5 text-[var(--fg-muted)] hover:bg-rose-500/15 hover:text-rose-500"
                    aria-label={t('common.delete')}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}
