import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DemoApp } from '@/components/demo/DemoApp';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Demostración sin conexión' };

/**
 * Ruta opcional de demostración (/demo). Se renderiza por completo en el
 * navegador con datos en memoria, sin llamadas a la API ni a la base de datos.
 * Se deshabilita con ENABLE_DEMO=false en producción.
 */
export default function DemoPage() {
  if (process.env.ENABLE_DEMO === 'false') notFound();
  return <DemoApp />;
}
