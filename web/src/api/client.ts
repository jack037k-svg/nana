import { t } from '@/i18n';
import type {
  Archive,
  BookmarkLinkResponse,
  Category,
  FilesResponse,
  MetadataExtractResponse,
  MinionStatus,
  OperationResponse,
  RandomResponse,
  SearchResponse,
  ServerInfo,
  TagPreviewsResponse,
  TagStat,
  TankoubonFull,
  TankoubonListResponse,
} from './types';

export class ApiError extends Error {
  status: number;
  payload: unknown;
  constructor(status: number, message: string, payload?: unknown) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });

  const text = await res.text();
  let json: unknown = undefined;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof json === 'object' && json !== null && 'error' in json && typeof (json as { error: unknown }).error === 'string'
        ? (json as { error: string }).error
        : t('api.errorStatus', { status: res.status });
    throw new ApiError(res.status, errMsg, json);
  }
  return json as T;
}

export interface SearchParams {
  category?: string;
  filter?: string;
  start?: number;
  sortby?: string;
  order?: 'asc' | 'desc';
  newonly?: boolean;
  untaggedonly?: boolean;
  hidecompleted?: boolean;
  groupby_tanks?: boolean;
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const api = {
  getInfo: () => request<ServerInfo>('/api/info'),

  search: (params: SearchParams) =>
    request<SearchResponse>(
      `/api/search${buildQuery({
        category: params.category,
        filter: params.filter,
        start: params.start ?? 0,
        sortby: params.sortby ?? 'title',
        order: params.order ?? 'asc',
        newonly: params.newonly ? 'true' : undefined,
        untaggedonly: params.untaggedonly ? 'true' : undefined,
        hidecompleted: params.hidecompleted ? 'true' : undefined,
        groupby_tanks: params.groupby_tanks === false ? 'false' : 'true',
      })}`
    ),

  searchRandom: (params: {
    category?: string;
    filter?: string;
    count?: number;
    newonly?: boolean;
    untaggedonly?: boolean;
    hidecompleted?: boolean;
    groupby_tanks?: boolean;
  }) =>
    request<RandomResponse>(
      `/api/search/random${buildQuery({
        category: params.category,
        filter: params.filter,
        count: params.count ?? 10,
        newonly: params.newonly ? 'true' : undefined,
        untaggedonly: params.untaggedonly ? 'true' : undefined,
        hidecompleted: params.hidecompleted ? 'true' : undefined,
        groupby_tanks: params.groupby_tanks === false ? 'false' : 'true',
      })}`
    ),

  clearSearchCache: () => request<OperationResponse>('/api/search/cache', { method: 'DELETE' }),

  // Archives
  getArchive: (id: string) => request<Archive>(`/api/archives/${encodeURIComponent(id)}`),

  updateArchive: (id: string, body: { title?: string; tags?: string; summary?: string }) =>
    request<OperationResponse>(`/api/archives/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteArchive: (id: string) =>
    request<OperationResponse>(`/api/archives/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getArchiveFiles: (id: string, force = false) =>
    request<FilesResponse>(`/api/archives/${encodeURIComponent(id)}/files${force ? '?force=true' : ''}`),

  queuePageThumbnails: (id: string, force = false) =>
    request<OperationResponse>(`/api/archives/${encodeURIComponent(id)}/files/thumbnails${force ? '?force=true' : ''}`, {
      method: 'POST',
    }),

  updateThumbnailPage: (id: string, page: number) =>
    request<OperationResponse>(`/api/archives/${encodeURIComponent(id)}/thumbnail`, {
      method: 'PUT',
      body: JSON.stringify({ page }),
    }),

  updateProgress: (id: string, page: number) =>
    request<OperationResponse>(`/api/archives/${encodeURIComponent(id)}/progress/${page}`, { method: 'PUT' }),

  setIsNew: (id: string, isNew: boolean) =>
    request<OperationResponse>(`/api/archives/${encodeURIComponent(id)}/isnew`, {
      method: isNew ? 'PUT' : 'DELETE',
    }),

  getArchiveCategories: (id: string) =>
    request<{ categories: Category[]; success: number }>(`/api/archives/${encodeURIComponent(id)}/categories`),

  addToc: (id: string, page: number, title: string) =>
    request<OperationResponse>(`/api/archives/${encodeURIComponent(id)}/toc`, {
      method: 'PUT',
      body: JSON.stringify({ page, title }),
    }),

  deleteToc: (id: string, page: number) =>
    request<OperationResponse>(`/api/archives/${encodeURIComponent(id)}/toc?page=${page}`, {
      method: 'DELETE',
    }),

  thumbnailUrl: (id: string, opts?: { page?: number; noFallback?: boolean; isTankoubon?: boolean; bust?: number }) => {
    const base = opts?.isTankoubon
      ? `/api/tankoubons/${encodeURIComponent(id)}/thumbnail`
      : `/api/archives/${encodeURIComponent(id)}/thumbnail`;
    return `${base}${buildQuery({
      page: opts?.page,
      no_fallback: opts?.noFallback ? 'true' : undefined,
      v: opts?.bust,
    })}`;
  },

  downloadUrl: (id: string) => `/api/archives/${encodeURIComponent(id)}/download`,

  uploadArchive: (
    file: File,
    opts: { title?: string; tags?: string; summary?: string; categoryId?: string },
    onProgress?: (percent: number) => void
  ): Promise<OperationResponse> =>
    new Promise((resolve, reject) => {
      const form = new FormData();
      form.append('file', file);
      if (opts.title) form.append('title', opts.title);
      if (opts.tags) form.append('tags', opts.tags);
      if (opts.summary) form.append('summary', opts.summary);
      if (opts.categoryId) form.append('category_id', opts.categoryId);

      const xhr = new XMLHttpRequest();
      xhr.open('PUT', '/api/archives/upload');
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}') as OperationResponse;
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed);
          } else {
            reject(new ApiError(xhr.status, parsed.error || t('upload.failedStatus', { status: xhr.status }), parsed));
          }
        } catch {
          reject(new ApiError(xhr.status, t('upload.failedStatus', { status: xhr.status })));
        }
      };
      xhr.onerror = () => reject(new ApiError(0, t('upload.networkError')));
      xhr.send(form);
    }),

  // Categories & Bookmarks
  getCategories: () => request<Category[]>('/api/categories'),

  createCategory: (body: { name: string; search?: string; pinned?: boolean }) =>
    request<OperationResponse>('/api/categories', { method: 'PUT', body: JSON.stringify(body) }),

  updateCategory: (id: string, body: { name?: string; search?: string; pinned?: boolean }) =>
    request<OperationResponse>(`/api/categories/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteCategory: (id: string) =>
    request<OperationResponse>(`/api/categories/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  addArchiveToCategory: (catId: string, archiveId: string) =>
    request<OperationResponse>(`/api/categories/${encodeURIComponent(catId)}/${encodeURIComponent(archiveId)}`, {
      method: 'PUT',
    }),

  removeArchiveFromCategory: (catId: string, archiveId: string) =>
    request<OperationResponse>(`/api/categories/${encodeURIComponent(catId)}/${encodeURIComponent(archiveId)}`, {
      method: 'DELETE',
    }),

  getBookmarkLink: () => request<BookmarkLinkResponse>('/api/categories/bookmark_link'),

  setBookmarkLink: (catId: string) =>
    request<OperationResponse>(`/api/categories/bookmark_link/${encodeURIComponent(catId)}`, { method: 'PUT' }),

  // Tankoubons
  getTankoubons: (page = 0) => request<TankoubonListResponse>(`/api/tankoubons?page=${page}`),

  getTankoubonFull: (id: string, page = 0) =>
    request<TankoubonFull>(`/api/tankoubons/${encodeURIComponent(id)}/full?page=${page}`),

  createTankoubon: (name: string) =>
    request<OperationResponse>('/api/tankoubons', { method: 'PUT', body: JSON.stringify({ name }) }),

  deleteTankoubon: (id: string) =>
    request<OperationResponse>(`/api/tankoubons/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  addArchiveToTankoubon: (tankId: string, archiveId: string) =>
    request<OperationResponse>(`/api/tankoubons/${encodeURIComponent(tankId)}/${encodeURIComponent(archiveId)}`, {
      method: 'PUT',
    }),

  removeArchiveFromTankoubon: (tankId: string, archiveId: string) =>
    request<OperationResponse>(`/api/tankoubons/${encodeURIComponent(tankId)}/${encodeURIComponent(archiveId)}`, {
      method: 'DELETE',
    }),

  // Tags
  getTagStats: (minweight = 1) => request<TagStat[]>(`/api/database/stats?minweight=${minweight}`),

  getTagPreviews: (tags: string[], limit = 12) =>
    request<TagPreviewsResponse>('/api/tags/previews', {
      method: 'POST',
      body: JSON.stringify({ tags, limit }),
    }),

  // Library Operations & Metadata Rules
  extractArchiveMetadata: (id: string, apply = false) =>
    request<MetadataExtractResponse>(
      `/api/archives/${encodeURIComponent(id)}/extract-metadata${apply ? '?apply=true' : ''}`,
      { method: 'POST' }
    ),

  scanLibrary: () => request<OperationResponse>('/api/library/scan', { method: 'POST' }),

  reapplyPathRules: () => request<OperationResponse>('/api/library/reapply-rules', { method: 'POST' }),

  regenThumbs: (force = false) =>
    request<OperationResponse>(`/api/regen_thumbs${force ? '?force=1' : ''}`, { method: 'POST' }),

  getMinionJob: (jobId: number) => request<MinionStatus>(`/api/jobs/${jobId}`),

  backupDownloadUrl: () => '/api/system/backup',
};
