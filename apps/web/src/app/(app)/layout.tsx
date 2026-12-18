import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { OnlineShell } from '@/components/OnlineShell';
import { obtenerSesion } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const sesion = await obtenerSesion();
  if (!sesion) redirect('/login');
  return <OnlineShell usuario={sesion.usuario}>{children}</OnlineShell>;
}
