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
  initializing?: boolean;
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
  namespace: string | null;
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
  server_tracks_progress: boolean | number;
  nofun_mode: boolean | number;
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

export interface MinionStatus {
  task: string;
  state: 'inactive' | 'active' | 'finished' | 'failed';
  notes?: Record<string, unknown> | null;
  error?: string | null;
}

export interface OperationResponse {
  operation?: string;
  success: number;
  error?: string;
  successMessage?: string;
  job?: number;
  id?: string;
  category_id?: string;
  tankoubon_id?: string;
}
