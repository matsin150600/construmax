'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Rol, UsuarioSesion } from '@construmax/domain';
import { DemoClient } from '@/lib/demo-client';
import { USUARIOS_DEMO } from '@/lib/demo-seed';
import { puedeVerVista, type VistaId } from '@/lib/navegacion';
import { AppProvider } from '../providers';
import { AppShell } from '../AppShell';
import { ExistenciasView } from '../views/ExistenciasView';
import { RecepcionView } from '../views/RecepcionView';
import { ReposicionView } from '../views/ReposicionView';
import { AsistenteView } from '../views/AsistenteView';
import { MovimientosView } from '../views/MovimientosView';

function VistaDemo({ vista }: { vista: VistaId }) {
  switch (vista) {
    case 'existencias':
      return <ExistenciasView />;
    case 'recepcion':
      return <RecepcionView />;
    case 'reposicion':
      return <ReposicionView />;
    case 'asistente':
      return <AsistenteView />;
    case 'movimientos':
      return <MovimientosView />;
    default:
      return <ExistenciasView />;
  }
}

/**
 * Aplicación de demostración sin conexión. Usa un único DemoClient en memoria
 * (mismo contrato que el cliente HTTP), permite cambiar de rol y reiniciar los
 * datos de ejemplo sin recargar la página ni tocar la API o la base de datos.
 */
export function DemoApp() {
  const [cliente] = useState(() => new DemoClient());
  const [montado, setMontado] = useState(false);
  const [rol, setRol] = useState<Rol>('ALMACEN');
  const [vista, setVista] = useState<VistaId>('existencias');
  const [resetKey, setResetKey] = useState(0);

  useEffect(() => {
    setMontado(true);
  }, []);

  const usuario = useMemo<UsuarioSesion>(() => {
    const encontrado = USUARIOS_DEMO.find((u) => u.rol === rol) ?? USUARIOS_DEMO[0]!;
    return { id: encontrado.id, email: encontrado.email, nombre: encontrado.nombre, rol: encontrado.rol };
  }, [rol]);

  const cambiarRol = useCallback(
    (nuevo: Rol) => {
      cliente.cambiarRol(nuevo);
      setRol(nuevo);
      setVista((actual) => (puedeVerVista(nuevo, actual) ? actual : 'existencias'));
    },
    [cliente],
  );

  const reiniciar = useCallback(() => {
    cliente.reiniciar(rol);
    setResetKey((k) => k + 1);
  }, [cliente, rol]);

  const vistaEfectiva: VistaId = puedeVerVista(rol, vista) ? vista : 'existencias';

  if (!montado) {
    return (
      <div className="login-form-side" style={{ minHeight: '100vh' }}>
        <div className="login-card" style={{ textAlign: 'center' }}>
          <h2>CONSTRUMAX · Demostración</h2>
          <p className="sub" style={{ marginBottom: 0 }}>
            Preparando los datos de ejemplo…
          </p>
        </div>
      </div>
    );
  }

  return (
    <AppProvider
      key={`${rol}-${resetKey}`}
      cliente={cliente}
      usuario={usuario}
      modoDemo
      demo={{ rol, cambiarRol, reiniciar }}
    >
      <AppShell vista={vistaEfectiva} onNavegar={setVista}>
        <VistaDemo vista={vistaEfectiva} />
      </AppShell>
    </AppProvider>
  );
}
