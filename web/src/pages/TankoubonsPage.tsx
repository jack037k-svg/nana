import { useParams } from 'react-router';
import { TankoubonDetailView } from '@/features/tankoubons/TankoubonDetailView';
import { TankoubonListView } from '@/features/tankoubons/TankoubonListView';

export function TankoubonsPage() {
  const { tankId } = useParams();
  return tankId ? <TankoubonDetailView tankId={tankId} /> : <TankoubonListView />;
}
