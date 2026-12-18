'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CAMPOS_PARAMETROS,
  ETIQUETA_PRIORIDAD,
  formatearCantidad,
  type CalculoReposicion,
  type CalculoReposicionInput,
  type CampoParametroReposicion,
  type ParametrosReposicion,
  type ReposicionProducto,
} from '@construmax/domain';
import { mensajeDeError } from '@/lib/api-client';
import { Modal } from '../Modal';
import { Icono } from '../icons';
import { useApp, useToast } from '../providers';

type ClaseCard = 'critica' | 'alta' | 'incompleto' | 'ninguna';

function claseDe(item: ReposicionProducto): ClaseCard {
  if (item.calculo.estado === 'DATOS_INCOMPLETOS') return 'incompleto';
  const r = item.calculo.resultado;
  if (!r || r.sugerencia === 'NO_REQUIERE_COMPRA') return 'ninguna';
  return r.prioridad === 'CRITICA' ? 'critica' : 'alta';
}

function campoPositivo(campo: CampoParametroReposicion): boolean {
  return campo === 'demandaDiaria' || campo === 'plazoEntregaDias' || campo === 'multiplo';
}

const CAMPOS_POSICION: Array<{ campo: 'disponibleVenta' | 'enTransito' | 'reservado'; etiqueta: string; ayuda: string }> = [
  { campo: 'disponibleVenta', etiqueta: 'Disponible para venta', ayuda: 'Saldo lógico menos unidades en revisión física.' },
  { campo: 'enTransito', etiqueta: 'En tránsito', ayuda: 'Unidades pendientes de recibir en órdenes abiertas.' },
  { campo: 'reservado', etiqueta: 'Reservado', ayuda: 'Unidades comprometidas con pedidos de clientes.' },
];

export function ReposicionView() {
  const { cliente, usuario, version, notificarCambio } = useApp();
  const toast = useToast();
  const puedeEditar = usuario.rol === 'COMPRAS' || usuario.rol === 'ADMIN';

  const [items, setItems] = useState<ReposicionProducto[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [itemEditando, setItemEditando] = useState<ReposicionProducto | null>(null);
  const [simulador, setSimulador] = useState<{ abierto: boolean; base: ReposicionProducto | null }>({
    abierto: false,
    base: null,
  });

  const cargar = useCallback(async () => {
    setCargando(true);
    setErrorCarga(null);
    try {
      const lista = await cliente.listarReposicion();
      setItems(lista);
    } catch (error) {
      setErrorCarga(mensajeDeError(error));
    } finally {
      setCargando(false);
    }
  }, [cliente]);

  useEffect(() => {
    void cargar();
  }, [cargar, version]);

  const resumen = useMemo(() => {
    let comprar = 0;
    let criticas = 0;
    let incompletos = 0;
    let sinCompra = 0;
    for (const i of items) {
      if (i.calculo.estado === 'DATOS_INCOMPLETOS') {
        incompletos += 1;
      } else if (i.calculo.resultado?.sugerencia === 'SUGERIR_COMPRA') {
        comprar += 1;
        if (i.calculo.resultado.prioridad === 'CRITICA') criticas += 1;
      } else {
        sinCompra += 1;
      }
    }
    return { comprar, criticas, incompletos, sinCompra };
  }, [items]);

  return (
    <div>
      <div className="grid-4" style={{ marginBottom: 18 }}>
        <div className={`kpi-card ${resumen.comprar > 0 ? 'highlight-orange' : ''}`}>
          <div className="kpi-label">Productos que requieren compra</div>
          <div className="kpi-val">{cargando && items.length === 0 ? '…' : resumen.comprar}</div>
          <div className="kpi-note">La posición está en o por debajo del punto de pedido</div>
        </div>
        <div className={`kpi-card ${resumen.criticas > 0 ? 'highlight-red' : ''}`}>
          <div className="kpi-label">Prioridad crítica</div>
          <div className="kpi-val">{cargando && items.length === 0 ? '…' : resumen.criticas}</div>
          <div className="kpi-note">Posición en o por debajo del umbral crítico</div>
        </div>
        <div className={`kpi-card ${resumen.incompletos > 0 ? 'highlight-amber' : ''}`}>
          <div className="kpi-label">Con datos incompletos</div>
          <div className="kpi-val">{cargando && items.length === 0 ? '…' : resumen.incompletos}</div>
          <div className="kpi-note">Sin sugerencia: falta registrar parámetros</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Sin compra requerida</div>
          <div className="kpi-val">{cargando && items.length === 0 ? '…' : resumen.sinCompra}</div>
          <div className="kpi-note">La posición supera el punto de pedido</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Sugerencias de reposición por producto</div>
            <div className="card-desc">
              La posición de stock es el disponible para venta más lo que está en tránsito, menos lo reservado. El punto de pedido y el
              nivel objetivo se calculan con los parámetros guardados de cada producto y ubicación. Ningún dato faltante se estima.
            </div>
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn-sm btn-navy"
              onClick={() => setSimulador({ abierto: true, base: null })}
            >
              <Icono nombre="calculadora" size={13} /> Simulador
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void cargar()} disabled={cargando}>
              <Icono nombre="refrescar" size={13} /> Actualizar
            </button>
          </div>
        </div>

        {errorCarga ? (
          <div className="alert-box alert-err" role="alert">
            <strong>No se pudieron cargar las sugerencias de reposición.</strong> {errorCarga}
            <div style={{ marginTop: 8 }}>
              <button type="button" className="btn btn-sm" onClick={() => void cargar()}>
                <Icono nombre="refrescar" size={13} /> Reintentar
              </button>
            </div>
          </div>
        ) : null}

        {cargando && items.length === 0 ? (
          <div>
            <div className="skeleton" style={{ width: '100%' }} />
            <div className="skeleton" style={{ width: '90%' }} />
            <div className="skeleton" style={{ width: '95%' }} />
          </div>
        ) : null}

        {!cargando && !errorCarga && items.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icono nombre="calculadora" size={22} />
            </div>
            <h3>No hay productos con datos suficientes para evaluar reposición</h3>
            <p>
              La reposición se calcula para productos con saldo, parámetros registrados u órdenes de compra en la ubicación principal.
            </p>
          </div>
        ) : null}
      </div>

      {items.length > 0 ? (
        <div className="stack" style={{ marginTop: 16 }}>
          {items.map((item) => {
            const clase = claseDe(item);
            const calc = item.calculo;
            const r = calc.resultado;
            const posicion = item.posicion.disponibleVenta + item.posicion.enTransito - item.posicion.reservado;
            const sinParametros = item.parametros === null;
            return (
              <article key={item.sku} className={`repo-card ${clase}`}>
                <div className="repo-head">
                  <div>
                    <div className="repo-title">
                      <span className="mono">{item.sku}</span> · {item.nombre}
                    </div>
                    <div className="repo-sub">
                      Unidad: {item.unidad} · Bodega Central
                      {item.alertaStockBajo ? ' · Alerta de stock bajo activa' : ''}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {calc.estado === 'DATOS_INCOMPLETOS' ? (
                      <span className="badge badge-warn">Datos incompletos</span>
                    ) : r?.sugerencia === 'SUGERIR_COMPRA' ? (
                      <span className={`badge ${r.prioridad === 'CRITICA' ? 'badge-err' : 'badge-orange'}`}>
                        {r.prioridad === 'CRITICA' ? 'Prioridad crítica' : 'Prioridad alta'}
                      </span>
                    ) : (
                      <span className="badge badge-ok">No requiere compra</span>
                    )}
                    {item.alertaStockBajo ? (
                      <span className="badge badge-err">
                        <Icono nombre="alerta" size={11} /> Stock bajo
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="repo-position">
                  <span className="pos-pill">
                    Disponible para venta <strong>{formatearCantidad(item.posicion.disponibleVenta)}</strong> {item.unidad}
                  </span>
                  <span className="pos-pill">
                    En tránsito <strong>+{formatearCantidad(item.posicion.enTransito)}</strong> {item.unidad}
                  </span>
                  <span className="pos-pill">
                    Reservado <strong>−{formatearCantidad(item.posicion.reservado)}</strong> {item.unidad}
                  </span>
                  <span className="pos-pill" style={{ background: 'var(--navy-50, #eff6ff)', borderColor: '#bfdbfe' }}>
                    Posición <strong>{formatearCantidad(posicion)}</strong> {item.unidad}
                  </span>
                </div>

                {calc.estado === 'CALCULADO' && r ? (
                  <>
                    <div className="repo-metrics">
                      <div className="repo-metric">
                        <span>Punto de pedido</span>
                        <strong>{formatearCantidad(r.puntoPedido)}</strong>
                      </div>
                      <div className="repo-metric">
                        <span>Nivel objetivo</span>
                        <strong>{formatearCantidad(r.nivelObjetivo)}</strong>
                      </div>
                      <div className="repo-metric">
                        <span>Brecha</span>
                        <strong>{formatearCantidad(r.brecha)}</strong>
                      </div>
                      <div className="repo-metric">
                        <span>Cantidad sugerida</span>
                        <strong>{formatearCantidad(r.cantidadSugerida)}</strong>
                      </div>
                    </div>

                    {r.sugerencia === 'SUGERIR_COMPRA' ? (
                      <div className={`repo-suggestion buy ${r.prioridad === 'CRITICA' ? 'critica' : ''}`}>
                        <div>
                          <strong>
                            Comprar {formatearCantidad(r.cantidadSugerida)} {item.unidad}
                          </strong>{' '}
                          · Prioridad {ETIQUETA_PRIORIDAD[r.prioridad].toLowerCase()}.
                          {r.prioridad === 'CRITICA'
                            ? ' La posición está en o por debajo del umbral crítico.'
                            : ' La posición está en o por debajo del punto de pedido.'}{' '}
                          La brecha es {formatearCantidad(r.brecha)} {item.unidad} y la cantidad sugerida respeta el lote mínimo y el múltiplo de
                          compra.
                        </div>
                      </div>
                    ) : (
                      <div className="repo-suggestion ok">
                        <div>
                          <strong>No requiere compra</strong> · La posición ({formatearCantidad(r.posicion)} {item.unidad}) supera el punto de
                          pedido ({formatearCantidad(r.puntoPedido)} {item.unidad}).
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="alert-box alert-warn" style={{ marginBottom: 0 }}>
                    <strong>No se puede calcular la reposición.</strong>{' '}
                    {calc.mensaje ?? 'Faltan datos obligatorios para este producto.'}
                    {!sinParametros && calc.faltantes.length > 0 ? (
                      <div className="chip-list" style={{ marginTop: 8 }}>
                        {calc.faltantes.map((f) => (
                          <span key={`${f.campo}-${f.etiqueta}`} className="badge badge-warn">
                            Falta: {f.etiqueta}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {sinParametros ? (
                      <div className="form-hint" style={{ marginTop: 6 }}>
                        Este producto no tiene parámetros de reposición registrados. No se muestran estimaciones.
                      </div>
                    ) : null}
                  </div>
                )}

                <div className="repo-params">
                  {item.parametros ? (
                    <>
                      <b>Demanda diaria:</b> {formatearCantidad(item.parametros.demandaDiaria)} {item.unidad}/día · <b>Plazo de entrega:</b>{' '}
                      {item.parametros.plazoEntregaDias !== null
                        ? `${formatearCantidad(item.parametros.plazoEntregaDias)} días`
                        : 'sin registrar'}{' '}
                      · <b>Stock de seguridad:</b> {formatearCantidad(item.parametros.stockSeguridad)} {item.unidad} ·{' '}
                      <b>Cobertura adicional:</b> {formatearCantidad(item.parametros.coberturaAdicionalDias)} días ·{' '}
                      <b>Umbral crítico:</b>{' '}
                      {item.parametros.umbralCritico !== null
                        ? `${formatearCantidad(item.parametros.umbralCritico)} ${item.unidad}`
                        : 'sin registrar'}{' '}
                      · <b>Lote mínimo:</b> {formatearCantidad(item.parametros.loteMinimo)} {item.unidad} · <b>Múltiplo:</b>{' '}
                      {formatearCantidad(item.parametros.multiplo)}
                    </>
                  ) : (
                    <>
                      <b>Parámetros de reposición:</b> sin registrar para este producto y ubicación.
                    </>
                  )}
                </div>

                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setSimulador({ abierto: true, base: item })}
                  >
                    <Icono nombre="calculadora" size={13} /> Simular con estos datos
                  </button>
                  {puedeEditar ? (
                    <button
                      type="button"
                      className={`btn btn-sm ${calc.estado === 'DATOS_INCOMPLETOS' ? 'btn-primary' : ''}`}
                      onClick={() => setItemEditando(item)}
                    >
                      {calc.estado === 'DATOS_INCOMPLETOS' ? 'Completar datos' : 'Editar parámetros'}
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : null}

      <div className="info-panel" style={{ marginTop: 16 }}>
        <strong>Cómo se calcula:</strong> Punto de pedido = demanda diaria × plazo de entrega + stock de seguridad. Nivel objetivo = punto de
        pedido + demanda diaria × cobertura adicional. Si la posición supera el punto de pedido no se sugiere compra; si es igual o menor, se
        sugiere reponer la brecha respetando el lote mínimo y redondeando al múltiplo de compra. Los parámetros los registra el Responsable de
        Compras o el Supervisor de Administración.
      </div>

      {itemEditando ? (
        <ModalParametros
          item={itemEditando}
          onClose={() => setItemEditando(null)}
          onGuardado={(actualizado) => {
            setItemEditando(null);
            notificarCambio();
            const r = actualizado.calculo.resultado;
            toast.ok(
              actualizado.calculo.estado === 'CALCULADO' && r
                ? `Parámetros de ${actualizado.sku} guardados. La sugerencia se recalculó: ${
                    r.sugerencia === 'SUGERIR_COMPRA'
                      ? `comprar ${formatearCantidad(r.cantidadSugerida)} ${actualizado.unidad}.`
                      : 'no requiere compra.'
                  }`
                : `Parámetros de ${actualizado.sku} guardados.`,
            );
          }}
        />
      ) : null}

      {simulador.abierto ? (
        <ModalSimulador base={simulador.base} onClose={() => setSimulador({ abierto: false, base: null })} />
      ) : null}
    </div>
  );
}

/* ───────────────────────── Modal de parámetros ───────────────────────── */

type FormParametros = Record<CampoParametroReposicion, string>;

function ModalParametros({
  item,
  onClose,
  onGuardado,
}: {
  item: ReposicionProducto;
  onClose: () => void;
  onGuardado: (actualizado: ReposicionProducto) => void;
}) {
  const { cliente } = useApp();
  const [valores, setValores] = useState<FormParametros>(() => {
    const inicial = {} as FormParametros;
    for (const { campo } of CAMPOS_PARAMETROS) {
      const v = item.parametros?.[campo];
      inicial[campo] = v === null || v === undefined ? '' : String(v);
    }
    return inicial;
  });
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cambiar = (campo: CampoParametroReposicion, valor: string) => {
    setValores((prev) => ({ ...prev, [campo]: valor }));
    setError(null);
  };

  const enviar = async () => {
    setError(null);
    const parametros = {} as ParametrosReposicion;
    for (const { campo, etiqueta } of CAMPOS_PARAMETROS) {
      const texto = valores[campo].trim().replace(',', '.');
      if (texto === '') {
        setError(`${etiqueta}: el valor es obligatorio para poder calcular la reposición.`);
        return;
      }
      const numero = Number(texto);
      if (!Number.isFinite(numero)) {
        setError(`${etiqueta}: ingrese un número válido.`);
        return;
      }
      const positivo = campoPositivo(campo);
      if (positivo && numero <= 0) {
        setError(`${etiqueta}: debe ser mayor que cero.`);
        return;
      }
      if (!positivo && numero < 0) {
        setError(`${etiqueta}: no puede ser negativo.`);
        return;
      }
      if (Math.abs(numero * 1000 - Math.round(numero * 1000)) > 1e-6) {
        setError(`${etiqueta}: admite como máximo 3 decimales.`);
        return;
      }
      parametros[campo] = numero;
    }
    setEnviando(true);
    try {
      const actualizado = await cliente.guardarParametros(item.sku, parametros);
      onGuardado(actualizado);
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Modal
      titulo={item.parametros ? 'Editar parámetros de reposición' : 'Completar parámetros de reposición'}
      subtitulo={`${item.sku} · ${item.nombre} · Bodega Central`}
      ancho="ancho"
      onClose={() => (enviando ? undefined : onClose())}
      footer={
        <>
          <button type="button" className="btn" disabled={enviando} onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={enviando} onClick={() => void enviar()}>
            {enviando ? 'Guardando…' : 'Guardar parámetros'}
          </button>
        </>
      }
    >
      <div className="info-panel">
        Todos los campos son obligatorios. El cálculo se realiza en el servidor con estos parámetros y la posición de stock vigente.
      </div>

      <div className="grid-2">
        {CAMPOS_PARAMETROS.map(({ campo, etiqueta }) => {
          const positivo = campoPositivo(campo);
          const sufijo =
            campo === 'plazoEntregaDias' || campo === 'coberturaAdicionalDias' ? 'días' : campo === 'demandaDiaria' ? `${item.unidad}/día` : item.unidad;
          return (
            <div className="form-group" key={campo}>
              <label className="form-label" htmlFor={`param-${campo}`}>
                {etiqueta} ({sufijo}){positivo ? ' *' : ''}
              </label>
              <input
                id={`param-${campo}`}
                className="form-control"
                type="number"
                inputMode="decimal"
                min={positivo ? '0.001' : '0'}
                step="0.001"
                disabled={enviando}
                placeholder={positivo ? 'Mayor que cero' : 'Cero o mayor'}
                value={valores[campo]}
                onChange={(e) => cambiar(campo, e.target.value)}
              />
            </div>
          );
        })}
      </div>

      {error ? (
        <div className="alert-box alert-err" style={{ marginBottom: 0 }} role="alert">
          {error}
        </div>
      ) : null}
    </Modal>
  );
}

/* ───────────────────────── Modal simulador ───────────────────────── */

type CampoSimulador = keyof CalculoReposicionInput;
type FormSimulador = Record<CampoSimulador, string>;

function ModalSimulador({ base, onClose }: { base: ReposicionProducto | null; onClose: () => void }) {
  const { cliente } = useApp();
  const [valores, setValores] = useState<FormSimulador>(() => {
    const inicial = {} as FormSimulador;
    for (const { campo } of CAMPOS_POSICION) {
      inicial[campo] = base ? String(base.posicion[campo]) : '';
    }
    for (const { campo } of CAMPOS_PARAMETROS) {
      const v = base?.parametros?.[campo];
      inicial[campo] = v === null || v === undefined ? '' : String(v);
    }
    return inicial;
  });
  const [calculando, setCalculando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<CalculoReposicion | null>(null);

  const cambiar = (campo: CampoSimulador, valor: string) => {
    setValores((prev) => ({ ...prev, [campo]: valor }));
    setError(null);
  };

  const rellenar = (ejemplo: 'compra' | 'faltantes') => {
    setResultado(null);
    setError(null);
    if (ejemplo === 'compra') {
      setValores({
        disponibleVenta: '97',
        enTransito: '0',
        reservado: '0',
        demandaDiaria: '15',
        plazoEntregaDias: '7',
        stockSeguridad: '20',
        coberturaAdicionalDias: '5',
        umbralCritico: '50',
        loteMinimo: '25',
        multiplo: '10',
      });
    } else {
      setValores({
        disponibleVenta: '20',
        enTransito: '0',
        reservado: '0',
        demandaDiaria: '5',
        plazoEntregaDias: '',
        stockSeguridad: '4',
        coberturaAdicionalDias: '',
        umbralCritico: '',
        loteMinimo: '',
        multiplo: '',
      });
    }
  };

  const calcular = async () => {
    setError(null);
    setResultado(null);
    const input = {} as CalculoReposicionInput;
    for (const { campo, etiqueta } of CAMPOS_POSICION) {
      const texto = valores[campo].trim().replace(',', '.');
      const numero = Number(texto);
      if (texto === '' || !Number.isFinite(numero)) {
        setError(`${etiqueta}: ingrese un número mayor o igual a cero.`);
        return;
      }
      if (numero < 0) {
        setError(`${etiqueta}: no puede ser negativo.`);
        return;
      }
      if (Math.abs(numero * 1000 - Math.round(numero * 1000)) > 1e-6) {
        setError(`${etiqueta}: admite como máximo 3 decimales.`);
        return;
      }
      input[campo] = numero;
    }
    for (const { campo, etiqueta } of CAMPOS_PARAMETROS) {
      const texto = valores[campo].trim().replace(',', '.');
      if (texto === '') {
        input[campo] = null;
        continue;
      }
      const numero = Number(texto);
      if (!Number.isFinite(numero)) {
        setError(`${etiqueta}: ingrese un número válido o deje el campo vacío.`);
        return;
      }
      if (campoPositivo(campo) && numero <= 0) {
        setError(`${etiqueta}: debe ser mayor que cero.`);
        return;
      }
      if (!campoPositivo(campo) && numero < 0) {
        setError(`${etiqueta}: no puede ser negativo.`);
        return;
      }
      if (Math.abs(numero * 1000 - Math.round(numero * 1000)) > 1e-6) {
        setError(`${etiqueta}: admite como máximo 3 decimales.`);
        return;
      }
      input[campo] = numero;
    }
    setCalculando(true);
    try {
      const respuesta = await cliente.calcularReposicion(input);
      setResultado(respuesta);
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setCalculando(false);
    }
  };

  const r = resultado?.estado === 'CALCULADO' ? resultado.resultado : null;

  return (
    <Modal
      titulo="Simulador de reposición"
      subtitulo={
        base
          ? `Datos precargados de ${base.sku} · ${base.nombre}. Puede modificarlos antes de calcular.`
          : 'El cálculo se ejecuta en el servidor. Deje un parámetro vacío para ver el estado de datos faltantes.'
      }
      ancho="ancho"
      onClose={() => (calculando ? undefined : onClose())}
      footer={
        <>
          <button type="button" className="btn" disabled={calculando} onClick={onClose}>
            Cerrar
          </button>
          <button type="button" className="btn btn-primary" disabled={calculando} onClick={() => void calcular()}>
            <Icono nombre="calculadora" size={14} />
            {calculando ? 'Calculando…' : 'Calcular sugerencia'}
          </button>
        </>
      }
    >
      <div className="row" style={{ marginBottom: 12 }}>
        <button type="button" className="btn btn-sm" disabled={calculando} onClick={() => rellenar('compra')}>
          Ejemplo: producto por debajo del punto de pedido
        </button>
        <button type="button" className="btn btn-sm" disabled={calculando} onClick={() => rellenar('faltantes')}>
          Ejemplo: datos faltantes
        </button>
      </div>

      <div className="form-label" style={{ marginBottom: 6 }}>
        Posición de stock (obligatoria)
      </div>
      <div className="grid-3" style={{ marginBottom: 6 }}>
        {CAMPOS_POSICION.map(({ campo, etiqueta, ayuda }) => (
          <div className="form-group" key={campo}>
            <label className="form-label" htmlFor={`sim-${campo}`}>
              {etiqueta}
            </label>
            <input
              id={`sim-${campo}`}
              className="form-control"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.001"
              disabled={calculando}
              placeholder="0"
              value={valores[campo]}
              onChange={(e) => cambiar(campo, e.target.value)}
            />
            <span className="form-hint">{ayuda}</span>
          </div>
        ))}
      </div>

      <div className="form-label" style={{ marginBottom: 6 }}>
        Parámetros del producto (opcionales en la simulación; vacío = dato faltante)
      </div>
      <div className="grid-2">
        {CAMPOS_PARAMETROS.map(({ campo, etiqueta }) => (
          <div className="form-group" key={campo}>
            <label className="form-label" htmlFor={`sim-${campo}`}>
              {etiqueta}
            </label>
            <input
              id={`sim-${campo}`}
              className="form-control"
              type="number"
              inputMode="decimal"
              min={campoPositivo(campo) ? '0.001' : '0'}
              step="0.001"
              disabled={calculando}
              placeholder="Sin dato"
              value={valores[campo]}
              onChange={(e) => cambiar(campo, e.target.value)}
            />
          </div>
        ))}
      </div>

      {error ? (
        <div className="alert-box alert-err" role="alert">
          {error}
        </div>
      ) : null}

      {resultado ? (
        <div style={{ marginTop: 8 }}>
          {resultado.estado === 'DATOS_INCOMPLETOS' ? (
            <div className="alert-box alert-warn" style={{ marginBottom: 0 }} role="status">
              <strong>Datos incompletos.</strong> {resultado.mensaje ?? 'Faltan parámetros para calcular la reposición.'}
              <div className="chip-list" style={{ marginTop: 8 }}>
                {resultado.faltantes.map((f) => (
                  <span key={`${f.campo}-${f.etiqueta}`} className="badge badge-warn">
                    Falta: {f.etiqueta}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {resultado.estado === 'CALCULADO' && r ? (
            <div>
              <div className="preview-grid" style={{ marginBottom: 10 }}>
                <div className="preview-item">
                  <span>Posición</span>
                  <strong>{formatearCantidad(r.posicion)}</strong>
                </div>
                <div className="preview-item">
                  <span>Punto de pedido</span>
                  <strong>{formatearCantidad(r.puntoPedido)}</strong>
                </div>
                <div className="preview-item">
                  <span>Nivel objetivo</span>
                  <strong>{formatearCantidad(r.nivelObjetivo)}</strong>
                </div>
                <div className="preview-item">
                  <span>Brecha</span>
                  <strong>{formatearCantidad(r.brecha)}</strong>
                </div>
                <div className="preview-item highlight">
                  <span>Cantidad sugerida</span>
                  <strong>{formatearCantidad(r.cantidadSugerida)}</strong>
                </div>
              </div>
              {r.sugerencia === 'SUGERIR_COMPRA' ? (
                <div className={`repo-suggestion buy ${r.prioridad === 'CRITICA' ? 'critica' : ''}`}>
                  <div>
                    <strong>
                      Sugerencia: comprar {formatearCantidad(r.cantidadSugerida)}
                    </strong>{' '}
                    · Prioridad {ETIQUETA_PRIORIDAD[r.prioridad].toLowerCase()}.
                    {r.prioridad === 'CRITICA'
                      ? ' La posición está en o por debajo del umbral crítico.'
                      : ' La posición está en o por debajo del punto de pedido.'}
                  </div>
                </div>
              ) : (
                <div className="repo-suggestion ok">
                  <div>
                    <strong>No requiere compra</strong> · La posición supera el punto de pedido.
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="info-panel" style={{ marginTop: 12 }}>
        <strong>Fórmulas:</strong> Posición = disponible para venta + en tránsito − reservado. Punto de pedido = demanda diaria × plazo de
        entrega + stock de seguridad. Nivel objetivo = punto de pedido + demanda diaria × cobertura adicional. Si la posición supera el punto
        de pedido, no se sugiere compra. Si no, la cantidad sugerida es la brecha llevada al lote mínimo y redondeada hacia arriba al múltiplo
        de compra.
      </div>
    </Modal>
  );
}
