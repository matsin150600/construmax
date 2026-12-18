'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DESCRIPCION_ESTADO_OC,
  ETIQUETA_ESTADO_OC,
  formatearCantidad,
  formatearFechaHora,
  formatearMoneda,
  generarIdMovimiento,
  type EstadoOrdenCompra,
  type ExistenciaItem,
  type MovimientoResultado,
  type NuevaOrdenCompraInput,
  type OrdenCompra,
  type Proveedor,
} from '@construmax/domain';
import { ErrorApi, esErrorApi, mensajeDeError } from '@/lib/api-client';
import { Modal } from '../Modal';
import { Icono } from '../icons';
import { useApp, useToast } from '../providers';

type Fase = 'editar' | 'confirmando' | 'recuperando' | 'incierto' | 'exito';

const ESPERA_RECUPERACION_MS = 1200;
const INTENTOS_RECUPERACION = 5;

function esperar(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function claseEstado(estado: EstadoOrdenCompra): string {
  if (estado === 'EMITIDA') return 'badge-info';
  if (estado === 'PARCIAL') return 'badge-warn';
  return 'badge-ok';
}

export function RecepcionView() {
  const { cliente, usuario, version, notificarCambio } = useApp();
  const toast = useToast();

  const puedeRegistrar = usuario.rol === 'ALMACEN' || usuario.rol === 'ADMIN';
  const puedeCrearOrden = usuario.rol === 'COMPRAS' || usuario.rol === 'ADMIN';
  const sinAcceso = usuario.rol === 'VENTAS';
  const esDemo = Boolean((cliente as unknown as { simulacionPerdida?: boolean }).simulacionPerdida !== undefined);

  const [ordenes, setOrdenes] = useState<OrdenCompra[]>([]);
  const [existencias, setExistencias] = useState<ExistenciaItem[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);

  const [paso, setPaso] = useState<1 | 2 | 3>(1);
  const [idOcSel, setIdOcSel] = useState('');
  const [numLineaSel, setNumLineaSel] = useState<number | null>(null);
  const [cantidadTexto, setCantidadTexto] = useState('');
  const [observacion, setObservacion] = useState('');
  const [cantidadNum, setCantidadNum] = useState<number | null>(null);
  const [idMov, setIdMov] = useState<string | null>(null);
  const [errorPaso, setErrorPaso] = useState<string | null>(null);
  const [fase, setFase] = useState<Fase>('editar');
  const [resultado, setResultado] = useState<MovimientoResultado | null>(null);
  const [intentoRecuperacion, setIntentoRecuperacion] = useState(0);
  const [modalOrden, setModalOrden] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    setErrorCarga(null);
    try {
      const [ocs, ex] = await Promise.all([cliente.listarOrdenesCompra(), cliente.listarExistencias()]);
      setOrdenes(ocs);
      setExistencias(ex.items);
    } catch (error) {
      setErrorCarga(mensajeDeError(error));
    } finally {
      setCargando(false);
    }
  }, [cliente]);

  useEffect(() => {
    if (sinAcceso) {
      setCargando(false);
      return;
    }
    void cargar();
  }, [cargar, version, sinAcceso]);

  const ordenesAbiertas = useMemo(() => ordenes.filter((o) => o.estado !== 'CERRADA'), [ordenes]);

  useEffect(() => {
    if (sinAcceso || ordenesAbiertas.length === 0) return;
    const actual = ordenesAbiertas.find((o) => o.idOc === idOcSel);
    if (actual) {
      const lineaValida = actual.lineas.some((l) => l.numLinea === numLineaSel && l.cantidadPendiente > 0);
      if (!lineaValida) {
        const primera = actual.lineas.find((l) => l.cantidadPendiente > 0);
        setNumLineaSel(primera?.numLinea ?? null);
      }
    } else {
      const primeraOrden = ordenesAbiertas[0]!;
      setIdOcSel(primeraOrden.idOc);
      const primeraLinea = primeraOrden.lineas.find((l) => l.cantidadPendiente > 0);
      setNumLineaSel(primeraLinea?.numLinea ?? null);
    }
  }, [ordenesAbiertas, idOcSel, numLineaSel, sinAcceso]);

  const ordenSel = ordenesAbiertas.find((o) => o.idOc === idOcSel) ?? null;
  const lineaSel = ordenSel?.lineas.find((l) => l.numLinea === numLineaSel && l.cantidadPendiente > 0) ?? null;
  const existenciaSel = lineaSel ? existencias.find((e) => e.sku === lineaSel.sku) ?? null : null;

  const saldoActual = existenciaSel?.saldoLogico ?? 0;
  const enRevisionActual = existenciaSel?.enRevision ?? 0;
  const cantidadPreview = Number(cantidadTexto.replace(',', '.'));
  const previewValida = cantidadTexto.trim() !== '' && Number.isFinite(cantidadPreview) && cantidadPreview > 0;
  const saldoDespues = previewValida ? saldoActual + cantidadPreview : null;
  const disponibleDespues = saldoDespues !== null ? saldoDespues - enRevisionActual : null;

  const limpiarWizard = () => {
    setPaso(1);
    setCantidadTexto('');
    setObservacion('');
    setCantidadNum(null);
    setIdMov(null);
    setErrorPaso(null);
    setFase('editar');
    setResultado(null);
    setIntentoRecuperacion(0);
  };

  const irAPaso2 = () => {
    setErrorPaso(null);
    setPaso(2);
  };

  const revisarConfirmacion = () => {
    if (!lineaSel) return;
    setErrorPaso(null);
    const valor = Number(cantidadTexto.replace(',', '.'));
    if (cantidadTexto.trim() === '' || !Number.isFinite(valor)) {
      setErrorPaso('Ingrese una cantidad numérica mayor que cero.');
      return;
    }
    if (valor <= 0) {
      setErrorPaso('La cantidad debe ser mayor que cero.');
      return;
    }
    if (Math.abs(valor * 1000 - Math.round(valor * 1000)) > 1e-6) {
      setErrorPaso('La cantidad admite como máximo 3 decimales.');
      return;
    }
    if (valor > lineaSel.cantidadPendiente + 1e-9) {
      setErrorPaso(
        `La cantidad recibida (${formatearCantidad(valor)} ${lineaSel.unidad}) supera el saldo pendiente de la línea (${formatearCantidad(lineaSel.cantidadPendiente)} ${lineaSel.unidad}).`,
      );
      return;
    }
    setCantidadNum(valor);
    setObservacion((o) => o.trim());
    setIdMov(generarIdMovimiento('REC'));
    setFase('editar');
    setPaso(3);
  };

  const intentarRecuperar = async (id: string) => {
    setFase('recuperando');
    setErrorPaso(null);
    for (let intento = 1; intento <= INTENTOS_RECUPERACION; intento += 1) {
      setIntentoRecuperacion(intento);
      try {
        const recuperado = await cliente.recuperarMovimiento(id);
        setResultado({ ...recuperado, recuperado: true });
        setFase('exito');
        setIntentoRecuperacion(0);
        notificarCambio();
        toast.ok(
          `La recepción ${id} sí había quedado registrada. Se recuperó el resultado sin volver a ingresar las unidades.`,
        );
        return;
      } catch (error) {
        if (esErrorApi(error) && error.codigo === 'MOVIMIENTO_NO_ENCONTRADO') {
          if (intento < INTENTOS_RECUPERACION) {
            await esperar(ESPERA_RECUPERACION_MS);
            continue;
          }
          setFase('incierto');
          setIntentoRecuperacion(0);
          notificarCambio();
          setErrorPaso(
            'No se encontró confirmación de la recepción después de varios intentos. Puede reintentar la confirmación con el mismo identificador (no se duplicará) o verificar nuevamente.',
          );
          return;
        }
        setFase('incierto');
        setIntentoRecuperacion(0);
        notificarCambio();
        setErrorPaso(mensajeDeError(error));
        return;
      }
    }
  };

  const confirmar = async () => {
    if (!ordenSel || !lineaSel || !idMov || cantidadNum === null) return;
    setFase('confirmando');
    setErrorPaso(null);
    try {
      const r = await cliente.registrarRecepcion({
        idMov,
        idOc: ordenSel.idOc,
        numLinea: lineaSel.numLinea,
        cantidad: cantidadNum,
        observacion: observacion.trim() || undefined,
      });
      setResultado(r);
      setFase('exito');
      notificarCambio();
      toast.ok(
        r.replay
          ? `La recepción ${r.idMov} ya estaba registrada con los mismos datos. No se duplicó el ingreso.`
          : `Recepción ${r.idMov} registrada: ${formatearCantidad(r.cantidad)} ${r.unidad} de ${r.sku}.`,
      );
    } catch (error) {
      const falloRed =
        esErrorApi(error) &&
        (error.codigo === 'TIEMPO_AGOTADO' ||
          error.codigo === 'API_NO_DISPONIBLE' ||
          error.status === 0 ||
          error.status === 502 ||
          error.status === 504);
      if (falloRed) {
        notificarCambio();
        await intentarRecuperar(idMov);
        return;
      }
      if (esErrorApi(error) && error.codigo === 'CONFLICTO_CONCURRENTE') {
        setFase('incierto');
        setErrorPaso(mensajeDeError(error));
        return;
      }
      setFase('editar');
      setErrorPaso(mensajeDeError(error));
    }
  };

  if (sinAcceso) {
    return (
      <div className="no-access">
        <div className="no-access-icon">
          <Icono nombre="candado" size={24} />
        </div>
        <h3>Sin acceso al registro de recepciones</h3>
        <p>
          Su rol de {usuario.rol === 'VENTAS' ? 'Ejecutivo de Ventas' : 'consulta'} puede revisar existencias, reposición, movimientos y
          consultar al asistente. El registro de recepciones de compra está a cargo de Almacén y del Supervisor de Administración.
        </p>
      </div>
    );
  }

  const progreso = fase === 'exito' ? 3 : paso;

  return (
    <div>
      {errorCarga ? (
        <div className="alert-box alert-err" role="alert">
          <strong>No se pudieron cargar las órdenes de compra.</strong> {errorCarga}
          <div style={{ marginTop: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => void cargar()}>
              <Icono nombre="refrescar" size={13} /> Reintentar
            </button>
          </div>
        </div>
      ) : null}

      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Registrar recepción de compra</div>
            <div className="card-desc">
              Reciba una parte o la totalidad de una línea. El saldo, el pendiente de la orden y las alertas de stock se actualizan en una
              sola operación.
            </div>
          </div>
          {puedeCrearOrden ? (
            <button type="button" className="btn btn-sm btn-navy" onClick={() => setModalOrden(true)}>
              <Icono nombre="mas" size={14} /> Nueva orden
            </button>
          ) : null}
        </div>

        {!puedeRegistrar ? (
          <div className="info-panel navy">
            <strong>Su rol emite órdenes de compra.</strong> El registro de la mercadería recibida lo realiza el Encargado de Almacén o el
            Supervisor de Administración. Use «Nueva orden» para generar una orden en estado Emitida y consulte aquí el avance de recepción.
          </div>
        ) : null}

        {puedeRegistrar && resultado && fase === 'exito' ? (
          <div>
            <div className="result-panel">
              <h3>
                <Icono nombre="check" size={20} />
                {resultado.replay
                  ? 'Recepción ya registrada (reintento)'
                  : resultado.recuperado
                    ? 'Recepción recuperada'
                    : 'Recepción registrada'}
              </h3>
              <div className="result-sub">
                {resultado.replay
                  ? 'El identificador de operación ya existía con los mismos datos. Se devolvió el resultado original sin duplicar el ingreso.'
                  : resultado.recuperado
                    ? 'La respuesta se perdió por un tiempo de espera agotado, pero la recepción sí se había registrado. Se recuperó el resultado sin duplicar el ingreso.'
                    : 'El ingreso quedó registrado en el kardex, el saldo se actualizó y la orden de compra cambió de estado.'}
              </div>
              <div className="result-grid">
                <div className="result-item">
                  <span>Identificador de la operación</span>
                  <strong className="mono">{resultado.idMov}</strong>
                </div>
                <div className="result-item">
                  <span>Producto recibido</span>
                  <strong>
                    {resultado.sku} · {resultado.producto}
                  </strong>
                </div>
                <div className="result-item">
                  <span>Cantidad recibida</span>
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
                  <span>Estado de la orden</span>
                  <strong>
                    {resultado.idOc} · {resultado.estadoOrdenCompra ? ETIQUETA_ESTADO_OC[resultado.estadoOrdenCompra] : '—'}
                  </strong>
                </div>
                <div className="result-item">
                  <span>Pendiente de la línea</span>
                  <strong>
                    {resultado.pendienteLinea !== null
                      ? `${formatearCantidad(resultado.pendienteLinea)} ${resultado.unidad}`
                      : '—'}
                  </strong>
                </div>
                <div className="result-item">
                  <span>Pendiente de la orden</span>
                  <strong>
                    {resultado.pendienteOrden !== null ? formatearCantidad(resultado.pendienteOrden) : '—'}
                  </strong>
                </div>
              </div>
              <div style={{ fontSize: 11.5, color: '#047857', marginBottom: 12 }}>
                Registrado: {formatearFechaHora(resultado.registradoEn)}
                {resultado.numLinea !== null ? ` · Línea ${resultado.numLinea}` : ''} · {resultado.ubicacion}
              </div>
              {resultado.alertasResueltas > 0 ? (
                <div className="alert-box alert-ok">
                  <strong>Alerta de stock bajo resuelta.</strong> El disponible para venta superó el umbral configurado tras la recepción.
                </div>
              ) : null}
              {resultado.alertasActivadas > 0 ? (
                <div className="alert-box alert-warn">
                  <strong>Alerta de stock bajo activada.</strong> El disponible para venta quedó en o por debajo del umbral configurado.
                </div>
              ) : null}
              <div className="row">
                <button type="button" className="btn btn-primary" onClick={limpiarWizard}>
                  <Icono nombre="recepcion" size={14} /> Registrar otra recepción
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {puedeRegistrar && !(resultado && fase === 'exito') ? (
          <div>
            <div className="stepper" aria-label="Pasos para registrar una recepción">
              <span className={`step-pill ${progreso === 1 ? 'active' : 'done'}`}>1 · Orden y línea</span>
              <span className="step-sep" />
              <span className={`step-pill ${progreso === 2 ? 'active' : progreso > 2 ? 'done' : ''}`}>2 · Cantidad recibida</span>
              <span className="step-sep" />
              <span className={`step-pill ${progreso === 3 ? 'active' : ''}`}>3 · Confirmación</span>
            </div>

            {cargando && ordenes.length === 0 ? (
              <div>
                <div className="skeleton" style={{ width: '60%' }} />
                <div className="skeleton" style={{ width: '90%' }} />
                <div className="skeleton" style={{ width: '75%' }} />
              </div>
            ) : null}

            {!cargando && ordenesAbiertas.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">
                  <Icono nombre="recepcion" size={22} />
                </div>
                <h3>No hay órdenes abiertas pendientes de recepción</h3>
                <p>
                  Todas las órdenes de compra están cerradas o todavía no se ha emitido ninguna. Una orden cerrada ya fue recibida en su
                  totalidad y no admite nuevos ingresos.
                </p>
                {puedeCrearOrden ? (
                  <button type="button" className="btn btn-primary" onClick={() => setModalOrden(true)}>
                    <Icono nombre="mas" size={14} /> Emitir nueva orden de compra
                  </button>
                ) : (
                  <button type="button" className="btn" onClick={limpiarWizard}>
                    Actualizar
                  </button>
                )}
              </div>
            ) : null}

            {ordenesAbiertas.length > 0 && lineaSel && ordenSel ? (
              <>
                {paso === 1 ? (
                  <div className="stack">
                    <div className="form-group">
                      <label className="form-label" htmlFor="recepcion-orden">
                        Orden de compra
                      </label>
                      <select
                        id="recepcion-orden"
                        className="form-control"
                        value={idOcSel}
                        onChange={(e) => {
                          const nueva = ordenesAbiertas.find((o) => o.idOc === e.target.value);
                          setIdOcSel(e.target.value);
                          setNumLineaSel(nueva?.lineas.find((l) => l.cantidadPendiente > 0)?.numLinea ?? null);
                          setErrorPaso(null);
                        }}
                      >
                        {ordenesAbiertas.map((o) => (
                          <option key={o.idOc} value={o.idOc}>
                            {o.idOc} · {o.proveedor} · {ETIQUETA_ESTADO_OC[o.estado]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="form-group">
                      <span className="form-label">Línea de la orden a recibir</span>
                      <div className="choice-grid">
                        {ordenSel.lineas
                          .filter((l) => l.cantidadPendiente > 0)
                          .map((l) => (
                            <label key={l.numLinea} className={`choice-card ${numLineaSel === l.numLinea ? 'selected' : ''}`}>
                              <input
                                type="radio"
                                name="linea-recepcion"
                                checked={numLineaSel === l.numLinea}
                                onChange={() => {
                                  setNumLineaSel(l.numLinea);
                                  setErrorPaso(null);
                                }}
                              />
                              <span>
                                <strong>
                                  Línea {l.numLinea} · {l.sku} — {l.producto}
                                </strong>
                                <span>
                                  Pendiente por recibir: <b>{formatearCantidad(l.cantidadPendiente)} {l.unidad}</b> de{' '}
                                  {formatearCantidad(l.cantidadOrdenada)} ordenadas · Precio unitario histórico:{' '}
                                  {formatearMoneda(l.precioUnitario)}
                                </span>
                              </span>
                            </label>
                          ))}
                      </div>
                    </div>

                    <div className="info-panel">
                      <strong>Proveedor:</strong> {ordenSel.proveedor} · <strong>Emitida:</strong>{' '}
                      {formatearFechaHora(ordenSel.emitidaEn)} por {ordenSel.emitidaPor} · <strong>Estado actual:</strong>{' '}
                      {ETIQUETA_ESTADO_OC[ordenSel.estado]} — {DESCRIPCION_ESTADO_OC[ordenSel.estado]}
                      {ordenSel.observacion ? (
                        <>
                          <br />
                          <strong>Observación de la orden:</strong> {ordenSel.observacion}
                        </>
                      ) : null}
                    </div>

                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      <button type="button" className="btn btn-primary" onClick={irAPaso2} disabled={!lineaSel}>
                        Continuar <span aria-hidden="true">→</span>
                      </button>
                    </div>
                  </div>
                ) : null}

                {paso === 2 ? (
                  <form
                    className="stack"
                    onSubmit={(e) => {
                      e.preventDefault();
                      revisarConfirmacion();
                    }}
                  >
                    <div className="info-panel">
                      <strong>
                        {ordenSel.idOc} · Línea {lineaSel.numLinea} · {lineaSel.sku}
                      </strong>{' '}
                      — {lineaSel.producto}
                      <br />
                      Pendiente de la línea: <strong>{formatearCantidad(lineaSel.cantidadPendiente)} {lineaSel.unidad}</strong> · Precio
                      unitario histórico: <strong>{formatearMoneda(lineaSel.precioUnitario)}</strong>
                    </div>

                    <div className="form-group">
                      <label className="form-label" htmlFor="recepcion-cantidad">
                        Cantidad recibida ({lineaSel.unidad})
                      </label>
                      <input
                        id="recepcion-cantidad"
                        className="form-control"
                        type="number"
                        inputMode="decimal"
                        min="0.001"
                        max={lineaSel.cantidadPendiente}
                        step="0.001"
                        placeholder={`Máximo ${formatearCantidad(lineaSel.cantidadPendiente)}`}
                        value={cantidadTexto}
                        autoFocus
                        onChange={(e) => {
                          setCantidadTexto(e.target.value);
                          setErrorPaso(null);
                        }}
                      />
                      <span className="form-hint">
                        Debe ser mayor que cero y no superar el pendiente de {formatearCantidad(lineaSel.cantidadPendiente)}{' '}
                        {lineaSel.unidad}. Admite hasta 3 decimales.
                      </span>
                    </div>

                    <div className="form-group">
                      <label className="form-label" htmlFor="recepcion-observacion">
                        Observación (opcional)
                      </label>
                      <textarea
                        id="recepcion-observacion"
                        className="form-control"
                        maxLength={300}
                        placeholder="Ejemplo: entrega parcial en dos vehículos, guía de remisión 001-4521"
                        value={observacion}
                        onChange={(e) => setObservacion(e.target.value)}
                      />
                    </div>

                    <div>
                      <span className="form-label" style={{ display: 'block', marginBottom: 6 }}>
                        Efecto en el inventario antes de confirmar
                      </span>
                      <div className="preview-grid">
                        <div className="preview-item">
                          <span>Saldo lógico actual</span>
                          <strong>
                            {formatearCantidad(saldoActual)} {lineaSel.unidad}
                          </strong>
                        </div>
                        <div className="preview-item highlight">
                          <span>Saldo después de recibir</span>
                          <strong>
                            {saldoDespues !== null ? `${formatearCantidad(saldoDespues)} ${lineaSel.unidad}` : '—'}
                          </strong>
                        </div>
                        <div className="preview-item good">
                          <span>Disponible para venta después</span>
                          <strong>
                            {disponibleDespues !== null ? `${formatearCantidad(disponibleDespues)} ${lineaSel.unidad}` : '—'}
                          </strong>
                        </div>
                      </div>
                      {existenciaSel?.enRevision && existenciaSel.enRevision > 0 ? (
                        <div className="form-hint" style={{ marginTop: 6 }}>
                          El producto mantiene {formatearCantidad(existenciaSel.enRevision)} {lineaSel.unidad} en revisión física, que no se
                          suman al disponible para venta.
                        </div>
                      ) : null}
                    </div>

                    {existenciaSel?.alertaStockBajo ? (
                      <div className="alert-box alert-warn" style={{ marginBottom: 0 }}>
                        <strong>Alerta de stock bajo activa:</strong> el disponible para venta es{' '}
                        {formatearCantidad(existenciaSel.disponibleVenta)} {lineaSel.unidad} y el umbral es{' '}
                        {formatearCantidad(existenciaSel.umbralCritico ?? 0)} {lineaSel.unidad}. La alerta se resolverá automáticamente si
                        el disponible para venta supera el umbral después de esta recepción.
                      </div>
                    ) : null}

                    {errorPaso ? (
                      <div className="alert-box alert-err" style={{ marginBottom: 0 }} role="alert">
                        {errorPaso}
                      </div>
                    ) : null}

                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          setErrorPaso(null);
                          setPaso(1);
                        }}
                      >
                        <span aria-hidden="true">←</span> Volver
                      </button>
                      <button type="submit" className="btn btn-primary">
                        Revisar y confirmar <span aria-hidden="true">→</span>
                      </button>
                    </div>
                  </form>
                ) : null}

                {paso === 3 && idMov && cantidadNum !== null ? (
                  <div className="stack">
                    <div className="preview-grid">
                      <div className="preview-item highlight">
                        <span>Cantidad a recibir</span>
                        <strong>
                          {formatearCantidad(cantidadNum)} {lineaSel.unidad}
                        </strong>
                      </div>
                      <div className="preview-item">
                        <span>Saldo lógico</span>
                        <strong>
                          {formatearCantidad(saldoActual)} → {formatearCantidad(saldoActual + cantidadNum)}
                        </strong>
                      </div>
                      <div className="preview-item">
                        <span>Pendiente de la línea</span>
                        <strong>
                          {formatearCantidad(lineaSel.cantidadPendiente)} →{' '}
                          {formatearCantidad(Math.max(0, lineaSel.cantidadPendiente - cantidadNum))}
                        </strong>
                      </div>
                    </div>

                    <div className="info-panel">
                      <strong>Identificador de la operación:</strong>{' '}
                      <span className="mono" id="recepcion-id-mov">
                        {idMov}
                      </span>
                      <br />
                      <strong>Orden de compra:</strong> {ordenSel.idOc} ({ordenSel.proveedor}) · <strong>Línea:</strong> {lineaSel.numLinea} ·{' '}
                      <strong>Producto:</strong> {lineaSel.sku} — {lineaSel.producto}
                      <br />
                      <strong>Precio unitario histórico:</strong> {formatearMoneda(lineaSel.precioUnitario)} ·{' '}
                      <strong>Observación:</strong> {observacion.trim() || 'Sin observación'}
                      <br />
                      <strong>Estado resultante de la orden:</strong>{' '}
                      {lineaSel.cantidadPendiente - cantidadNum <= 1e-9 ? 'Cerrada' : 'Recepción parcial'} ·{' '}
                      <strong>Alerta de stock:</strong>{' '}
                      {existenciaSel?.alertaStockBajo
                        ? saldoActual + cantidadNum - enRevisionActual > (existenciaSel.umbralCritico ?? 0)
                          ? 'se resolverá al superar el umbral'
                          : 'se mantendrá activa'
                        : 'sin alerta activa'}
                    </div>

                    <div className="alert-box alert-info" style={{ marginBottom: 0 }}>
                      <strong>Operación idempotente.</strong> Este identificador viaja con la solicitud. Si la respuesta se pierde o la
                      conexión falla, reintentar o consultar el movimiento con el mismo identificador nunca duplica el ingreso.
                    </div>

                    {fase === 'recuperando' ? (
                      <div className="alert-box alert-warn" style={{ marginBottom: 0 }} role="status">
                        <strong>Se perdió la respuesta.</strong> Verificando si la recepción quedó registrada (intento{' '}
                        {intentoRecuperacion} de {INTENTOS_RECUPERACION})…
                      </div>
                    ) : null}

                    {fase === 'incierto' && errorPaso ? (
                      <div className="alert-box alert-warn" style={{ marginBottom: 0 }} role="alert">
                        <strong>No se pudo confirmar el resultado.</strong> {errorPaso}
                        <br />
                        El identificador <span className="mono">{idMov}</span> se conserva: reintentar con él no duplicará el ingreso.
                      </div>
                    ) : null}

                    {fase === 'editar' && errorPaso ? (
                      <div className="alert-box alert-err" style={{ marginBottom: 0 }} role="alert">
                        {errorPaso}
                      </div>
                    ) : null}

                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      {fase === 'incierto' ? (
                        <>
                          <button
                            type="button"
                            className="btn"
                            onClick={() => {
                              setFase('editar');
                              setErrorPaso(null);
                              setPaso(2);
                              setIdMov(null);
                            }}
                          >
                            <span aria-hidden="true">←</span> Volver y corregir
                          </button>
                          <div className="row">
                            <button type="button" className="btn btn-navy" onClick={() => void intentarRecuperar(idMov)}>
                              <Icono nombre="refrescar" size={14} /> Verificar nuevamente
                            </button>
                            <button type="button" className="btn btn-primary" onClick={() => void confirmar()}>
                              <Icono nombre="recepcion" size={14} /> Reintentar confirmación
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn"
                            disabled={fase !== 'editar'}
                            onClick={() => {
                              setPaso(2);
                              setIdMov(null);
                              setErrorPaso(null);
                            }}
                          >
                            <span aria-hidden="true">←</span> Volver
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={fase !== 'editar'}
                            onClick={() => void confirmar()}
                          >
                            <Icono nombre="check" size={14} />
                            {fase === 'confirmando'
                              ? 'Registrando recepción…'
                              : fase === 'recuperando'
                                ? 'Verificando registro…'
                                : 'Confirmar recepción'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Órdenes de compra</div>
            <div className="card-desc">
              El estado avanza de Emitida a Recepción parcial o Cerrada según las unidades pendientes. El precio de cada línea se conserva
              como costo histórico del ingreso.
            </div>
          </div>
          <span className="badge badge-muted">{ordenes.length} orden(es)</span>
        </div>

        {cargando && ordenes.length === 0 ? (
          <div>
            <div className="skeleton" style={{ width: '100%' }} />
            <div className="skeleton" style={{ width: '85%' }} />
          </div>
        ) : null}

        {!cargando && ordenes.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icono nombre="documento" size={20} />
            </div>
            <h3>Aún no hay órdenes de compra</h3>
            <p>Cuando Compras emita una orden, aparecerá aquí con sus líneas y el avance de recepción.</p>
          </div>
        ) : null}

        {ordenes.length > 0 ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Orden</th>
                  <th>Proveedor</th>
                  <th>Estado</th>
                  <th>Líneas y avance de recepción</th>
                  <th>Emitida</th>
                </tr>
              </thead>
              <tbody>
                {ordenes.map((o) => (
                  <tr key={o.idOc}>
                    <td>
                      <div className="cell-main mono">{o.idOc}</div>
                      <div className="cell-sub">{o.emitidaPor}</div>
                    </td>
                    <td>
                      <div>{o.proveedor}</div>
                      <div className="cell-sub">{o.ubicacion}</div>
                    </td>
                    <td>
                      <span className={`badge ${claseEstado(o.estado)}`}>{ETIQUETA_ESTADO_OC[o.estado]}</span>
                      <div className="cell-sub">{DESCRIPCION_ESTADO_OC[o.estado]}</div>
                    </td>
                    <td>
                      {o.lineas.map((l) => (
                        <div key={l.numLinea} style={{ marginBottom: 6 }}>
                          <div style={{ fontWeight: 700, color: 'var(--navy-900)' }}>
                            <span className="mono">{l.sku}</span> · {l.producto}
                          </div>
                          <div className="cell-sub">
                            Recibidas {formatearCantidad(l.cantidadRecibida)} de {formatearCantidad(l.cantidadOrdenada)} {l.unidad} ·
                            Pendientes {formatearCantidad(l.cantidadPendiente)} {l.unidad} · Precio {formatearMoneda(l.precioUnitario)}
                          </div>
                        </div>
                      ))}
                      {o.observacion ? <div className="cell-sub">Observación: {o.observacion}</div> : null}
                    </td>
                    <td className="nowrap">{formatearFechaHora(o.emitidaEn)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      {esDemo && puedeRegistrar ? (
        <div className="info-panel">
          <strong>Modo demostración:</strong> active «Simular pérdida de respuesta en la próxima recepción o salida» en el menú lateral y
          confirme una recepción para ver cómo la interfaz recupera el resultado sin duplicar el ingreso.
        </div>
      ) : null}

      {modalOrden ? (
        <ModalNuevaOrden
          productos={existencias}
          onClose={() => setModalOrden(false)}
          onCreada={(orden) => {
            setModalOrden(false);
            notificarCambio();
            void cargar();
            if (puedeRegistrar) {
              limpiarWizard();
              setIdOcSel(orden.idOc);
              const primera = orden.lineas.find((l) => l.cantidadPendiente > 0);
              setNumLineaSel(primera?.numLinea ?? null);
            }
            toast.ok(`Orden de compra ${orden.idOc} emitida a ${orden.proveedor} por un total de ${orden.lineas.length} línea(s).`);
          }}
        />
      ) : null}
    </div>
  );
}

/* ───────────────────────── Modal de nueva orden ───────────────────────── */

interface LineaFormulario {
  sku: string;
  cantidad: string;
  precio: string;
}

function ModalNuevaOrden({
  productos,
  onClose,
  onCreada,
}: {
  productos: ExistenciaItem[];
  onClose: () => void;
  onCreada: (orden: OrdenCompra) => void;
}) {
  const { cliente } = useApp();
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [cargandoProv, setCargandoProv] = useState(true);
  const [errorProv, setErrorProv] = useState<string | null>(null);
  const [idProveedor, setIdProveedor] = useState('');
  const [observacion, setObservacion] = useState('');
  const [lineas, setLineas] = useState<LineaFormulario[]>([{ sku: '', cantidad: '', precio: '' }]);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cargarProveedores = useCallback(async () => {
    setCargandoProv(true);
    setErrorProv(null);
    try {
      const lista = await cliente.listarProveedores();
      setProveedores(lista);
      setIdProveedor((actual) => actual || (lista[0] ? String(lista[0].id) : ''));
    } catch (e) {
      setErrorProv(mensajeDeError(e));
    } finally {
      setCargandoProv(false);
    }
  }, [cliente]);

  useEffect(() => {
    void cargarProveedores();
  }, [cargarProveedores]);

  const actualizarLinea = (indice: number, cambio: Partial<LineaFormulario>) => {
    setLineas((prev) => prev.map((l, i) => (i === indice ? { ...l, ...cambio } : l)));
    setError(null);
  };

  const enviar = async () => {
    setError(null);
    if (!idProveedor) {
      setError('Seleccione un proveedor.');
      return;
    }
    if (lineas.length === 0) {
      setError('Agregue al menos una línea a la orden.');
      return;
    }
    const construidas: NuevaOrdenCompraInput['lineas'] = [];
    for (const [indice, l] of lineas.entries()) {
      if (!l.sku) {
        setError(`Seleccione el producto de la línea ${indice + 1}.`);
        return;
      }
      const cantidad = Number(l.cantidad.replace(',', '.'));
      const precio = Number(l.precio.replace(',', '.'));
      if (!Number.isFinite(cantidad) || cantidad <= 0) {
        setError(`La cantidad de la línea ${indice + 1} debe ser mayor que cero.`);
        return;
      }
      if (!Number.isFinite(precio) || precio < 0) {
        setError(`El precio unitario de la línea ${indice + 1} debe ser un número mayor o igual a cero.`);
        return;
      }
      construidas.push({ sku: l.sku, cantidad, precioUnitario: precio });
    }
    setEnviando(true);
    try {
      const orden = await cliente.emitirOrdenCompra({
        idProveedor: Number(idProveedor),
        observacion: observacion.trim() || undefined,
        lineas: construidas,
      });
      onCreada(orden);
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Modal
      titulo="Emitir nueva orden de compra"
      subtitulo="La orden se crea en estado Emitida, lista para recibir total o parcialmente."
      ancho="ancho"
      onClose={() => (enviando ? undefined : onClose())}
      footer={
        <>
          <button type="button" className="btn" disabled={enviando} onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={enviando || cargandoProv || Boolean(errorProv)} onClick={() => void enviar()}>
            {enviando ? 'Emitiendo…' : 'Emitir orden de compra'}
          </button>
        </>
      }
    >
      {errorProv ? (
        <div className="alert-box alert-err" role="alert">
          <strong>No se pudieron cargar los proveedores.</strong> {errorProv}
          <div style={{ marginTop: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => void cargarProveedores()}>
              <Icono nombre="refrescar" size={13} /> Reintentar
            </button>
          </div>
        </div>
      ) : null}

      <div className="grid-2">
        <div className="form-group">
          <label className="form-label" htmlFor="nueva-orden-proveedor">
            Proveedor
          </label>
          <select
            id="nueva-orden-proveedor"
            className="form-control"
            value={idProveedor}
            disabled={cargandoProv || enviando}
            onChange={(e) => {
              setIdProveedor(e.target.value);
              setError(null);
            }}
          >
            {cargandoProv ? <option value="">Cargando proveedores…</option> : null}
            {proveedores.map((p) => (
              <option key={p.id} value={p.id}>
                {p.razonSocial} · RUC {p.ruc}
              </option>
            ))}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="nueva-orden-observacion">
            Observación (opcional)
          </label>
          <input
            id="nueva-orden-observacion"
            className="form-control"
            maxLength={500}
            placeholder="Ejemplo: reposición mensual de cemento"
            value={observacion}
            disabled={enviando}
            onChange={(e) => setObservacion(e.target.value)}
          />
        </div>
      </div>

      <div className="form-group">
        <div className="row-between">
          <span className="form-label">Líneas de la orden</span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={enviando || lineas.length >= 30}
            onClick={() => setLineas((prev) => [...prev, { sku: '', cantidad: '', precio: '' }])}
          >
            <Icono nombre="mas" size={13} /> Agregar línea
          </button>
        </div>
        <div className="stack">
          {lineas.map((linea, indice) => (
            <div
              key={indice}
              style={{
                border: '1px solid var(--slate-200)',
                borderRadius: 10,
                padding: 10,
                background: 'var(--slate-50)',
              }}
            >
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <div className="form-group" style={{ flex: '2 1 220px' }}>
                  <label className="form-label" htmlFor={`linea-sku-${indice}`}>
                    Producto · línea {indice + 1}
                  </label>
                  <select
                    id={`linea-sku-${indice}`}
                    className="form-control"
                    value={linea.sku}
                    disabled={enviando}
                    onChange={(e) => actualizarLinea(indice, { sku: e.target.value })}
                  >
                    <option value="">Seleccione un producto…</option>
                    {productos.map((p) => (
                      <option key={p.sku} value={p.sku}>
                        {p.sku} · {p.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-group" style={{ flex: '1 1 110px' }}>
                  <label className="form-label" htmlFor={`linea-cantidad-${indice}`}>
                    Cantidad
                  </label>
                  <input
                    id={`linea-cantidad-${indice}`}
                    className="form-control"
                    type="number"
                    min="0.001"
                    step="0.001"
                    placeholder="0"
                    value={linea.cantidad}
                    disabled={enviando}
                    onChange={(e) => actualizarLinea(indice, { cantidad: e.target.value })}
                  />
                </div>
                <div className="form-group" style={{ flex: '1 1 130px' }}>
                  <label className="form-label" htmlFor={`linea-precio-${indice}`}>
                    Precio unitario (S/)
                  </label>
                  <input
                    id={`linea-precio-${indice}`}
                    className="form-control"
                    type="number"
                    min="0"
                    step="0.001"
                    placeholder="0.000"
                    value={linea.precio}
                    disabled={enviando}
                    onChange={(e) => actualizarLinea(indice, { precio: e.target.value })}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  aria-label={`Quitar línea ${indice + 1}`}
                  title="Quitar línea"
                  disabled={enviando || lineas.length <= 1}
                  onClick={() => setLineas((prev) => prev.filter((_, i) => i !== indice))}
                >
                  <Icono nombre="basura" size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
        <span className="form-hint">
          Un producto no puede repetirse en la misma orden. El precio unitario queda guardado en la línea como costo histórico para las
          recepciones.
        </span>
      </div>

      {error ? (
        <div className="alert-box alert-err" style={{ marginBottom: 0 }} role="alert">
          {error}
        </div>
      ) : null}
    </Modal>
  );
}
