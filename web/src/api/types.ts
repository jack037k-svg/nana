export interface Tag {
  raw: string;
  namespace: string;
  text: string;
}

export interface TocEntry {
  name: string;
  page: number;
}

export interface Archive {
  id: string;
  isTankoubon: boolean;
  title: string;
  filename: string;
  tagsRaw: string;
  tags: Tag[];
  summary: string;
  isNew: boolean;
  extension: string;
  progress: number;
  pageCount: number;
  lastReadTime: number;
  size: number;
  toc: TocEntry[];
}

export interface SearchResponse {
  data: Archive[];
  recordsFiltered: number;
  recordsTotal: number;
}

export interface RandomResponse {
  data: Archive[];
  recordsTotal: number;
}

export interface PageItem {
  index: number;
  path: string;
  url: string;
}

export interface FilesResponse {
  job: number;
  pages: PageItem[];
}

export interface Category {
  id: string;
  name: string;
  pinned: boolean;
  search: string;
  dynamic: boolean;
  archives: string[];
}

export interface BookmarkLinkResponse {
  operation: string;
  success: number;
  category_id: string;
}

export interface Tankoubon {
  id: string;
  name: string;
  summary: string;
  tagsRaw: string;
  tags: Tag[];
  archives: string[];
  progress: number;
}

export interface TankoubonListResponse {
  result: Tankoubon[];
  total: number;
  filtered: number;
}

export interface TankoubonFull {
  id: string;
  name: string;
  summary: string;
  tagsRaw: string;
  tags: Tag[];
  archives: Archive[];
  progress: number;
  total: number;
  filtered: number;
}

export interface TagStat {
  namespace: string;
  text: string;
  weight: number;
}

export interface TagPreviewEntry {
  archives: Archive[];
  total: number;
}

export interface TagPreviewsResponse {
  previews: Record<string, TagPreviewEntry>;
}

export interface ServerInfo {
  name: string;
  motd: string;
  version: string;
  version_name: string;
  total_archives: number;
  total_pages_read: number;
  server_tracks_progress: boolean;
  nofun_mode: boolean;
  archives_per_page: number;
}

export interface MetadataExtractPreview {
  title: string;
  tagsRaw: string;
  tags: Tag[];
  relPath: string;
  new_tags?: string;
  matched: boolean;
}

export interface MetadataExtractResponse {
  operation: string;
  success: number;
  error?: string | null;
  data?: MetadataExtractPreview;
}

export type JobState = 'inactive' | 'active' | 'finished' | 'failed' | 'cancelled';

export type JobTask = 'library_scan' | 'reapply_path_rules' | 'regen_thumbs' | 'page_thumbs';

export interface JobFailureItem {
  id: string;
  title: string;
  path: string;
  page: number;
  error: string;
}

export interface JobNotes {
  phase?: 'walking' | 'scanning' | 'processing' | 'finalizing' | string;
  total_files?: number;
  skipped?: number;
  processed?: number;
  total?: number;
  missing?: number;
  errors?: number;
  failed?: number;
  failures?: JobFailureItem[];
  updated?: number;
  force?: boolean;
  [key: string]: unknown;
}

export interface JobStatus {
  id: number;
  task: JobTask | string;
  state: JobState;
  notes?: JobNotes | null;
  error?: string;
  created_at: number;
  updated_at: number;
}

export interface JobsListResponse {
  jobs: JobStatus[];
  success: number;
}

export interface SystemStatus {
  total_archives: number;
  missing_archives: number;
  total_pages_read: number;
  db_bytes: number;
  covers_count: number;
  covers_bytes: number;
  missing_covers_count: number;
  page_cache_count: number;
  page_cache_bytes: number;
  page_cache_limit_bytes: number;
  orphan_thumbs_count: number;
  orphan_thumbs_bytes: number;
  scanner_running: boolean;
  watch_fs: boolean;
  scan_interval_sec: number;
  rules_count: number;
}

export interface MissingArchive {
  id: string;
  title: string;
  relPath: string;
  fileSize: number;
  pageCount: number;
  missingSince: number;
  autoPurgeAt: number;
}

export interface MissingArchivesResponse {
  items: MissingArchive[];
  total: number;
  success: number;
}

export type CacheClearTarget = 'page_thumbs' | 'orphan_thumbs';

export interface CacheClearResult {
  target: CacheClearTarget;
  removed_files: number;
  freed_bytes: number;
  success: number;
}

export interface OperationResponse {
  operation?: string;
  success: number;
  error?: string;
  successMessage?: string;
  job?: number;
  already_running?: boolean;
  cancelling?: boolean;
  purged?: number;
  id?: string;
  category_id?: string;
  tankoubon_id?: string;
}
