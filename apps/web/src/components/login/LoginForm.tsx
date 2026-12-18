'use client';

import { useState, type FormEvent } from 'react';
import { ETIQUETA_ROL } from '@construmax/domain';
import { CREDENCIALES_DEMO } from '@/lib/demo-seed';
import { Icono } from '../icons';

interface Props {
  next: string;
  demoHabilitado: boolean;
}

const FEATURES: Array<{ icono: 'caja' | 'recepcion' | 'calculadora' | 'escudo'; texto: string }> = [
  { icono: 'caja', texto: 'Existencias con saldo lógico, revisión física y disponible real para venta.' },
  { icono: 'recepcion', texto: 'Recepciones parciales idempotentes que actualizan saldo, orden y alertas en una sola operación.' },
  { icono: 'calculadora', texto: 'Reposición calculada por producto con datos registrados, sin estimaciones.' },
  { icono: 'escudo', texto: 'Kardex append-only, ajustes auditados y permisos por rol.' },
];

export function LoginForm({ next, demoHabilitado }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const iniciarSesion = async (correo: string, clave: string) => {
    setError(null);
    if (!correo.trim() || !clave) {
      setError('Ingrese su correo electrónico y su contraseña.');
      return;
    }
    setEnviando(true);
    try {
      let respuesta: Response;
      try {
        respuesta = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ email: correo.trim(), password: clave }),
        });
      } catch {
        setError('No se pudo contactar con el servicio de CONSTRUMAX. Verifique su conexión e intente nuevamente.');
        return;
      }
      const datos = (await respuesta.json().catch(() => null)) as
        | { error?: { mensaje?: string; detalles?: Array<{ mensaje?: string }> } }
        | null;
      if (!respuesta.ok) {
        const detalle = Array.isArray(datos?.error?.detalles) ? datos?.error.detalles[0]?.mensaje : undefined;
        setError(
          detalle ??
            datos?.error?.mensaje ??
            (respuesta.status === 429
              ? 'Demasiados intentos de inicio de sesión. Espere unos minutos antes de volver a intentar.'
              : 'No se pudo iniciar sesión. Verifique sus credenciales.'),
        );
        return;
      }
      window.location.assign(next || '/');
    } finally {
      setEnviando(false);
    }
  };

  const enviar = (evento: FormEvent) => {
    evento.preventDefault();
    void iniciarSesion(email, password);
  };

  return (
    <div className="login-page">
      <section className="login-panel" aria-label="Presentación de CONSTRUMAX">
        <div>
          <div className="login-brand">
            <div className="brand-logo" aria-hidden="true">
              C
            </div>
            <div>
              <div className="brand-title">CONSTRUMAX</div>
              <div className="brand-sub">Distribución de materiales de construcción</div>
            </div>
          </div>

          <div style={{ marginTop: 42 }}>
            <h1>
              Inventario confiable para <span>decidir y despachar</span> sin errores.
            </h1>
            <p className="login-lead">
              Una sola plataforma para el almacén, compras, ventas y administración: saldos claros, recepciones parciales seguras y reposición
              calculada con datos reales.
            </p>
          </div>
        </div>

        <div className="login-features">
          {FEATURES.map((f) => (
            <div className="login-feature" key={f.texto}>
              <span className="login-feature-icon">
                <Icono nombre={f.icono} size={14} />
              </span>
              <span>{f.texto}</span>
            </div>
          ))}
        </div>

        <div className="login-foot">Acceso restringido al personal autorizado de CONSTRUMAX · Bodega Central</div>
      </section>

      <section className="login-form-side">
        <div className="login-card">
          <h2>Iniciar sesión</h2>
          <p className="sub">Ingrese con su cuenta corporativa para acceder a la operación de inventario.</p>

          <form className="login-form" onSubmit={enviar} noValidate>
            <div className="form-group">
              <label className="form-label" htmlFor="login-email">
                Correo electrónico
              </label>
              <input
                id="login-email"
                className="form-control"
                type="email"
                autoComplete="username"
                placeholder="nombre@construmax.pe"
                value={email}
                disabled={enviando}
                autoFocus
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError(null);
                }}
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="login-password">
                Contraseña
              </label>
              <input
                id="login-password"
                className="form-control"
                type="password"
                autoComplete="current-password"
                placeholder="Ingrese su contraseña"
                value={password}
                disabled={enviando}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError(null);
                }}
              />
            </div>

            {error ? (
              <div className="login-error" role="alert">
                {error}
              </div>
            ) : null}

            <button type="submit" className="btn btn-primary btn-block" disabled={enviando}>
              {enviando ? 'Ingresando…' : 'Ingresar'}
            </button>
          </form>

          {demoHabilitado ? (
            <>
              <div className="login-divider">Cuentas de ejemplo</div>
              <div className="demo-accounts">
                {CREDENCIALES_DEMO.map((c) => (
                  <button
                    key={c.rol}
                    type="button"
                    className="demo-account"
                    disabled={enviando}
                    title={`Ingresar como ${ETIQUETA_ROL[c.rol]}`}
                    onClick={() => {
                      setEmail(c.email);
                      setPassword(c.password);
                      void iniciarSesion(c.email, c.password);
                    }}
                  >
                    <strong>{ETIQUETA_ROL[c.rol]}</strong>
                    <span>{c.email}</span>
                    <span>{c.password}</span>
                  </button>
                ))}
              </div>
            </>
          ) : null}

          <div className="login-links">
            {demoHabilitado ? (
              <a className="link-demo" href="/demo">
                Explorar demostración sin conexión →
              </a>
            ) : (
              <span className="muted">¿Olvidó su contraseña? Contacte al Supervisor de Administración.</span>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
