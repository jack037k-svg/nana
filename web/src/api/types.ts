import type {
  ArchiveDto,
  ArchiveListOutputBody,
  ArchiveRandomOutputBody,
  CacheClearInputBody,
  CacheClearResultDto,
  HomePreferencesDto,
  HomeShelfDto,
  JobDto,
  JobFailureDto,
  JobsListOutputBody,
  MetadataExtractDto,
  MissingArchiveDto,
  MissingListOutputBody,
  PageItemDto,
  PagesOutputBody,
  ServerInfoDto,
  SystemStatusDto,
  Tag as GeneratedTag,
  TagPreviewEntryDto,
  TagPreviewsOutputBody,
  TagStatDto,
  TocEntry as GeneratedTocEntry,
} from './generated/types.gen';

// Domain types are derived from the generated OpenAPI 3.1 types (src/api/generated/types.gen.ts).
export interface Archive extends Omit<ArchiveDto, 'tags' | 'hiddenTags' | 'toc'> {
  tags: Tag[];
  /** Populated only on single-archive responses; empty in list responses. */
  hiddenTags?: Tag[];
  toc: TocEntry[];
}

export type Tag = GeneratedTag;
export type TocEntry = GeneratedTocEntry;

export interface SearchResponse extends Omit<ArchiveListOutputBody, 'items'> {
  items: Archive[];
}

export interface RandomResponse extends Omit<ArchiveRandomOutputBody, 'items'> {
  items: Archive[];
}

export type PageItem = PageItemDto;

export interface FilesResponse extends Omit<PagesOutputBody, 'pages'> {
  pages: PageItem[];
}

export interface TagStat extends Omit<TagStatDto, 'hidden'> {
  hidden?: boolean;
}

export interface TagPreviewEntry extends Omit<TagPreviewEntryDto, 'archives'> {
  archives: Archive[];
}

export interface TagPreviewsResponse extends Omit<TagPreviewsOutputBody, 'previews'> {
  previews: Record<string, TagPreviewEntry>;
}

export type ServerInfo = ServerInfoDto;

export type MetadataExtractPreview = Omit<MetadataExtractDto, 'tags' | 'applied'> & {
  tags: Tag[];
  applied?: boolean;
};

export type JobStatus = Omit<JobDto, 'failures'> & {
  failures: JobFailureItem[];
};
export type JobTask = JobStatus['task'];
export type JobState = JobStatus['state'];
export type JobProgress = JobStatus['progress'];
export type JobFailureItem = JobFailureDto;

export interface JobsListResponse extends Omit<JobsListOutputBody, 'items'> {
  items: JobStatus[];
}

export type SystemStatus = SystemStatusDto;

export type MissingArchive = MissingArchiveDto;

export interface MissingArchivesResponse extends Omit<MissingListOutputBody, 'items'> {
  items: MissingArchive[];
}

export type CacheClearTarget = CacheClearInputBody['target'];
export type CacheClearResult = CacheClearResultDto;

export type HomeShelfType = HomeShelfDto['type'];
export type HomeShelfSort =
  | 'random'
  | 'dateAdded'
  | 'lastRead'
  | 'favoritedAt'
  | 'title'
  | 'pageCount'
  | 'artist';

export interface HomeShelf extends Omit<HomeShelfDto, 'sort' | 'order'> {
  sort?: HomeShelfSort;
  order?: 'asc' | 'desc';
}

export interface HomePreferences extends Omit<HomePreferencesDto, 'shelves'> {
  shelves: HomeShelf[];
}

export interface HomePreferencesUpdateBody {
  showAllBooks: boolean;
  shelves: HomeShelf[];
}
