'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ETIQUETA_DECISION,
  ETIQUETA_ESTADO_DISCREPANCIA,
  ETIQUETA_EVENTO_AUDITORIA,
  ETIQUETA_ROL,
  ETIQUETA_TIPO_MOVIMIENTO,
  formatearCantidad,
  formatearFechaHora,
  type AjusteAuditoria,
  type DecisionDiscrepancia,
  type Discrepancia,
  type EventoAuditoria,
} from '@construmax/domain';
import { mensajeDeError, type ConstrumaxClient } from '@/lib/api-client';
import { Icono } from './icons';
import { useApp, useBloqueoScroll, useToast } from './providers';
import { Modal } from './Modal';

type Pestana = 'revisiones' | 'trazabilidad' | 'ajustes';

interface Props {
  abierto: boolean;
  onCerrar: () => void;
}

/** Cajón de auditoría: solo visible y accesible para el rol Supervisor de Administración. */
export function AuditDrawer({ abierto, onCerrar }: Props) {
  const { cliente, version, notificarCambio, usuario } = useApp();
  const toast = useToast();
  const [montado, setMontado] = useState(false);
  const [pestana, setPestana] = useState<Pestana>('revisiones');
  const [cargando, setCargando] = useState(false);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [revisiones, setRevisiones] = useState<Discrepancia[]>([]);
  const [eventos, setEventos] = useState<EventoAuditoria[]>([]);
  const [ajustes, setAjustes] = useState<AjusteAuditoria[]>([]);
  const [filtroResultado, setFiltroResultado] = useState('');
  const [filtroTipo, setFiltroTipo] = useState('');

  useBloqueoScroll(abierto && montado);

  useEffect(() => {
    setMontado(true);
  }, []);

  useEffect(() => {
    if (!abierto) return;
    const alPresionar = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') onCerrar();
    };
    window.addEventListener('keydown', alPresionar);
    return () => window.removeEventListener('keydown', alPresionar);
  }, [abierto, onCerrar]);

  const cargar = useCallback(async () => {
    setCargando(true);
    setErrorCarga(null);
    try {
      const [rev, ev, aj] = await Promise.all([
        cliente.listarDiscrepancias(),
        cliente.listarEventos({ limite: 200 }),
        cliente.listarAjustes(200),
      ]);
      setRevisiones(rev);
      setEventos(ev);
      setAjustes(aj);
    } catch (error) {
      setErrorCarga(mensajeDeError(error));
    } finally {
      setCargando(false);
    }
  }, [cliente]);

  useEffect(() => {
    if (abierto) void cargar();
  }, [abierto, version, cargar]);

  const tiposEvento = useMemo(() => Array.from(new Set(eventos.map((e) => e.tipo))).sort(), [eventos]);
  const eventosFiltrados = useMemo(
    () =>
      eventos.filter(
        (e) =>
          (!filtroResultado || e.resultado === filtroResultado) && (!filtroTipo || e.tipo === filtroTipo),
      ),
    [eventos, filtroResultado, filtroTipo],
  );

  const abiertas = revisiones.filter((r) => r.estado === 'EN_REVISION').length;

  const alResolver = useCallback(async () => {
    toast.ok('La revisión física fue resuelta y el cambio quedó registrado en la auditoría.');
    notificarCambio();
    await cargar();
  }, [toast, notificarCambio, cargar]);

  // Solo se muestra cuando el rol autorizado lo abre; al cerrarlo se desmonta el portal
  // (el componente sigue montado para conservar los datos ya cargados hasta la próxima apertura).
  if (!montado || !abierto) return null;

  return createPortal(
    <div
      className="drawer-backdrop"
      onMouseDown={(evento) => {
        if (evento.target === evento.currentTarget) onCerrar();
      }}
    >
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Auditoría e historial">
        <div className="drawer-head">
          <div>
            <h2>
              <Icono nombre="escudo" size={18} />
              Auditoría e historial
            </h2>
            <p>
              Acceso restringido · {usuario.nombre} · {ETIQUETA_ROL[usuario.rol]}
            </p>
          </div>
          <button type="button" className="icon-close" onClick={onCerrar} aria-label="Cerrar auditoría">
            <Icono nombre="equis" size={16} />
          </button>
        </div>

        <div className="drawer-tabs" role="tablist" aria-label="Secciones de auditoría">
          <button
            type="button"
            role="tab"
            aria-selected={pestana === 'revisiones'}
            className={`drawer-tab ${pestana === 'revisiones' ? 'active' : ''}`}
            onClick={() => setPestana('revisiones')}
          >
            Revisiones físicas{abiertas > 0 ? ` (${abiertas})` : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={pestana === 'trazabilidad'}
            className={`drawer-tab ${pestana === 'trazabilidad' ? 'active' : ''}`}
            onClick={() => setPestana('trazabilidad')}
          >
            Trazabilidad de eventos
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={pestana === 'ajustes'}
            className={`drawer-tab ${pestana === 'ajustes' ? 'active' : ''}`}
            onClick={() => setPestana('ajustes')}
          >
            Historial de ajustes
          </button>
        </div>

        <div className="drawer-body">
          {errorCarga ? (
            <div className="alert-box alert-err">
              <strong>No se pudo cargar la auditoría.</strong> {errorCarga}
              <div style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-sm" onClick={() => void cargar()}>
                  <Icono nombre="refrescar" size={13} /> Reintentar
                </button>
              </div>
            </div>
          ) : null}

          {cargando && revisiones.length === 0 && eventos.length === 0 && ajustes.length === 0 && !errorCarga ? (
            <div className="drawer-card">
              <div className="skeleton" style={{ width: '45%' }} />
              <div className="skeleton" style={{ width: '85%' }} />
              <div className="skeleton" style={{ width: '70%' }} />
            </div>
          ) : null}

          {pestana === 'revisiones' && !errorCarga ? (
            <div>
              {!cargando && revisiones.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-icon">
                    <Icono nombre="check" size={20} />
                  </div>
                  <h3>Sin revisiones físicas registradas</h3>
                  <p>Cuando un conteo físico difiera del saldo del sistema, la revisión aparecerá aquí para su resolución.</p>
                </div>
              ) : null}
              {revisiones.map((disc) => (
                <TarjetaRevision key={disc.id} disc={disc} cliente={cliente} onResuelta={alResolver} />
              ))}
            </div>
          ) : null}

          {pestana === 'trazabilidad' && !errorCarga ? (
            <div>
              <div className="toolbar">
                <div className="form-group">
                  <label className="form-label" htmlFor="audit-resultado">
                    Resultado
                  </label>
                  <select
                    id="audit-resultado"
                    className="form-control"
                    value={filtroResultado}
                    onChange={(e) => setFiltroResultado(e.target.value)}
                  >
                    <option value="">Todos</option>
                    <option value="OK">Operaciones válidas</option>
                    <option value="RECHAZADO">Operaciones rechazadas</option>
                  </select>
                </div>
                <div className="form-group" style={{ flex: 1 }}>
                  <label className="form-label" htmlFor="audit-tipo">
                    Tipo de evento
                  </label>
                  <select
                    id="audit-tipo"
                    className="form-control"
                    value={filtroTipo}
                    onChange={(e) => setFiltroTipo(e.target.value)}
                  >
                    <option value="">Todos los tipos</option>
                    {tiposEvento.map((tipo) => (
                      <option key={tipo} value={tipo}>
                        {ETIQUETA_EVENTO_AUDITORIA[tipo] ?? tipo}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {eventosFiltrados.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-icon">
                    <Icono nombre="lista" size={20} />
                  </div>
                  <h3>Sin eventos para los filtros elegidos</h3>
                  <p>Ajuste el resultado o el tipo de evento para ver otros registros de la bitácora.</p>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setFiltroResultado('');
                      setFiltroTipo('');
                    }}
                  >
                    Limpiar filtros
                  </button>
                </div>
              ) : (
                eventosFiltrados.map((evento) => (
                  <div key={evento.id} className={`timeline-item ${evento.resultado === 'RECHAZADO' ? 'rejected' : ''}`}>
                    <div className="timeline-top">
                      <span className="timeline-type">{ETIQUETA_EVENTO_AUDITORIA[evento.tipo] ?? evento.tipo}</span>
                      <span className={`badge ${evento.resultado === 'OK' ? 'badge-ok' : 'badge-err'}`}>
                        {evento.resultado === 'OK' ? 'Válida' : 'Rechazada'}
                      </span>
                    </div>
                    <div className="timeline-summary">{evento.resumen}</div>
                    <div className="timeline-meta">
                      <span className="mono">{formatearFechaHora(evento.fecha)}</span>
                      <span>{evento.actor ? `${evento.actor}${evento.rol ? ` · ${ETIQUETA_ROL[evento.rol]}` : ''}` : 'Sistema'}</span>
                      <span className="mono">{evento.entidadId}</span>
                      {evento.idMov ? <span className="mono">Movimiento {evento.idMov}</span> : null}
                      {evento.codigoError ? <span>Código: {evento.codigoError}</span> : null}
                    </div>
                    {evento.detalle ? (
                      <details className="detail-json">
                        <summary>Ver detalle del evento</summary>
                        <pre>{JSON.stringify(evento.detalle, null, 2)}</pre>
                      </details>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          ) : null}

          {pestana === 'ajustes' && !errorCarga ? (
            <div>
              {ajustes.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-icon">
                    <Icono nombre="documento" size={20} />
                  </div>
                  <h3>Aún no se han registrado ajustes de inventario</h3>
                  <p>Los ajustes se crean únicamente al resolver una revisión física con la decisión de ajustar el saldo al conteo.</p>
                </div>
              ) : (
                <div className="drawer-card" style={{ padding: 0 }}>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Movimiento</th>
                          <th>Producto</th>
                          <th>Tipo</th>
                          <th className="text-right">Cantidad</th>
                          <th className="text-right">Saldo</th>
                          <th>Motivo</th>
                          <th>Registrado por</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ajustes.map((a) => (
                          <tr key={a.idMov}>
                            <td>
                              <div className="mono" style={{ fontWeight: 700 }}>
                                {a.idMov.length > 18 ? `${a.idMov.slice(0, 18)}…` : a.idMov}
                              </div>
                              <div className="cell-sub">{formatearFechaHora(a.fecha)}</div>
                            </td>
                            <td>
                              <div className="cell-main">{a.sku}</div>
                              <div className="cell-sub">{a.producto}</div>
                            </td>
                            <td>{ETIQUETA_TIPO_MOVIMIENTO[a.tipo]}</td>
                            <td className={`text-right cell-num ${a.cantidad >= 0 ? 'pos' : 'neg'}`}>
                              {a.cantidad > 0 ? '+' : ''}
                              {formatearCantidad(a.cantidad)} {a.unidad}
                            </td>
                            <td className="text-right cell-num">
                              {formatearCantidad(a.saldoAnterior)} → {formatearCantidad(a.saldoPosterior)}
                            </td>
                            <td>
                              {a.motivo ?? '—'}
                              {a.idDiscrepancia ? <div className="cell-sub">Revisión n.º {a.idDiscrepancia}</div> : null}
                            </td>
                            <td>{a.registradoPor}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </aside>
    </div>,
    document.body,
  );
}

interface TarjetaRevisionProps {
  disc: Discrepancia;
  cliente: ConstrumaxClient;
  onResuelta: () => Promise<void>;
}

function TarjetaRevision({ disc, cliente, onResuelta }: TarjetaRevisionProps) {
  const toast = useToast();
  const [decision, setDecision] = useState<DecisionDiscrepancia>('AJUSTAR');
  const [observacion, setObservacion] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState(false);

  const abierta = disc.estado === 'EN_REVISION';
  const saldoProyectado = decision === 'AJUSTAR' ? disc.saldoLogicoActual + disc.diferencia : disc.saldoLogicoActual;

  const resolver = async () => {
    setError(null);
    if (observacion.trim().length < 5) {
      setError('La observación debe tener al menos 5 caracteres.');
      return;
    }
    setEnviando(true);
    try {
      await cliente.resolverDiscrepancia(disc.id, { decision, observacion: observacion.trim() });
      setConfirmar(false);
      await onResuelta();
    } catch (e) {
      setError(mensajeDeError(e));
      toast.err(mensajeDeError(e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="drawer-card">
      <div className="drawer-card-head">
        <div>
          <div className="cell-main" style={{ fontSize: 14 }}>
            {disc.sku} · {disc.producto}
          </div>
          <div className="cell-sub">
            Revisión n.º {disc.id} · {disc.ubicacion} · detectada por {disc.detectadaPor} el {formatearFechaHora(disc.detectadaEn)}
          </div>
        </div>
        <span className={`badge ${abierta ? 'badge-warn' : 'badge-ok'}`}>{ETIQUETA_ESTADO_DISCREPANCIA[disc.estado]}</span>
      </div>

      <div className="mini-grid">
        <div className="mini-stat">
          <span>Saldo del sistema</span>
          <strong>{formatearCantidad(disc.cantidadLogica)}</strong>
        </div>
        <div className="mini-stat">
          <span>Conteo físico</span>
          <strong>{formatearCantidad(disc.cantidadFisica)}</strong>
        </div>
        <div className="mini-stat">
          <span>Diferencia</span>
          <strong style={{ color: disc.diferencia < 0 ? 'var(--red-700)' : 'var(--emerald-700)' }}>
            {disc.diferencia > 0 ? '+' : ''}
            {formatearCantidad(disc.diferencia)}
          </strong>
        </div>
        <div className="mini-stat">
          <span>En revisión</span>
          <strong>{formatearCantidad(disc.cantidadEnRevision)}</strong>
        </div>
      </div>

      <div className="info-panel" style={{ marginBottom: 10 }}>
        <strong>Motivo del conteo:</strong> {disc.motivo ?? 'No indicado'}.
        <br />
        <strong>Situación actual:</strong> saldo lógico {formatearCantidad(disc.saldoLogicoActual)} {disc.unidad}, en revisión física{' '}
        {formatearCantidad(disc.enRevisionActual)} {disc.unidad}, disponible para venta{' '}
        {formatearCantidad(disc.disponibleVentaActual)} {disc.unidad}.
      </div>

      {abierta ? (
        <div className="stack">
          <div className="form-group">
            <span className="form-label">Decisión del Supervisor de Administración</span>
            <div className="choice-grid">
              {(['AJUSTAR', 'MANTENER'] as DecisionDiscrepancia[]).map((opcion) => (
                <label key={opcion} className={`choice-card ${decision === opcion ? 'selected' : ''}`}>
                  <input
                    type="radio"
                    name={`decision-revision-${disc.id}`}
                    value={opcion}
                    checked={decision === opcion}
                    onChange={() => {
                      setDecision(opcion);
                      setError(null);
                    }}
                  />
                  <span>
                    <strong>{ETIQUETA_DECISION[opcion]}</strong>
                    <span>
                      {opcion === 'AJUSTAR'
                        ? 'Genera un movimiento de ajuste en el kardex por la diferencia y libera las unidades en revisión.'
                        : 'No modifica el saldo lógico; solo libera las unidades en revisión física.'}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <span className="form-hint">
              Saldo lógico resultante: <strong>{formatearCantidad(saldoProyectado)} {disc.unidad}</strong> · unidades en revisión tras
              resolver: <strong>{formatearCantidad(Math.max(0, disc.enRevisionActual - disc.cantidadEnRevision))} {disc.unidad}</strong>
            </span>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor={`obs-revision-${disc.id}`}>
              Observación de la resolución
            </label>
            <textarea
              id={`obs-revision-${disc.id}`}
              className="form-control"
              placeholder="Explique brevemente la decisión tomada (mínimo 5 caracteres)."
              maxLength={500}
              value={observacion}
              onChange={(e) => {
                setObservacion(e.target.value);
                setError(null);
              }}
            />
            <span className="form-hint">{observacion.trim().length}/500 caracteres · mínimo 5</span>
          </div>

          {error ? (
            <div className="alert-box alert-err" style={{ marginBottom: 0 }} role="alert">
              {error}
            </div>
          ) : null}

          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-primary" disabled={enviando} onClick={() => setConfirmar(true)}>
              <Icono nombre="escudo" size={14} />
              {enviando ? 'Resolviendo…' : 'Resolver revisión'}
            </button>
          </div>
        </div>
      ) : (
        <div className="info-panel" style={{ background: '#f0fdf4', borderColor: '#bbf7d0', color: '#065f46' }}>
          <strong>Resuelta</strong> por {disc.resueltaPor ?? 'Supervisor'} el {formatearFechaHora(disc.resueltaEn)}.
          <br />
          <strong>Decisión:</strong> {disc.decision ? ETIQUETA_DECISION[disc.decision] : '—'}.
          <br />
          <strong>Observación:</strong> {disc.observacionResolucion ?? '—'}
          {disc.idMovAjuste ? (
            <>
              <br />
              <strong>Movimiento de ajuste:</strong> <span className="mono">{disc.idMovAjuste}</span>
            </>
          ) : (
            <>
              <br />
              <em>No se generó movimiento en el kardex.</em>
            </>
          )}
        </div>
      )}

      {confirmar ? (
        <Modal
          titulo="Confirmar resolución de la revisión"
          subtitulo={`${disc.sku} · ${disc.producto}`}
          onClose={() => (enviando ? undefined : setConfirmar(false))}
          footer={
            <>
              <button type="button" className="btn" disabled={enviando} onClick={() => setConfirmar(false)}>
                Volver
              </button>
              <button type="button" className="btn btn-primary" disabled={enviando} onClick={() => void resolver()}>
                {enviando ? 'Resolviendo…' : 'Sí, resolver revisión'}
              </button>
            </>
          }
        >
          <div className={`alert-box ${decision === 'AJUSTAR' ? 'alert-warn' : 'alert-info'}`}>
            {decision === 'AJUSTAR' ? (
              <>
                Se registrará un ajuste de <strong>{disc.diferencia > 0 ? '+' : ''}{formatearCantidad(disc.diferencia)} {disc.unidad}</strong> en el
                kardex. El saldo lógico pasará de <strong>{formatearCantidad(disc.saldoLogicoActual)}</strong> a{' '}
                <strong>{formatearCantidad(saldoProyectado)} {disc.unidad}</strong> y se liberarán las unidades en revisión.
              </>
            ) : (
              <>
                El saldo lógico se mantendrá en <strong>{formatearCantidad(disc.saldoLogicoActual)} {disc.unidad}</strong>. Solo se liberarán{' '}
                <strong>{formatearCantidad(disc.cantidadEnRevision)} {disc.unidad}</strong> de la revisión física y no se registrará ningún
                movimiento en el kardex.
              </>
            )}
          </div>
          <p style={{ fontSize: 12, color: 'var(--slate-500)' }}>
            Esta acción queda registrada en la trazabilidad de auditoría y no puede deshacerse.
          </p>
        </Modal>
      ) : null}
    </div>
  );
}
