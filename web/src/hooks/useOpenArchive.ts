import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import type { Archive } from '@/api/types';
import {
  setReadingQueueFromArchives,
  type ReadingQueueContinuation,
} from '@/stores/readingQueue';

export function useOpenArchive() {
  const navigate = useNavigate();

  return useCallback(
    (
      archive: Pick<Archive, 'id' | 'isTankoubon'>,
      queueSource?: Archive[],
      continuation?: ReadingQueueContinuation
    ) => {
      if (archive.isTankoubon) {
        navigate(`/tankoubons/${encodeURIComponent(archive.id)}`);
        return;
      }
      if (queueSource) {
        setReadingQueueFromArchives(queueSource, archive.id, continuation);
      }
      navigate(`/read/${encodeURIComponent(archive.id)}`);
    },
    [navigate]
  );
}
