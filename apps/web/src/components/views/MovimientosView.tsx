'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ETIQUETA_TIPO_MOVIMIENTO,
  formatearCantidad,
  formatearFechaHora,
  generarIdMovimiento,
  type ExistenciaItem,
  type MovimientoKardex,
  type MovimientoResultado,
  type TipoMovimiento,
} from '@construmax/domain';
import { esErrorApi, mensajeDeError } from '@/lib/api-client';
import { Modal } from '../Modal';
import { Icono } from '../icons';
import { useApp, useToast } from '../providers';

type Fase = 'editar' | 'confirmando' | 'recuperando' | 'incierto' | 'exito';

const ESPERA_RECUPERACION_MS = 1200;
const INTENTOS_RECUPERACION = 5;

function esperar(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function claseTipo(tipo: TipoMovimiento): string {
  if (tipo === 'RECEPCION') return 'badge-ok';
  if (tipo === 'SALIDA') return 'badge-navy';
  if (tipo === 'AJUSTE_POSITIVO') return 'badge-info';
  return 'badge-orange';
}

const TIPOS: TipoMovimiento[] = ['RECEPCION', 'SALIDA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO'];

export function MovimientosView() {
  const { cliente, usuario, version } = useApp();
  const [movimientos, setMovimientos] = useState<MovimientoKardex[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [filtroSku, setFiltroSku] = useState('');
  const [filtroTipo, setFiltroTipo] = useState('');
  const [modalSalida, setModalSalida] = useState(false);

  const puedeSalir = usuario.rol === 'ALMACEN' || usuario.rol === 'ADMIN';

  const cargar = useCallback(async () => {
    setCargando(true);
    setErrorCarga(null);
    try {
      const lista = await cliente.listarMovimientos({ limite: 200 });
      setMovimientos(lista);
    } catch (error) {
      setErrorCarga(mensajeDeError(error));
    } finally {
      setCargando(false);
    }
  }, [cliente]);

  useEffect(() => {
    void cargar();
  }, [cargar, version]);

  const skus = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const m of movimientos) mapa.set(m.sku, m.producto);
    return Array.from(mapa.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [movimientos]);

  const filtrados = useMemo(() => {
    return movimientos.filter(
      (m) => (!filtroSku || m.sku === filtroSku) && (!filtroTipo || m.tipo === filtroTipo),
    );
  }, [movimientos, filtroSku, filtroTipo]);

  const resumen = useMemo(() => {
    let recepciones = 0;
    let salidas = 0;
    let ajustes = 0;
    for (const m of movimientos) {
      if (m.tipo === 'RECEPCION') recepciones += 1;
      else if (m.tipo === 'SALIDA') salidas += 1;
      else ajustes += 1;
    }
    return { recepciones, salidas, ajustes };
  }, [movimientos]);

  const hayFiltros = filtroSku !== '' || filtroTipo !== '';
  const limpiarFiltros = () => {
    setFiltroSku('');
    setFiltroTipo('');
  };

  return (
    <div>
      <div className="grid-4" style={{ marginBottom: 18 }}>
        <div className="kpi-card">
          <div className="kpi-label">Movimientos registrados</div>
          <div className="kpi-val">{cargando && movimientos.length === 0 ? '…' : movimientos.length}</div>
          <div className="kpi-note">Kardex de solo adición: no se edita ni se elimina</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Recepciones de compra</div>
          <div className="kpi-val">{cargando && movimientos.length === 0 ? '…' : resumen.recepciones}</div>
          <div className="kpi-note">Ingresos asociados a órdenes de compra</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Salidas por despacho</div>
          <div className="kpi-val">{cargando && movimientos.length === 0 ? '…' : resumen.salidas}</div>
          <div className="kpi-note">Descuentos sobre el disponible para venta</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Ajustes de inventario</div>
          <div className="kpi-val">{cargando && movimientos.length === 0 ? '…' : resumen.ajustes}</div>
          <div className="kpi-note">Correcciones auditadas por diferencia de conteo</div>
        </div>
      </div>

      {!puedeSalir ? (
        <div className="info-panel navy" style={{ marginBottom: 16 }}>
          <strong>Consulta de solo lectura.</strong> Su rol puede revisar el kardex completo. El registro de salidas por despacho está a cargo
          del Encargado de Almacén y del Supervisor de Administración.
        </div>
      ) : null}

      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Kardex de movimientos</div>
            <div className="card-desc">
              Cada recepción, salida o ajuste queda registrado como un movimiento nuevo con su saldo anterior y posterior. Las correcciones se
              realizan con ajustes auditados; nunca se modifica ni elimina un movimiento existente.
            </div>
          </div>
          <div className="row">
            {puedeSalir ? (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setModalSalida(true)}>
                <Icono nombre="lista" size={13} /> Registrar salida
              </button>
            ) : null}
            <button type="button" className="btn btn-sm" onClick={() => void cargar()} disabled={cargando}>
              <Icono nombre="refrescar" size={13} /> Actualizar
            </button>
          </div>
        </div>

        <div className="toolbar">
          <div className="form-group" style={{ minWidth: 220 }}>
            <label className="form-label" htmlFor="filtro-mov-sku">
              Producto
            </label>
            <select
              id="filtro-mov-sku"
              className="form-control"
              value={filtroSku}
              onChange={(e) => setFiltroSku(e.target.value)}
            >
              <option value="">Todos los productos</option>
              {skus.map(([sku, nombre]) => (
                <option key={sku} value={sku}>
                  {sku} · {nombre}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group" style={{ minWidth: 220 }}>
            <label className="form-label" htmlFor="filtro-mov-tipo">
              Tipo de movimiento
            </label>
            <select
              id="filtro-mov-tipo"
              className="form-control"
              value={filtroTipo}
              onChange={(e) => setFiltroTipo(e.target.value)}
            >
              <option value="">Todos los tipos</option>
              {TIPOS.map((t) => (
                <option key={t} value={t}>
                  {ETIQUETA_TIPO_MOVIMIENTO[t]}
                </option>
              ))}
            </select>
          </div>
          {hayFiltros ? (
            <button type="button" className="btn" onClick={limpiarFiltros}>
              Limpiar filtros
            </button>
          ) : null}
        </div>

        {errorCarga ? (
          <div className="alert-box alert-err" role="alert">
            <strong>No se pudieron cargar los movimientos.</strong> {errorCarga}
            <div style={{ marginTop: 8 }}>
              <button type="button" className="btn btn-sm" onClick={() => void cargar()}>
                <Icono nombre="refrescar" size={13} /> Reintentar
              </button>
            </div>
          </div>
        ) : null}

        {cargando && movimientos.length === 0 ? (
          <div>
            <div className="skeleton" style={{ width: '100%' }} />
            <div className="skeleton" style={{ width: '92%' }} />
            <div className="skeleton" style={{ width: '96%' }} />
          </div>
        ) : null}

        {!errorCarga && !cargando && movimientos.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icono nombre="lista" size={22} />
            </div>
            <h3>Sin movimientos registrados</h3>
            <p>Cuando se confirme una recepción, una salida o un ajuste de inventario, el movimiento aparecerá aquí con su referencia.</p>
          </div>
        ) : null}

        {!errorCarga && movimientos.length > 0 && filtrados.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icono nombre="buscar" size={20} />
            </div>
            <h3>Sin movimientos que coincidan con los filtros</h3>
            <p>No hay movimientos registrados para la combinación de producto y tipo seleccionada.</p>
            <button type="button" className="btn btn-primary" onClick={limpiarFiltros}>
              Limpiar filtros
            </button>
          </div>
        ) : null}

        {!errorCarga && filtrados.length > 0 ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Tipo</th>
                  <th>Producto</th>
                  <th className="text-right">Cantidad</th>
                  <th className="text-right">Saldo anterior → posterior</th>
                  <th>Motivo u orden</th>
                  <th>Referencia</th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map((m) => (
                  <tr key={m.idMov}>
                    <td className="nowrap">{formatearFechaHora(m.fecha)}</td>
                    <td>
                      <span className={`badge ${claseTipo(m.tipo)}`}>{ETIQUETA_TIPO_MOVIMIENTO[m.tipo]}</span>
                    </td>
                    <td>
                      <div className="cell-main">{m.producto}</div>
                      <div className="cell-sub">
                        <span className="mono">{m.sku}</span> · {m.ubicacion}
                      </div>
                    </td>
                    <td className={`text-right cell-num ${m.cantidad >= 0 ? 'pos' : 'neg'}`}>
                      {m.cantidad > 0 ? '+' : ''}
                      {formatearCantidad(m.cantidad)}{' '}
                      <span className="muted" style={{ fontWeight: 400 }}>
                        {m.unidad}
                      </span>
                    </td>
                    <td className="text-right cell-num nowrap">
                      {formatearCantidad(m.saldoAnterior)} → {formatearCantidad(m.saldoPosterior)}
                    </td>
                    <td>
                      {m.idOc ? (
                        <>
                          <div className="cell-main mono">
                            {m.idOc}
                            {m.numLinea !== null ? ` · Línea ${m.numLinea}` : ''}
                          </div>
                          <div className="cell-sub">{m.motivo ?? 'Recepción de compra'}</div>
                        </>
                      ) : (
                        <div>{m.motivo ?? '—'}</div>
                      )}
                    </td>
                    <td>
                      <span className="mono" style={{ fontSize: 11.5 }}>
                        {m.idMov}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        <div className="info-panel" style={{ marginTop: 14 }}>
          <strong>Kardex append-only:</strong> cada operación genera un movimiento nuevo. Las recepciones descuentan el pendiente de la orden de
          compra y las salidas solo pueden usar el disponible para venta (saldo lógico menos unidades en revisión física). Las diferencias de
          conteo se corrigen con ajustes auditados que requieren autorización del Supervisor de Administración.
        </div>
      </div>

      {modalSalida ? <ModalSalida onClose={() => setModalSalida(false)} /> : null}
    </div>
  );
}

/* ───────────────────────── Modal de salida ───────────────────────── */

function ModalSalida({ onClose }: { onClose: () => void }) {
  const { cliente, notificarCambio } = useApp();
  const toast = useToast();

  const [existencias, setExistencias] = useState<ExistenciaItem[]>([]);
  const [cargandoEx, setCargandoEx] = useState(true);
  const [errorEx, setErrorEx] = useState<string | null>(null);
  const [sku, setSku] = useState('');
  const [cantidadTexto, setCantidadTexto] = useState('');
  const [motivo, setMotivo] = useState('');
  const [fase, setFase] = useState<Fase>('editar');
  const [idMov, setIdMov] = useState<string | null>(null);
  const [resultado, setResultado] = useState<MovimientoResultado | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intentoRecuperacion, setIntentoRecuperacion] = useState(0);

  const cargarExistencias = useCallback(async () => {
    setCargandoEx(true);
    setErrorEx(null);
    try {
      const respuesta = await cliente.listarExistencias();
      const items = respuesta.items.filter((i) => !i.sinMovimientos);
      setExistencias(items);
      setSku((actual) => {
        if (actual && items.some((i) => i.sku === actual)) return actual;
        return items.find((i) => i.disponibleVenta > 0)?.sku ?? items[0]?.sku ?? '';
      });
    } catch (e) {
      setErrorEx(mensajeDeError(e));
    } finally {
      setCargandoEx(false);
    }
  }, [cliente]);

  useEffect(() => {
    void cargarExistencias();
  }, [cargarExistencias]);

  const itemSel = existencias.find((e) => e.sku === sku) ?? null;
  const disponible = itemSel?.disponibleVenta ?? 0;
  const saldoLogico = itemSel?.saldoLogico ?? 0;
  const enRevision = itemSel?.enRevision ?? 0;
  const cantidad = Number(cantidadTexto.replace(',', '.'));
  const cantidadValida = cantidadTexto.trim() !== '' && Number.isFinite(cantidad) && cantidad > 0;
  const disponibleDespues = cantidadValida ? disponible - cantidad : null;
  const saldoDespues = cantidadValida ? saldoLogico - cantidad : null;

  const bloqueado = fase === 'confirmando' || fase === 'recuperando';
  const camposBloqueados = bloqueado || fase === 'incierto';

  const editarCampo = () => {
    if (fase === 'editar') setIdMov(null);
    setError(null);
  };

  const intentarRecuperar = async (id: string) => {
    setFase('recuperando');
    setError(null);
    for (let intento = 1; intento <= INTENTOS_RECUPERACION; intento += 1) {
      setIntentoRecuperacion(intento);
      try {
        const recuperado = await cliente.recuperarMovimiento(id);
        setResultado({ ...recuperado, recuperado: true });
        setFase('exito');
        setIntentoRecuperacion(0);
        notificarCambio();
        toast.ok(
          `La salida ${id} sí había quedado registrada. Se recuperó el resultado sin volver a descontar stock.`,
        );
        return;
      } catch (e) {
        if (esErrorApi(e) && e.codigo === 'MOVIMIENTO_NO_ENCONTRADO') {
          if (intento < INTENTOS_RECUPERACION) {
            await esperar(ESPERA_RECUPERACION_MS);
            continue;
          }
          setFase('incierto');
          setIntentoRecuperacion(0);
          notificarCambio();
          setError(
            'No se encontró confirmación de la salida después de varios intentos. Puede reintentar la confirmación con el mismo identificador (no se duplicará) o verificar nuevamente.',
          );
          return;
        }
        setFase('incierto');
        setIntentoRecuperacion(0);
        notificarCambio();
        setError(mensajeDeError(e));
        return;
      }
    }
  };

  const confirmar = async () => {
    if (!itemSel) {
      setError('Seleccione un producto.');
      return;
    }
    setError(null);
    if (cantidadTexto.trim() === '' || !Number.isFinite(cantidad)) {
      setError('Ingrese una cantidad numérica mayor que cero.');
      return;
    }
    if (cantidad <= 0) {
      setError('La cantidad debe ser mayor que cero.');
      return;
    }
    if (Math.abs(cantidad * 1000 - Math.round(cantidad * 1000)) > 1e-6) {
      setError('La cantidad admite como máximo 3 decimales.');
      return;
    }
    if (cantidad > disponible + 1e-9) {
      setError(
        `No hay disponible para venta suficiente: se solicitaron ${formatearCantidad(cantidad)} ${itemSel.unidad} y el disponible es ${formatearCantidad(disponible)} ${itemSel.unidad}.`,
      );
      return;
    }

    const idParaEnviar = idMov ?? generarIdMovimiento('SAL');
    if (!idMov) setIdMov(idParaEnviar);
    setFase('confirmando');
    try {
      const r = await cliente.registrarSalida({
        idMov: idParaEnviar,
        sku: itemSel.sku,
        cantidad,
        motivo: motivo.trim() || undefined,
      });
      setResultado(r);
      setFase('exito');
      notificarCambio();
      toast.ok(
        r.replay
          ? `La salida ${r.idMov} ya estaba registrada con los mismos datos. No se descontó stock nuevamente.`
          : `Salida ${r.idMov} registrada: ${formatearCantidad(Math.abs(r.cantidad))} ${r.unidad} de ${r.sku}.`,
      );
    } catch (e) {
      const falloRed =
        esErrorApi(e) &&
        (e.codigo === 'TIEMPO_AGOTADO' ||
          e.codigo === 'API_NO_DISPONIBLE' ||
          e.status === 0 ||
          e.status === 502 ||
          e.status === 504);
      if (falloRed) {
        notificarCambio();
        await intentarRecuperar(idParaEnviar);
        return;
      }
      if (esErrorApi(e) && e.codigo === 'CONFLICTO_CONCURRENTE') {
        setFase('incierto');
        setError(mensajeDeError(e));
        return;
      }
      setFase('editar');
      setError(mensajeDeError(e));
    }
  };

  const volverYCorregir = () => {
    setFase('editar');
    setError(null);
    setIdMov(null);
  };

  const registrarOtra = () => {
    setFase('editar');
    setResultado(null);
    setError(null);
    setIdMov(null);
    setCantidadTexto('');
    setMotivo('');
    setIntentoRecuperacion(0);
    void cargarExistencias();
  };

  const cerrar = () => {
    if (!bloqueado) onClose();
  };

  const pie = (
    <>
      {fase === 'exito' ? (
        <>
          <button type="button" className="btn" onClick={cerrar}>
            Cerrar
          </button>
          <button type="button" className="btn btn-primary" onClick={registrarOtra}>
            <Icono nombre="lista" size={14} /> Registrar otra salida
          </button>
        </>
      ) : fase === 'incierto' ? (
        <>
          <button type="button" className="btn" onClick={volverYCorregir}>
            <span aria-hidden="true">←</span> Volver y corregir
          </button>
          <div className="row">
            <button
              type="button"
              className="btn btn-navy"
              disabled={!idMov || bloqueado}
              onClick={() => {
                if (idMov) void intentarRecuperar(idMov);
              }}
            >
              <Icono nombre="refrescar" size={14} /> Verificar nuevamente
            </button>
            <button type="button" className="btn btn-primary" disabled={bloqueado} onClick={() => void confirmar()}>
              <Icono nombre="check" size={14} /> Reintentar salida
            </button>
          </div>
        </>
      ) : (
        <>
          <button type="button" className="btn" disabled={bloqueado} onClick={cerrar}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={bloqueado || cargandoEx || !itemSel} onClick={() => void confirmar()}>
            <Icono nombre="check" size={14} />
            {fase === 'confirmando' ? 'Registrando salida…' : fase === 'recuperando' ? 'Verificando registro…' : 'Registrar salida'}
          </button>
        </>
      )}
    </>
  );

  return (
    <Modal
      titulo="Registrar salida por despacho"
      subtitulo="La salida descuenta el saldo lógico y solo puede usar unidades disponibles para venta."
      onClose={cerrar}
      footer={pie}
    >
      {fase === 'exito' && resultado ? (
        <div className="result-panel">
          <h3>
            <Icono nombre="check" size={20} />
            {resultado.replay
              ? 'Salida ya registrada (reintento)'
              : resultado.recuperado
                ? 'Salida recuperada'
                : 'Salida registrada'}
          </h3>
          <div className="result-sub">
            {resultado.replay
              ? 'El identificador de operación ya existía con los mismos datos. Se devolvió el resultado original sin descontar stock nuevamente.'
              : resultado.recuperado
                ? 'La respuesta se perdió por un tiempo de espera agotado, pero la salida sí se había registrado. Se recuperó el resultado sin descontar stock nuevamente.'
                : 'El descuento quedó registrado en el kardex y el saldo se actualizó.'}
          </div>
          <div className="result-grid">
            <div className="result-item">
              <span>Identificador de la operación</span>
              <strong className="mono">{resultado.idMov}</strong>
            </div>
            <div className="result-item">
              <span>Producto despachado</span>
              <strong>
                {resultado.sku} · {resultado.producto}
              </strong>
            </div>
            <div className="result-item">
              <span>Cantidad despachada</span>
              <strong>
                {formatearCantidad(Math.abs(resultado.cantidad))} {resultado.unidad}
              </strong>
            </div>
            <div className="result-item">
              <span>Saldo lógico</span>
              <strong>
                {formatearCantidad(resultado.saldoAnterior)} → {formatearCantidad(resultado.saldoPosterior)} {resultado.unidad}
              </strong>
            </div>
            <div className="result-item">
              <span>Disponible para venta</span>
              <strong>
                {formatearCantidad(resultado.disponibleVenta)} {resultado.unidad}
              </strong>
            </div>
            <div className="result-item">
              <span>Motivo</span>
              <strong>{resultado.motivo ?? 'Salida por despacho'}</strong>
            </div>
          </div>
          <div style={{ fontSize: 11.5, color: '#047857', marginBottom: 12 }}>
            Registrado: {formatearFechaHora(resultado.registradoEn)} · {resultado.ubicacion}
          </div>
          {resultado.alertasActivadas > 0 ? (
            <div className="alert-box alert-warn">
              <strong>Alerta de stock bajo activada.</strong> El disponible para venta quedó en o por debajo del umbral configurado.
            </div>
          ) : null}
          {resultado.alertasResueltas > 0 ? (
            <div className="alert-box alert-ok">
              <strong>Alerta de stock bajo resuelta.</strong> El disponible para venta superó el umbral configurado.
            </div>
          ) : null}
        </div>
      ) : (
        <div className="stack">
          {errorEx ? (
            <div className="alert-box alert-err" role="alert">
              <strong>No se pudieron cargar las existencias.</strong> {errorEx}
              <div style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-sm" onClick={() => void cargarExistencias()}>
                  <Icono nombre="refrescar" size={13} /> Reintentar
                </button>
              </div>
            </div>
          ) : null}

          {!errorEx && !cargandoEx && existencias.length === 0 ? (
            <div className="alert-box alert-warn" role="alert">
              No hay productos con existencias registradas en Bodega Central. Registre primero una recepción de compra.
            </div>
          ) : null}

          <div className="form-group">
            <label className="form-label" htmlFor="salida-sku">
              Producto
            </label>
            <select
              id="salida-sku"
              className="form-control"
              value={sku}
              disabled={cargandoEx || camposBloqueados || Boolean(errorEx)}
              onChange={(e) => {
                setSku(e.target.value);
                editarCampo();
              }}
            >
              {cargandoEx ? <option value="">Cargando productos…</option> : null}
              {existencias.map((i) => (
                <option key={i.sku} value={i.sku} disabled={i.disponibleVenta <= 0}>
                  {i.sku} · {i.nombre} — disponible para venta: {formatearCantidad(i.disponibleVenta)} {i.unidad}
                  {i.disponibleVenta <= 0 ? ' (sin disponible)' : ''}
                </option>
              ))}
            </select>
            {itemSel ? (
              <span className="form-hint">
                Saldo lógico: {formatearCantidad(itemSel.saldoLogico)} {itemSel.unidad} · En revisión física:{' '}
                {formatearCantidad(itemSel.enRevision)} {itemSel.unidad} · Disponible para venta:{' '}
                <b>
                  {formatearCantidad(itemSel.disponibleVenta)} {itemSel.unidad}
                </b>
              </span>
            ) : null}
          </div>

          <div className="grid-2">
            <div className="form-group">
              <label className="form-label" htmlFor="salida-cantidad">
                Cantidad a despachar ({itemSel?.unidad ?? 'unidad'})
              </label>
              <input
                id="salida-cantidad"
                className="form-control"
                type="number"
                inputMode="decimal"
                min="0.001"
                max={disponible}
                step="0.001"
                placeholder="0"
                value={cantidadTexto}
                disabled={camposBloqueados}
                onChange={(e) => {
                  setCantidadTexto(e.target.value);
                  editarCampo();
                }}
              />
              <span className="form-hint">
                Debe ser mayor que cero y no superar el disponible para venta ({formatearCantidad(disponible)} {itemSel?.unidad ?? ''}).
              </span>
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="salida-motivo">
                Motivo (opcional)
              </label>
              <input
                id="salida-motivo"
                className="form-control"
                type="text"
                maxLength={300}
                placeholder="Ejemplo: despacho a obra Los Olivos"
                value={motivo}
                disabled={camposBloqueados}
                onChange={(e) => {
                  setMotivo(e.target.value);
                  editarCampo();
                }}
              />
              <span className="form-hint">Si se deja vacío se registra como «Salida por despacho».</span>
            </div>
          </div>

          {itemSel && enRevision > 0 ? (
            <div className="form-hint">
              Este producto tiene {formatearCantidad(enRevision)} {itemSel.unidad} en revisión física que no se pueden vender. El disponible para
              venta ya las excluye.
            </div>
          ) : null}

          <div className="preview-grid">
            <div className="preview-item">
              <span>Disponible para venta actual</span>
              <strong>
                {formatearCantidad(disponible)} {itemSel?.unidad ?? ''}
              </strong>
            </div>
            <div className="preview-item highlight">
              <span>Disponible para venta después</span>
              <strong>
                {disponibleDespues !== null ? `${formatearCantidad(disponibleDespues)} ${itemSel?.unidad ?? ''}` : '—'}
              </strong>
            </div>
            <div className="preview-item">
              <span>Saldo lógico después</span>
              <strong>{saldoDespues !== null ? `${formatearCantidad(saldoDespues)} ${itemSel?.unidad ?? ''}` : '—'}</strong>
            </div>
          </div>

          {idMov ? (
            <div className="info-panel">
              <strong>Identificador de la operación:</strong>{' '}
              <span className="mono" id="salida-id-mov">
                {idMov}
              </span>
              <br />
              Si la respuesta se pierde o la conexión falla, la interfaz verificará el movimiento con este identificador y reintentar nunca
              duplica el descuento.
            </div>
          ) : null}

          {fase === 'recuperando' ? (
            <div className="alert-box alert-warn" style={{ marginBottom: 0 }} role="status">
              <strong>Se perdió la respuesta.</strong> Verificando si la salida quedó registrada (intento {intentoRecuperacion} de{' '}
              {INTENTOS_RECUPERACION})…
            </div>
          ) : null}

          {fase === 'incierto' && error ? (
            <div className="alert-box alert-warn" style={{ marginBottom: 0 }} role="alert">
              <strong>No se pudo confirmar el resultado.</strong> {error}
              {idMov ? (
                <>
                  <br />
                  El identificador <span className="mono">{idMov}</span> se conserva: reintentar con él no duplicará el descuento.
                </>
              ) : null}
            </div>
          ) : null}

          {fase === 'editar' && error ? (
            <div className="alert-box alert-err" style={{ marginBottom: 0 }} role="alert">
              {error}
            </div>
          ) : null}

          {fase === 'confirmando' ? (
            <div className="form-hint" role="status">
              Registrando la salida en el kardex…
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
