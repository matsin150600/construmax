'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  formatearCantidad,
  formatearFechaHora,
  type Discrepancia,
  type ExistenciaItem,
  type ExistenciasRespuesta,
} from '@construmax/domain';
import { mensajeDeError } from '@/lib/api-client';
import { Modal } from '../Modal';
import { Icono } from '../icons';
import { useApp, useToast } from '../providers';

export function ExistenciasView() {
  const { cliente, usuario, version, notificarCambio } = useApp();
  const toast = useToast();
  const [datos, setDatos] = useState<ExistenciasRespuesta | null>(null);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState('');
  const [itemConteo, setItemConteo] = useState<ExistenciaItem | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    setErrorCarga(null);
    try {
      const respuesta = await cliente.listarExistencias();
      setDatos(respuesta);
    } catch (error) {
      setErrorCarga(mensajeDeError(error));
    } finally {
      setCargando(false);
    }
  }, [cliente]);

  useEffect(() => {
    void cargar();
  }, [cargar, version]);

  const items = useMemo(() => datos?.items ?? [], [datos]);
  const filtrados = useMemo(() => {
    const termino = busqueda.trim().toLowerCase();
    if (!termino) return items;
    return items.filter(
      (i) =>
        i.sku.toLowerCase().includes(termino) ||
        i.nombre.toLowerCase().includes(termino) ||
        i.categoria.toLowerCase().includes(termino),
    );
  }, [items, busqueda]);

  const alertas = items.filter((i) => i.alertaStockBajo);
  const enRevision = items.filter((i) => i.enRevision > 0);
  const sinMovimientos = items.filter((i) => i.sinMovimientos);
  const puedeContar = usuario.rol === 'ALMACEN' || usuario.rol === 'ADMIN';

  const alRegistrarConteo = () => {
    notificarCambio();
    void cargar();
  };

  return (
    <div>
      <div className="grid-4" style={{ marginBottom: 18 }}>
        <div className="kpi-card">
          <div className="kpi-label">Productos en catálogo</div>
          <div className="kpi-val">{cargando && !datos ? '…' : items.length}</div>
          <div className="kpi-note">Productos activos en {datos?.ubicacion.nombre ?? 'la ubicación principal'}</div>
        </div>
        <div className={`kpi-card ${alertas.length > 0 ? 'highlight-red' : ''}`}>
          <div className="kpi-label">Alertas de stock bajo</div>
          <div className="kpi-val">{cargando && !datos ? '…' : alertas.length}</div>
          <div className="kpi-note">{alertas.length > 0 ? 'Requieren reposición o seguimiento' : 'Sin alertas activas'}</div>
        </div>
        <div className={`kpi-card ${enRevision.length > 0 ? 'highlight-amber' : ''}`}>
          <div className="kpi-label">Productos en revisión física</div>
          <div className="kpi-val">{cargando && !datos ? '…' : enRevision.length}</div>
          <div className="kpi-note">Unidades bloqueadas para venta hasta su resolución</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Productos sin movimientos</div>
          <div className="kpi-val">{cargando && !datos ? '…' : sinMovimientos.length}</div>
          <div className="kpi-note">Sin saldo ni parámetros registrados</div>
        </div>
      </div>

      {alertas.length > 0 ? (
        <div className="alert-box alert-err" role="status">
          <strong>
            <Icono nombre="alerta" size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
            Stock bajo:
          </strong>{' '}
          {alertas.map((a) => (
            <span key={a.sku}>
              {a.sku} ({a.nombre}) tiene {formatearCantidad(a.disponibleVenta)} {a.unidad} disponibles para venta frente a un umbral de{' '}
              {formatearCantidad(a.umbralCritico ?? 0)} {a.unidad}.{' '}
            </span>
          ))}
          Consulte la sección Reposición para ver la sugerencia de compra calculada.
        </div>
      ) : null}

      {enRevision.length > 0 ? (
        <div className="alert-box alert-warn" role="status">
          <strong>Revisión física en curso:</strong>{' '}
          {enRevision.map((i) => (
            <span key={i.sku}>
              {i.sku} tiene {formatearCantidad(i.enRevision)} {i.unidad} en revisión física que no están disponibles para venta. El saldo
              lógico es {formatearCantidad(i.saldoLogico)} {i.unidad} y el disponible para venta es {formatearCantidad(i.disponibleVenta)}{' '}
              {i.unidad}.{' '}
            </span>
          ))}
        </div>
      ) : null}

      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Existencias por producto</div>
            <div className="card-desc">
              {datos?.ubicacion.nombre ?? 'Bodega Central'} · el disponible para venta es el saldo lógico menos las unidades en revisión
              física. Actualizado: {formatearFechaHora(datos?.actualizadoEn)}.
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void cargar()} disabled={cargando}>
            <Icono nombre="refrescar" size={13} /> Actualizar
          </button>
        </div>

        <div className="toolbar">
          <div className="search-box">
            <Icono nombre="buscar" size={15} />
            <label htmlFor="buscar-existencias" className="form-label" style={{ position: 'absolute', left: -9999 }}>
              Buscar producto
            </label>
            <input
              id="buscar-existencias"
              className="form-control"
              type="search"
              placeholder="Buscar por código, producto o categoría…"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
          </div>
          {busqueda ? (
            <button type="button" className="btn" onClick={() => setBusqueda('')}>
              Limpiar búsqueda
            </button>
          ) : null}
        </div>

        {errorCarga ? (
          <div className="alert-box alert-err" role="alert">
            <strong>No se pudieron cargar las existencias.</strong> {errorCarga}
            <div style={{ marginTop: 8 }}>
              <button type="button" className="btn btn-sm" onClick={() => void cargar()}>
                <Icono nombre="refrescar" size={13} /> Reintentar
              </button>
            </div>
          </div>
        ) : null}

        {cargando && !datos ? (
          <div>
            <div className="skeleton" style={{ width: '100%' }} />
            <div className="skeleton" style={{ width: '92%' }} />
            <div className="skeleton" style={{ width: '96%' }} />
            <div className="skeleton" style={{ width: '88%' }} />
          </div>
        ) : null}

        {!errorCarga && datos && filtrados.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icono nombre="buscar" size={20} />
            </div>
            <h3>Sin resultados para «{busqueda.trim()}»</h3>
            <p>No se encontraron productos cuyo código, nombre o categoría coincida con la búsqueda.</p>
            <button type="button" className="btn btn-primary" onClick={() => setBusqueda('')}>
              Limpiar filtros
            </button>
          </div>
        ) : null}

        {!errorCarga && datos && filtrados.length > 0 ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Categoría</th>
                  <th className="text-right">Saldo lógico</th>
                  <th className="text-right">En revisión física</th>
                  <th className="text-right">Disponible para venta</th>
                  <th className="text-right">En tránsito</th>
                  <th>Estado</th>
                  {puedeContar ? <th>Acciones</th> : null}
                </tr>
              </thead>
              <tbody>
                {filtrados.map((item) => {
                  const sin = item.sinMovimientos;
                  return (
                    <tr key={item.sku}>
                      <td>
                        <div className="cell-main">{item.nombre}</div>
                        <div className="cell-sub">
                          <span className="mono">{item.sku}</span> · Unidad: {item.unidad}
                        </div>
                      </td>
                      <td>{item.categoria}</td>
                      {sin ? (
                        <>
                          <td className="text-right strike">—</td>
                          <td className="text-right strike">—</td>
                          <td className="text-right strike">—</td>
                          <td className="text-right strike">—</td>
                        </>
                      ) : (
                        <>
                          <td className="text-right cell-num">
                            {formatearCantidad(item.saldoLogico)} <span className="muted" style={{ fontWeight: 400 }}>{item.unidad}</span>
                          </td>
                          <td className={`text-right cell-num ${item.enRevision > 0 ? 'neg' : ''}`}>
                            {formatearCantidad(item.enRevision)} <span className="muted" style={{ fontWeight: 400 }}>{item.unidad}</span>
                          </td>
                          <td className="text-right cell-num pos">
                            {formatearCantidad(item.disponibleVenta)} <span className="muted" style={{ fontWeight: 400 }}>{item.unidad}</span>
                          </td>
                          <td className="text-right cell-num">
                            {item.enTransito > 0 ? `+${formatearCantidad(item.enTransito)}` : '0'}{' '}
                            <span className="muted" style={{ fontWeight: 400 }}>{item.unidad}</span>
                          </td>
                        </>
                      )}
                      <td>
                        <div className="row" style={{ gap: 4 }}>
                          {sin ? <span className="badge badge-muted">Sin movimientos registrados</span> : null}
                          {item.alertaStockBajo ? (
                            <span className="badge badge-err">
                              <Icono nombre="alerta" size={11} /> Stock bajo
                            </span>
                          ) : null}
                          {item.enRevision > 0 ? <span className="badge badge-warn">En revisión física</span> : null}
                          {!sin && !item.alertaStockBajo && item.enRevision === 0 ? (
                            <span className="badge badge-ok">Disponible para venta</span>
                          ) : null}
                        </div>
                        {sin ? <div className="cell-sub">Aún no hay movimientos registrados para este producto.</div> : null}
                        {item.ultimoMovimientoEn ? (
                          <div className="cell-sub">Último movimiento: {formatearFechaHora(item.ultimoMovimientoEn)}</div>
                        ) : null}
                      </td>
                      {puedeContar ? (
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={sin}
                            title={sin ? 'El producto no tiene existencias registradas; no es posible contar.' : 'Registrar conteo físico'}
                            onClick={() => setItemConteo(item)}
                          >
                            Conteo físico
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        <div className="info-panel" style={{ marginTop: 14 }}>
          <strong>Lectura del saldo:</strong> el saldo lógico es lo que el sistema tiene registrado; las unidades en revisión física están
          bloqueadas y no se pueden vender. El disponible para venta es el saldo lógico menos las unidades en revisión física. Las unidades
          en tránsito corresponden a órdenes abiertas y no forman parte del saldo hasta su recepción. Los productos sin movimientos no
          muestran saldos ni parámetros estimados.
        </div>
      </div>

      {itemConteo ? (
        <ModalConteo
          item={itemConteo}
          onClose={() => setItemConteo(null)}
          onRegistrado={() => {
            setItemConteo(null);
            alRegistrarConteo();
          }}
        />
      ) : null}
    </div>
  );
}

function ModalConteo({ item, onClose, onRegistrado }: { item: ExistenciaItem; onClose: () => void; onRegistrado: () => void }) {
  const { cliente } = useApp();
  const toast = useToast();
  const [cantidad, setCantidad] = useState('');
  const [observacion, setObservacion] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fisica = Number(cantidad.replace(',', '.'));
  const fisicaValida = cantidad.trim() !== '' && Number.isFinite(fisica) && fisica >= 0;
  const diferencia = fisicaValida ? fisica - item.saldoLogico : null;

  const enviar = async () => {
    setError(null);
    if (!fisicaValida) {
      setError('Ingrese una cantidad física válida (mayor o igual a 0).');
      return;
    }
    setEnviando(true);
    try {
      const disc: Discrepancia = await cliente.registrarConteo({
        sku: item.sku,
        cantidadFisica: fisica,
        observacion: observacion.trim() || undefined,
      });
      if (disc.cantidadEnRevision > 0) {
        toast.warn(
          `Conteo registrado con faltante de ${formatearCantidad(disc.cantidadEnRevision)} ${item.unidad}. Se abrió la revisión física n.º ${disc.id}: esas unidades quedan bloqueadas para venta hasta que Administración la resuelva.`,
        );
      } else {
        toast.ok(
          `Conteo registrado con sobrante de ${formatearCantidad(disc.diferencia)} ${item.unidad}. Se abrió la revisión física n.º ${disc.id}; el saldo lógico se ajustará cuando Administración la resuelva.`,
        );
      }
      onRegistrado();
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Modal
      titulo="Registrar conteo físico"
      subtitulo={`${item.sku} · ${item.nombre}`}
      onClose={() => (enviando ? undefined : onClose())}
      footer={
        <>
          <button type="button" className="btn" disabled={enviando} onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={enviando} onClick={() => void enviar()}>
            {enviando ? 'Registrando…' : 'Registrar conteo'}
          </button>
        </>
      }
    >
      <div className="preview-grid">
        <div className="preview-item">
          <span>Saldo lógico actual</span>
          <strong>{formatearCantidad(item.saldoLogico)} {item.unidad}</strong>
        </div>
        <div className="preview-item">
          <span>En revisión física</span>
          <strong>{formatearCantidad(item.enRevision)} {item.unidad}</strong>
        </div>
        <div className="preview-item highlight">
          <span>Disponible para venta</span>
          <strong>{formatearCantidad(item.disponibleVenta)} {item.unidad}</strong>
        </div>
      </div>

      <div className="form-group">
        <label className="form-label" htmlFor="conteo-cantidad">
          Cantidad física contada ({item.unidad})
        </label>
        <input
          id="conteo-cantidad"
          className="form-control"
          type="number"
          inputMode="decimal"
          min="0"
          step="0.001"
          placeholder={`Ejemplo: ${formatearCantidad(item.saldoLogico)}`}
          value={cantidad}
          autoFocus
          onChange={(e) => {
            setCantidad(e.target.value);
            setError(null);
          }}
        />
        <span className="form-hint">
          {diferencia !== null && Math.abs(diferencia) > 1e-9
            ? diferencia < 0
              ? `Faltante de ${formatearCantidad(Math.abs(diferencia))} ${item.unidad}: esas unidades quedarán en revisión física y bloqueadas para venta.`
              : `Sobrante de ${formatearCantidad(diferencia)} ${item.unidad}: se abrirá una revisión física sin bloquear unidades.`
            : 'Si el conteo coincide con el saldo del sistema, no habrá diferencia que registrar.'}
        </span>
      </div>

      <div className="form-group">
        <label className="form-label" htmlFor="conteo-observacion">
          Observación (opcional)
        </label>
        <textarea
          id="conteo-observacion"
          className="form-control"
          maxLength={300}
          placeholder="Ejemplo: conteo cíclico de cierre de turno"
          value={observacion}
          onChange={(e) => setObservacion(e.target.value)}
        />
      </div>

      {error ? (
        <div className="alert-box alert-err" style={{ marginBottom: 0 }} role="alert">
          {error}
        </div>
      ) : null}

      <div className="info-panel navy">
        Un conteo con diferencia abre una revisión física que solo el Supervisor de Administración puede resolver. Si la revisión aún está
        abierta, no se podrá registrar otro conteo para el mismo producto.
      </div>
    </Modal>
  );
}
