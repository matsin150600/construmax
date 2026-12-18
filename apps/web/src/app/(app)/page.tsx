import type { Metadata } from 'next';
import { ExistenciasView } from '@/components/views/ExistenciasView';

export const metadata: Metadata = { title: 'Existencias y alertas' };

export default function ExistenciasPage() {
  return <ExistenciasView />;
}
