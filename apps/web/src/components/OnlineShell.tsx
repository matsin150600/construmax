'use client';

import { useCallback, useMemo, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { UsuarioSesion } from '@construmax/domain';
import { HttpConstrumaxClient } from '@/lib/api-client';
import { definicionVista, vistaDesdeRuta, type VistaId } from '@/lib/navegacion';
import { AppProvider } from './providers';
import { AppShell } from './AppShell';

interface Props {
  usuario: UsuarioSesion;
  children: ReactNode;
}

/**
 * Contenedor cliente de la aplicación en línea. El cliente HTTP habla
 * únicamente con el proxy autenticado (/api/proxy), que reenvía la cookie
 * httpOnly como Bearer hacia la API.
 */
export function OnlineShell({ usuario, children }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const cliente = useMemo(() => new HttpConstrumaxClient(), []);
  const vista = vistaDesdeRuta(pathname ?? '/');

  const navegar = useCallback(
    (id: VistaId) => {
      const ruta = definicionVista(id).ruta;
      if (ruta !== pathname) router.push(ruta);
    },
    [router, pathname],
  );

  return (
    <AppProvider cliente={cliente} usuario={usuario} modoDemo={false}>
      <AppShell vista={vista} onNavegar={navegar}>
        {children}
      </AppShell>
    </AppProvider>
  );
}
