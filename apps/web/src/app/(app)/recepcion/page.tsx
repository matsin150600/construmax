import type { Metadata } from 'next';
import { RecepcionView } from '@/components/views/RecepcionView';

export const metadata: Metadata = { title: 'Recepciones' };

export default function RecepcionPage() {
  return <RecepcionView />;
}
