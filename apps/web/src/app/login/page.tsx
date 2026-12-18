import type { Metadata } from 'next';
import { LoginForm } from '@/components/login/LoginForm';

export const metadata: Metadata = { title: 'Iniciar sesión' };
export const dynamic = 'force-dynamic';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const params = await searchParams;
  const solicitado = typeof params.next === 'string' ? params.next : '/';
  const next = solicitado.startsWith('/') && !solicitado.startsWith('//') && !solicitado.startsWith('/login') ? solicitado : '/';
  const demoHabilitado = process.env.ENABLE_DEMO !== 'false';
  return <LoginForm next={next} demoHabilitado={demoHabilitado} />;
}
