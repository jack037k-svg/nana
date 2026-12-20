import type { components } from './generated/openapi';

// Domain types are derived from the generated OpenAPI 3.1 types (src/api/generated/openapi.d.ts).
// Huma emits slice fields as nullable in the schema; the server always returns arrays,
// so the frontend-facing types strip null from those fields.
type S = components['schemas'];

type ArchiveDTO = S['ArchiveDTO'];
export interface Archive extends Omit<ArchiveDTO, 'tags' | 'hiddenTags' | 'toc'> {
  tags: Tag[];
  /** Populated only on single-archive responses; empty in list responses. */
  hiddenTags?: Tag[];
  toc: TocEntry[];
}

export type Tag = S['Tag'];
export type TocEntry = S['TocEntry'];

export interface SearchResponse extends Omit<S['ArchiveListOutputBody'], 'items'> {
  items: Archive[];
}

export interface RandomResponse extends Omit<S['ArchiveRandomOutputBody'], 'items'> {
  items: Archive[];
}

export type PageItem = S['PageItemDTO'];

export interface FilesResponse extends Omit<S['PagesOutputBody'], 'pages'> {
  pages: PageItem[];
}

export interface TagStat extends Omit<S['TagStatDTO'], 'hidden'> {
  hidden?: boolean;
}

export interface TagPreviewEntry extends Omit<S['TagPreviewEntryDTO'], 'archives'> {
  archives: Archive[];
}

export interface TagPreviewsResponse extends Omit<S['TagPreviewsOutputBody'], 'previews'> {
  previews: Record<string, TagPreviewEntry>;
}

export type ServerInfo = S['ServerInfoDTO'];

export type MetadataExtractPreview = Omit<S['MetadataExtractDTO'], 'tags' | 'applied'> & {
  tags: Tag[];
  applied?: boolean;
};

export type JobStatus = Omit<S['JobDTO'], 'failures'> & {
  failures: JobFailureItem[];
};
export type JobTask = JobStatus['task'];
export type JobState = JobStatus['state'];
export type JobProgress = JobStatus['progress'];
export type JobFailureItem = S['JobFailureDTO'];

export interface JobsListResponse extends Omit<S['JobsListOutputBody'], 'items'> {
  items: JobStatus[];
}

export type SystemStatus = S['SystemStatusDTO'];

export type MissingArchive = S['MissingArchiveDTO'];

export interface MissingArchivesResponse extends Omit<S['MissingListOutputBody'], 'items'> {
  items: MissingArchive[];
}

export type CacheClearTarget = S['CacheClearInputBody']['target'];
export type CacheClearResult = S['CacheClearResultDTO'];

export type HomeShelfType = S['HomeShelfDTO']['type'];
export type HomeShelfSort =
  | 'random'
  | 'dateAdded'
  | 'lastRead'
  | 'favoritedAt'
  | 'title'
  | 'pageCount'
  | 'artist';

export interface HomeShelf extends Omit<S['HomeShelfDTO'], 'sort' | 'order'> {
  sort?: HomeShelfSort;
  order?: 'asc' | 'desc';
}

export interface HomePreferences extends Omit<S['HomePreferencesDTO'], 'shelves'> {
  shelves: HomeShelf[];
}

export interface HomePreferencesUpdateBody {
  showAllBooks: boolean;
  shelves: HomeShelf[];
}
