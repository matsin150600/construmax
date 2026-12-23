import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AdminView } from '@/components/views/AdminView';
import { obtenerSesion } from '@/lib/session';

export const metadata: Metadata = { title: 'Administración' };

export default async function AdministracionPage() {
  const sesion = await obtenerSesion();
  if (!sesion) redirect('/login');
  if (sesion.usuario.rol !== 'ADMIN') redirect('/');
  return <AdminView />;
}
