import { t } from '@/i18n';
import { client } from './generated/client.gen';
import * as sdk from './generated/sdk.gen';
import type { ListArchivesData } from './generated/types.gen';
import type {
  Archive,
  CacheClearResult,
  CacheClearTarget,
  FilesResponse,
  HomePreferences,
  HomePreferencesUpdateBody,
  JobStatus,
  JobsListResponse,
  MetadataExtractPreview,
  MissingArchivesResponse,
  RandomResponse,
  SearchResponse,
  ServerInfo,
  SystemStatus,
  TagPreviewsResponse,
  TagStat,
} from './types';

export class ApiError extends Error {
  status: number;
  code?: string;
  payload: unknown;
  constructor(status: number, message: string, payload?: unknown) {
    super(message);
    this.status = status;
    this.payload = payload;
    if (payload && typeof payload === 'object' && 'code' in payload) {
      const code = (payload as { code: unknown }).code;
      if (typeof code === 'string') this.code = code;
    }
  }
}

const V1 = '/api/v1';

client.setConfig({ baseUrl: V1 });

// Unwrap a @hey-api/client-fetch result: data on success (undefined for 204),
// ApiError carrying the RFC 9457 problem (detail + code) on failure.
async function call<T>(result: Promise<{ data?: unknown; error?: unknown; response?: Response }>): Promise<T> {
  const { data, error, response } = await result;
  if (!response) {
    if (error instanceof Error) throw error;
    throw new ApiError(0, t('api.errorStatus', { status: 0 }), error);
  }
  if (!response.ok) {
    const payload = error as { detail?: string } | undefined;
    throw new ApiError(response.status, payload?.detail ?? t('api.errorStatus', { status: response.status }), payload);
  }
  return (response.status === 204 ? undefined : data) as T;
}

export interface SearchParams {
  category?: string;
  filter?: string;
  start?: number;
  length?: number;
  sortby?: string;
  order?: 'asc' | 'desc';
  newonly?: boolean;
  favoriteonly?: boolean;
  untaggedonly?: boolean;
  hidecompleted?: boolean;
  includehiddentags?: boolean;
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

type ArchiveSort = NonNullable<NonNullable<ListArchivesData['query']>['sort']>;

// Internal UI sort names -> public v1 sort enum values.
function mapSort(sortby?: string): ArchiveSort {
  switch (sortby) {
    case 'lastread':
    case 'last_read':
      return 'lastRead';
    case 'date_added':
    case 'added_at':
      return 'dateAdded';
    case 'favorited':
    case 'favorited_at':
      return 'favoritedAt';
    case 'pages':
    case 'pagecount':
      return 'pageCount';
    case 'size':
      return 'size';
    case 'artist':
      return 'artist';
    default:
      return 'title';
  }
}

export const api = {
  getInfo: () => call<ServerInfo>(sdk.getServerInfo()),

  search: (params: SearchParams) =>
    call<SearchResponse>(
      sdk.listArchives({
        query: {
          category: params.category,
          filter: params.filter,
          offset: params.start ?? 0,
          limit: params.length ?? 0,
          sort: mapSort(params.sortby),
          order: params.order ?? 'asc',
          newOnly: params.newonly || undefined,
          favoriteOnly: params.favoriteonly || undefined,
          untaggedOnly: params.untaggedonly || undefined,
          hideCompleted: params.hidecompleted || undefined,
          includeHiddenTags: params.includehiddentags || undefined,
        },
      })
    ),

  searchRandom: (params: {
    category?: string;
    filter?: string;
    count?: number;
    newonly?: boolean;
    favoriteonly?: boolean;
    untaggedonly?: boolean;
    hidecompleted?: boolean;
    includehiddentags?: boolean;
  }) =>
    call<RandomResponse>(
      sdk.randomArchives({
        query: {
          category: params.category,
          filter: params.filter,
          count: params.count ?? 10,
          newOnly: params.newonly || undefined,
          favoriteOnly: params.favoriteonly || undefined,
          untaggedOnly: params.untaggedonly || undefined,
          hideCompleted: params.hidecompleted || undefined,
          includeHiddenTags: params.includehiddentags || undefined,
        },
      })
    ),

  // Archives
  getArchive: (id: string) => call<Archive>(sdk.getArchive({ path: { id } })),

  updateArchive: (id: string, body: { title?: string; tags?: string; summary?: string }) =>
    call<Archive>(
      sdk.updateArchive({
        path: { id },
        body: {
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.tags !== undefined
            ? { tags: body.tags === '' ? [] : body.tags.split(',').map((s) => s.trim()).filter(Boolean) }
            : {}),
          ...(body.summary !== undefined ? { summary: body.summary } : {}),
        },
      })
    ),

  deleteArchive: (id: string) => call<void>(sdk.deleteArchive({ path: { id } })),

  getArchiveFiles: (id: string, force = false) =>
    call<FilesResponse>(
      sdk.listArchivePages({ path: { id }, query: { force: force || undefined } })
    ),

  updateThumbnailPage: (id: string, page: number) =>
    call<{ archiveId: string; page: number }>(
      sdk.updateArchiveThumbnail({ path: { id }, body: { page } })
    ),

  updateProgress: (id: string, page: number) =>
    call<Archive>(sdk.updateArchive({ path: { id }, body: { progress: page } })),

  updateProgressKeepalive: (id: string, page: number) => {
    void fetch(`${V1}/archives/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ progress: page }),
      keepalive: true,
    }).catch(() => {});
  },

  setIsNew: (id: string, isNew: boolean) =>
    call<Archive>(sdk.updateArchive({ path: { id }, body: { isNew } })),

  setArchiveFavorite: (id: string, favorite: boolean) =>
    call<Archive>(sdk.updateArchive({ path: { id }, body: { isFavorite: favorite } })),

  thumbnailUrl: (id: string, opts?: { page?: number; noFallback?: boolean }) =>
    `${V1}/archives/${encodeURIComponent(id)}/thumbnail${buildQuery({
      page: opts?.page,
      noFallback: opts?.noFallback ? 'true' : undefined,
    })}`,

  downloadUrl: (id: string) => `${V1}/archives/${encodeURIComponent(id)}/download`,

  uploadArchive: (
    file: File,
    opts: { title?: string; tags?: string; summary?: string },
    onProgress?: (percent: number) => void,
    signal?: AbortSignal
  ): Promise<Archive> =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }

      const form = new FormData();
      form.append('file', file);
      if (opts.title) form.append('title', opts.title);
      if (opts.tags) form.append('tags', opts.tags);
      if (opts.summary) form.append('summary', opts.summary);

      const xhr = new XMLHttpRequest();
      const cleanup = () => {
        signal?.removeEventListener('abort', handleAbort);
      };
      const handleAbort = () => {
        xhr.abort();
      };

      xhr.open('POST', `${V1}/archives`);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      };
      xhr.onload = () => {
        cleanup();
        try {
          const parsed = JSON.parse(xhr.responseText || '{}') as Archive & { detail?: string };
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed);
          } else {
            reject(new ApiError(xhr.status, parsed.detail || t('upload.failedStatus', { status: xhr.status }), parsed));
          }
        } catch {
          reject(new ApiError(xhr.status, t('upload.failedStatus', { status: xhr.status })));
        }
      };
      xhr.onerror = () => {
        cleanup();
        reject(new ApiError(0, t('upload.networkError')));
      };
      xhr.onabort = () => {
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', handleAbort, { once: true });
      xhr.send(form);
    }),

  // Tags
  getTagStats: (minCount = 1, includeHiddenTags = false, category?: string) =>
    call<TagStat[]>(
      sdk.listTags({
        query: {
          minCount,
          category: category || undefined,
          includeHiddenTags: includeHiddenTags || undefined,
        },
      })
    ),

  getTagPreviews: (tags: string[], limit = 12, includeHiddenTags = false, category?: string) =>
    call<TagPreviewsResponse>(
      sdk.getTagPreviews({
        body: {
          tags,
          limit,
          category: category || undefined,
          includeHiddenTags: includeHiddenTags || undefined,
        },
      })
    ),

  updateTagVisibility: (body: {
    hidden: boolean;
    tags?: string[];
    namespace?: string;
    weightLt?: number;
    weightGte?: number;
  }) => call<{ updated: number }>(sdk.updateTagVisibility({ body })),

  mergeTags: (body: { sources: string[]; target: string }) =>
    call<{ updatedArchives: number; mergedTags: number }>(sdk.mergeTags({ body })),

  // Library Operations & Metadata Rules
  extractArchiveMetadata: (id: string, apply = false) =>
    call<MetadataExtractPreview>(
      sdk.extractArchiveMetadata({ path: { id }, body: { apply } })
    ),

  scanLibrary: () => call<JobStatus>(sdk.launchLibraryScan()),

  reapplyPathRules: () => call<JobStatus>(sdk.launchReapplyPathRules()),

  regenThumbs: (force = false) =>
    call<JobStatus>(sdk.launchRegenThumbs({ query: { force: force || undefined } })),

  listJobs: (limit = 20, offset = 0) =>
    call<JobsListResponse>(sdk.listJobs({ query: { limit, offset } })),

  cancelJob: (jobId: number) =>
    call<JobStatus>(sdk.cancelJob({ path: { jobId } })),

  getSystemStatus: () => call<SystemStatus>(sdk.getSystemStatus()),

  clearSystemCache: (target: CacheClearTarget) =>
    call<CacheClearResult>(sdk.clearSystemCache({ body: { target } })),

  getMissingArchives: () => call<MissingArchivesResponse>(sdk.listMissingArchives()),

  deleteMissingArchive: (id: string) =>
    call<void>(sdk.deleteMissingArchive({ path: { id } })),

  purgeMissingArchives: (opts: { all?: boolean; ids?: string[] }) =>
    call<{ purged: number }>(sdk.purgeMissingArchives({ body: opts })),

  getHomePreferences: () => call<HomePreferences>(sdk.getHomePreferences()),

  updateHomePreferences: (body: HomePreferencesUpdateBody) =>
    call<HomePreferences>(sdk.updateHomePreferences({ body })),

  backupDownloadUrl: () => `${V1}/system/backup`,
};
