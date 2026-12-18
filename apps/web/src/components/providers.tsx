'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Rol, UsuarioSesion } from '@construmax/domain';
import type { ConstrumaxClient } from '@/lib/api-client';
import { DemoClient } from '@/lib/demo-client';
import { Icono } from './icons';

/* ───────────────────────── Toasts ───────────────────────── */

type TipoToast = 'info' | 'ok' | 'warn' | 'err';

interface Toast {
  id: number;
  tipo: TipoToast;
  mensaje: string;
}

interface ToastContexto {
  info: (mensaje: string) => void;
  ok: (mensaje: string) => void;
  warn: (mensaje: string) => void;
  err: (mensaje: string) => void;
}

const ToastCtx = createContext<ToastContexto | null>(null);

export function useToast(): ToastContexto {
  const ctx = useContext(ToastCtx);
  if (!ctx) throw new Error('useToast debe usarse dentro de AppProvider');
  return ctx;
}

/* ───────────────────────── Aplicación ───────────────────────── */

export interface DemoContexto {
  rol: Rol;
  cambiarRol: (rol: Rol) => void;
  reiniciar: () => void;
  simulacionPerdida: boolean;
  alternarSimulacionPerdida: () => void;
}

interface AppContexto {
  cliente: ConstrumaxClient;
  usuario: UsuarioSesion;
  modoDemo: boolean;
  version: number;
  notificarCambio: () => void;
  cerrarSesion: () => Promise<void>;
  demo: DemoContexto | null;
}

const AppCtx = createContext<AppContexto | null>(null);

export function useApp(): AppContexto {
  const ctx = useContext(AppCtx);
  if (!ctx) throw new Error('useApp debe usarse dentro de AppProvider');
  return ctx;
}

export interface AppProviderProps {
  cliente: ConstrumaxClient;
  usuario: UsuarioSesion;
  modoDemo: boolean;
  cerrarSesion?: () => Promise<void>;
  demo?: {
    rol: Rol;
    cambiarRol: (rol: Rol) => void;
    reiniciar: () => void;
  } | null;
  children: ReactNode;
}

/**
 * Proveedor de estado de la interfaz: cliente de datos, sesión, versión de
 * datos (para refrescar vistas tras cada escritura), toasts y controles del
 * modo demostración.
 */
export function AppProvider({ cliente, usuario, modoDemo, cerrarSesion, demo, children }: AppProviderProps) {
  const [version, setVersion] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const siguienteId = useRef(1);

  const quitarToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const agregarToast = useCallback(
    (tipo: TipoToast, mensaje: string) => {
      const id = siguienteId.current++;
      setToasts((prev) => [...prev.slice(-3), { id, tipo, mensaje }]);
      window.setTimeout(() => quitarToast(id), tipo === 'err' ? 7000 : 4800);
    },
    [quitarToast],
  );

  const toast = useMemo<ToastContexto>(
    () => ({
      info: (m) => agregarToast('info', m),
      ok: (m) => agregarToast('ok', m),
      warn: (m) => agregarToast('warn', m),
      err: (m) => agregarToast('err', m),
    }),
    [agregarToast],
  );

  const notificarCambio = useCallback(() => setVersion((v) => v + 1), []);

  const salir = useCallback(async () => {
    if (cerrarSesion) {
      await cerrarSesion();
      return;
    }
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      window.location.assign('/login');
    }
  }, [cerrarSesion]);

  const demoCtx = useMemo<DemoContexto | null>(() => {
    if (!modoDemo || !demo) return null;
    const esDemo = cliente instanceof DemoClient;
    return {
      rol: demo.rol,
      cambiarRol: demo.cambiarRol,
      reiniciar: demo.reiniciar,
      simulacionPerdida: esDemo ? cliente.simulacionPerdida : false,
      alternarSimulacionPerdida: () => {
        if (esDemo) {
          cliente.establecerSimulacionPerdida(!cliente.simulacionPerdida);
          setVersion((v) => v + 1);
        }
      },
    };
  }, [modoDemo, demo, cliente]);

  const valor = useMemo<AppContexto>(
    () => ({
      cliente,
      usuario,
      modoDemo,
      version,
      notificarCambio,
      cerrarSesion: salir,
      demo: demoCtx,
    }),
    [cliente, usuario, modoDemo, version, notificarCambio, salir, demoCtx],
  );

  return (
    <AppCtx.Provider value={valor}>
      <ToastCtx.Provider value={toast}>
        {children}
        <div className="toast-wrap" aria-live="polite" aria-atomic="false">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.tipo}`} role="status">
              <span>{t.mensaje}</span>
              <button type="button" aria-label="Cerrar notificación" onClick={() => quitarToast(t.id)}>
                <Icono nombre="equis" size={14} />
              </button>
            </div>
          ))}
        </div>
      </ToastCtx.Provider>
    </AppCtx.Provider>
  );
}

/** Evita que el foco o el scroll queden atrapados al cerrar un modal. */
export function useBloqueoScroll(activo: boolean) {
  useEffect(() => {
    if (!activo) return;
    const previo = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previo;
    };
  }, [activo]);
}
