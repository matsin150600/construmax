import type { Metadata } from 'next';
import { AsistenteView } from '@/components/views/AsistenteView';

export const metadata: Metadata = { title: 'Asistente operativo' };

export default function AsistentePage() {
  return <AsistenteView />;
}
