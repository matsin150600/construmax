'use client';

import { useState, type ReactNode } from 'react';
import { ETIQUETA_ROL, ROLES, puedeVerAuditoria, type Rol } from '@construmax/domain';
import { definicionVista, vistasPermitidas, type VistaId } from '@/lib/navegacion';
import { useApp } from './providers';
import { Icono, type IconoNombre } from './icons';
import { AuditDrawer } from './AuditDrawer';

const ICONO_POR_VISTA: Record<VistaId, IconoNombre> = {
  existencias: 'caja',
  recepcion: 'recepcion',
  reposicion: 'calculadora',
  asistente: 'chat',
  movimientos: 'lista',
  administracion: 'escudo',
};

const NOMBRE_DEMO: Record<Rol, string> = {
  ALMACEN: 'Carlos Mendoza',
  COMPRAS: 'Rosa Delgado',
  VENTAS: 'Diego Torres',
  AUDITORIA: 'Lucía Ríos',
  ADMIN: 'Patricia Vega',
};

interface Props {
  vista: VistaId;
  onNavegar: (vista: VistaId) => void;
  children: ReactNode;
}

export function AppShell({ vista, onNavegar, children }: Props) {
  const { usuario, modoDemo, demo, cerrarSesion } = useApp();
  const [colapsado, setColapsado] = useState(false);
  const [mobileAbierto, setMobileAbierto] = useState(false);
  const [auditoriaAbierta, setAuditoriaAbierta] = useState(false);

  const actual = definicionVista(vista);
  const permitidas = vistasPermitidas(usuario.rol);
  const iniciales = usuario.nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  const alternarMenu = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 820) {
      setMobileAbierto((v) => !v);
    } else {
      setColapsado((v) => !v);
    }
  };

  const navegar = (id: VistaId) => {
    setMobileAbierto(false);
    onNavegar(id);
  };

  const reiniciarDemo = () => {
    if (typeof window !== 'undefined' && !window.confirm('¿Restablecer los datos de ejemplo? Se perderán los cambios realizados en la demostración.')) {
      return;
    }
    demo?.reiniciar();
  };

  return (
    <div className="app-shell">
      <button
        type="button"
        className={`sidebar-backdrop ${mobileAbierto ? 'open' : ''}`}
        aria-label="Cerrar menú de navegación"
        onClick={() => setMobileAbierto(false)}
      />

      <aside className={`sidebar ${colapsado ? 'collapsed' : ''} ${mobileAbierto ? 'mobile-open' : ''}`}>
        <div>
          <div className="brand-box">
            <div className="brand-logo" aria-hidden="true">
              C
            </div>
            <div className="hide-when-collapsed">
              <div className="brand-title">CONSTRUMAX</div>
              <div className="brand-sub">{modoDemo ? 'Demostración sin conexión' : 'Gestión de inventario'}</div>
            </div>
          </div>

          <div className="role-box">
            {modoDemo && demo ? (
              <>
                <label className="role-label" htmlFor="demo-rol">
                  Rol de demostración
                </label>
                <select
                  id="demo-rol"
                  className="role-select"
                  value={demo.rol}
                  onChange={(e) => demo.cambiarRol(e.target.value as Rol)}
                  aria-label="Cambiar rol en la demostración"
                >
                  {ROLES.map((rol) => (
                    <option key={rol} value={rol}>
                      {ETIQUETA_ROL[rol]} · {NOMBRE_DEMO[rol]}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <div className="role-current">
                <span className="role-label">Sesión activa</span>
                <strong>{usuario.nombre}</strong>
                <span>{ETIQUETA_ROL[usuario.rol]}</span>
              </div>
            )}
          </div>

          <nav className="nav-menu" aria-label="Navegación principal">
            <div className="nav-group">Operación</div>
            {permitidas.map((v) => (
              <button
                key={v.id}
                type="button"
                className={`nav-btn ${vista === v.id ? 'active' : ''}`}
                onClick={() => navegar(v.id)}
                aria-current={vista === v.id ? 'page' : undefined}
                title={v.titulo}
              >
                <span className="nav-left">
                  <span className="nav-icon">
                    <Icono nombre={ICONO_POR_VISTA[v.id]} size={17} />
                  </span>
                  <span className="hide-when-collapsed">{v.titulo}</span>
                </span>
              </button>
            ))}
          </nav>
        </div>

        <div className="sidebar-footer">
          {modoDemo && demo ? (
            <>
              <label className="demo-toggle" title="La próxima recepción o salida se registrará, pero la interfaz simulará una pérdida de respuesta para probar la recuperación.">
                <input
                  type="checkbox"
                  checked={demo.simulacionPerdida}
                  onChange={demo.alternarSimulacionPerdida}
                />
                <span>Simular pérdida de respuesta en la próxima recepción o salida</span>
              </label>
              <button type="button" className="btn-side" onClick={reiniciarDemo}>
                <Icono nombre="refrescar" size={14} />
                <span className="demo-reset-text">Reiniciar datos de ejemplo</span>
              </button>
              <button type="button" className="btn-side" onClick={() => void cerrarSesion()}>
                <Icono nombre="salir" size={14} />
                <span className="demo-reset-text">Salir de la demostración</span>
              </button>
            </>
          ) : (
            <button type="button" className="btn-side" onClick={() => void cerrarSesion()}>
              <Icono nombre="salir" size={14} />
              <span className="hide-when-collapsed">Cerrar sesión</span>
            </button>
          )}
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="hamburger-btn" onClick={alternarMenu} aria-label="Abrir o cerrar menú de navegación">
              <Icono nombre="menu" size={18} />
            </button>
            <div style={{ minWidth: 0 }}>
              <div className="topbar-title">{actual.titulo}</div>
              <div className="topbar-sub">{actual.subtitulo}</div>
            </div>
          </div>
          <div className="topbar-right">
            <span className={`db-pill ${modoDemo ? 'demo' : ''}`}>
              <span className="db-dot" />
              {modoDemo ? 'Modo demostración · sin conexión' : 'Datos en línea'}
            </span>
            {puedeVerAuditoria(usuario.rol) ? (
              <button type="button" className="btn btn-sm btn-navy" onClick={() => setAuditoriaAbierta(true)}>
                <Icono nombre="escudo" size={14} />
                Auditoría
              </button>
            ) : null}
            <div className="user-chip" title={`${usuario.nombre} · ${usuario.email}`}>
              <span className="avatar" aria-hidden="true">
                {iniciales || 'CM'}
              </span>
              <span className="user-chip-text">
                <span className="user-chip-name">{usuario.nombre}</span>
                <br />
                <span className="user-chip-role">{ETIQUETA_ROL[usuario.rol]}</span>
              </span>
            </div>
          </div>
        </header>

        {modoDemo ? (
          <div className="demo-banner" role="note">
            <Icono nombre="info" size={14} />
            <span>
              Está explorando una copia local de ejemplo. Los cambios no se guardan en la base de datos y se pierden al recargar la página.
              Cambie el rol en el menú lateral para probar los permisos de cada perfil.
            </span>
          </div>
        ) : null}

        <main className="content-wrapper">
          <div key={vista} className="page-enter">
            {children}
          </div>
        </main>
      </div>

      {puedeVerAuditoria(usuario.rol) ? (
        <AuditDrawer abierto={auditoriaAbierta} onCerrar={() => setAuditoriaAbierta(false)} />
      ) : null}
    </div>
  );
}
