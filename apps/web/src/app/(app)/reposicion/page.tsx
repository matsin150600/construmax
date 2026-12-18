import type { Metadata } from 'next';
import { ReposicionView } from '@/components/views/ReposicionView';

export const metadata: Metadata = { title: 'Reposición' };

export default function ReposicionPage() {
  return <ReposicionView />;
}
