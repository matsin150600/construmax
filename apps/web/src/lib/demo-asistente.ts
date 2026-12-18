import {
  ETIQUETA_ESTADO_OC,
  ETIQUETA_PRIORIDAD,
  formatearCantidad,
  type EstadoOrdenCompra,
  type ExistenciaItem,
  type OrdenCompra,
  type ReposicionProducto,
  type RespuestaAsistente,
} from '@construmax/domain';

export interface ContextoAsistente {
  existencias: ExistenciaItem[];
  ordenes: OrdenCompra[];
  reposicion: ReposicionProducto[];
  anioActual?: number;
}

export const SUGERENCIAS_ASISTENTE = [
  '¿Cuál es la situación del cemento Portland?',
  '¿Cuánto cemento está pendiente de recibir?',
  '¿Puedo vender 15 unidades del tubo PVC?',
  '¿Cuánto debo reponer de acero corrugado?',
  '¿Hay productos con stock bajo?',
];

const n = (valor: number) => formatearCantidad(valor);

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const PALABRAS_GENERICAS = new Set(['tipo', 'para', 'con', 'del', 'los', 'las', 'una', 'por']);

/** Detecta productos mencionados por código o por palabras significativas de su nombre. */
export function detectarProductos(preguntaNormalizada: string, existencias: ExistenciaItem[]): ExistenciaItem[] {
  return existencias.filter((item) => {
    if (preguntaNormalizada.includes(item.sku.toLowerCase())) return true;
    const palabras = normalizar(item.nombre)
      .split(/[^a-z0-9]+/)
      .filter((p) => p.length >= 4 && !PALABRAS_GENERICAS.has(p));
    return palabras.some((palabra) => new RegExp(`\\b${palabra}`).test(preguntaNormalizada));
  });
}

function respuestaDatoNoRegistrado(): RespuestaAsistente {
  return {
    tipo: 'DATOS_NO_REGISTRADOS',
    respuesta:
      'No tengo ese dato registrado en el sistema de CONSTRUMAX. Solo respondo con información real de existencias, órdenes de compra, revisiones físicas y reposición. No realizo estimaciones, proyecciones ni supuestos.',
    sugerencias: SUGERENCIAS_ASISTENTE,
  };
}

function detectarFuturoOExterno(pregunta: string, anioActual: number): boolean {
  const anios = pregunta.match(/\b(20\d{2})\b/g) ?? [];
  if (anios.some((a) => Number(a) > anioActual)) return true;
  return /\b(futuro|proxim|pronostic|proyeccion|predecir|prediccion|clima|lluvia|dolar|tipo de cambio|inflacion|garantia|descuento|venderemos|demanda futura)\b/.test(
    pregunta,
  );
}

function describirReposicion(item: ReposicionProducto): string {
  const calc = item.calculo;
  if (calc.estado === 'DATOS_INCOMPLETOS') {
    const etiquetas = calc.faltantes.map((f) => f.etiqueta.toLowerCase()).join(', ');
    return `No puedo calcular la reposición de ${item.sku} porque falta registrar: ${etiquetas}. No se estiman valores faltantes.`;
  }
  const r = calc.resultado!;
  if (r.sugerencia === 'NO_REQUIERE_COMPRA') {
    return `Para ${item.sku} (${item.nombre}), la posición es ${n(r.posicion)} u. y el punto de pedido ${n(r.puntoPedido)} u.: no requiere compra por ahora.`;
  }
  return `Para ${item.sku} (${item.nombre}), la posición es ${n(r.posicion)} u. (${n(item.posicion.disponibleVenta)} disponibles + ${n(item.posicion.enTransito)} en tránsito − ${n(item.posicion.reservado)} reservados), por debajo o igual al punto de pedido de ${n(r.puntoPedido)} u. Se sugiere comprar ${n(r.cantidadSugerida)} u. con prioridad ${ETIQUETA_PRIORIDAD[r.prioridad].toLowerCase()}.`;
}

function resumenProducto(item: ExistenciaItem, reposicion: ReposicionProducto | undefined): string {
  if (item.sinMovimientos) {
    return `${item.sku} (${item.nombre}) no tiene movimientos registrados en ${item.ubicacion}.`;
  }
  const partes = [
    `${item.sku} (${item.nombre}) en ${item.ubicacion}: saldo lógico ${n(item.saldoLogico)} ${item.unidad}, en revisión física ${n(item.enRevision)} ${item.unidad}, disponible para venta ${n(item.disponibleVenta)} ${item.unidad}, en tránsito ${n(item.enTransito)} ${item.unidad}.`,
  ];
  if (item.alertaStockBajo && item.umbralCritico !== null) {
    partes.push(`Tiene una alerta de stock bajo activa (umbral ${n(item.umbralCritico)} u.).`);
  }
  if (item.enRevision > 0) {
    partes.push(`Las ${n(item.enRevision)} u. en revisión no están disponibles para venta hasta que se resuelva la revisión física.`);
  }
  if (reposicion && reposicion.calculo.estado === 'CALCULADO') {
    const r = reposicion.calculo.resultado!;
    partes.push(
      r.sugerencia === 'SUGERIR_COMPRA'
        ? `Reposición: se sugiere comprar ${n(r.cantidadSugerida)} u.`
        : 'Reposición: no requiere compra por ahora.',
    );
  } else if (reposicion && reposicion.calculo.estado === 'DATOS_INCOMPLETOS') {
    partes.push(`Reposición: falta registrar ${reposicion.calculo.faltantes.map((f) => f.etiqueta.toLowerCase()).join(', ')}.`);
  }
  return partes.join(' ');
}

/** Responde consultas operativas usando exclusivamente datos reales del contexto. */
export function responderConsulta(preguntaOriginal: string, ctx: ContextoAsistente): RespuestaAsistente {
  const pregunta = normalizar(preguntaOriginal);
  const anioActual = ctx.anioActual ?? new Date().getFullYear();
  const sugerencias = SUGERENCIAS_ASISTENTE;

  if (!pregunta) {
    return {
      tipo: 'AYUDA',
      respuesta: 'Escriba su consulta sobre existencias, órdenes de compra, revisiones físicas o reposición.',
      sugerencias,
    };
  }

  if (detectarFuturoOExterno(pregunta, anioActual)) {
    return respuestaDatoNoRegistrado();
  }

  const productos = detectarProductos(pregunta, ctx.existencias);
  if (productos.length > 0) {
    const item = productos[0]!;
    const repo = ctx.reposicion.find((r) => r.sku === item.sku);

    // Un producto sin movimientos registrados no tiene saldo ni parámetros: se
    // informa esa situación tal cual, salvo que la consulta pida otro análisis.
    if (
      item.sinMovimientos &&
      !/\b(reponer|reposicion|repon|pedir|comprar|orden|ordenes|pendiente|pendientes|transito|recibir|recepcion|vender|venda|vendo|despach\w*|sacar)\b/.test(pregunta)
    ) {
      return { tipo: 'CONSULTA', respuesta: resumenProducto(item, repo), sugerencias };
    }

    if (/\b(reponer|reposicion|repon|pedir|comprar|compra sugerida|sugerencia de compra|cuanto pedir)\b/.test(pregunta)) {
      if (!repo) {
        return {
          tipo: 'CONSULTA',
          respuesta: `No hay parámetros de reposición registrados para ${item.sku}.`,
          sugerencias,
        };
      }
      return { tipo: 'CONSULTA', respuesta: describirReposicion(repo), sugerencias };
    }

    if (/\b(revision|revisiones|revisar|discrepancia|bloquead\w*|conteo|fisico|fisica|faltante)\b/.test(pregunta)) {
      const respuesta =
        item.enRevision > 0
          ? `${item.sku} tiene ${n(item.enRevision)} ${item.unidad} en revisión física por una diferencia entre el conteo y el sistema. El disponible para venta es ${n(item.disponibleVenta)} ${item.unidad} (saldo lógico ${n(item.saldoLogico)} − ${n(item.enRevision)} en revisión).`
          : `${item.sku} no tiene unidades en revisión física. Su disponible para venta es ${n(item.disponibleVenta)} ${item.unidad}.`;
      return { tipo: 'CONSULTA', respuesta, sugerencias };
    }

    if (/\b(orden|ordenes|pendiente|pendientes|transito|recibir|recepcion|llega|llegan)\b/.test(pregunta)) {
      const abiertas = ctx.ordenes.filter((o) => o.estado !== 'CERRADA');
      const lineas: string[] = [];
      for (const oc of abiertas) {
        for (const l of oc.lineas) {
          if (l.sku === item.sku && l.cantidadPendiente > 0) {
            lineas.push(
              `${oc.idOc} (${ETIQUETA_ESTADO_OC[oc.estado].toLowerCase()}): ${n(l.cantidadPendiente)} ${item.unidad} pendientes de recibir del proveedor ${oc.proveedor}`,
            );
          }
        }
      }
      const respuesta =
        lineas.length > 0
          ? `${item.sku} tiene ${n(item.enTransito)} ${item.unidad} en tránsito. Detalle: ${lineas.join('; ')}. Las unidades en tránsito no forman parte del saldo lógico hasta su recepción.`
          : `${item.sku} no tiene unidades pendientes de recepción en órdenes abiertas.`;
      return { tipo: 'CONSULTA', respuesta, sugerencias };
    }

    if (/\b(vender|venda|vendo|despach\w*|sacar|alcanza|alcanzan|disponible|disponibles|hay)\b/.test(pregunta)) {
      const numero = preguntaOriginal.replace(',', '.').match(/\d+(?:\.\d+)?/);
      if (numero) {
        const solicitado = Number(numero[0]);
        if (solicitado <= item.disponibleVenta) {
          return {
            tipo: 'CONSULTA',
            respuesta: `Sí. ${item.sku} tiene ${n(item.disponibleVenta)} ${item.unidad} disponibles para venta; ${n(solicitado)} ${item.unidad} alcanzan.`,
            sugerencias,
          };
        }
        const detalleRevision =
          item.enRevision > 0
            ? ` El saldo lógico es ${n(item.saldoLogico)} ${item.unidad}, pero ${n(item.enRevision)} están en revisión física y no se pueden vender.`
            : '';
        return {
          tipo: 'CONSULTA',
          respuesta: `No. ${item.sku} tiene ${n(item.disponibleVenta)} ${item.unidad} disponibles para venta; ${n(solicitado)} ${item.unidad} superan lo disponible.${detalleRevision}`,
          sugerencias,
        };
      }
      return {
        tipo: 'CONSULTA',
        respuesta: `${item.sku} tiene ${n(item.disponibleVenta)} ${item.unidad} disponibles para venta (saldo lógico ${n(item.saldoLogico)}${item.enRevision > 0 ? ` − ${n(item.enRevision)} en revisión física` : ''}).`,
        sugerencias,
      };
    }

    return { tipo: 'CONSULTA', respuesta: resumenProducto(item, repo), sugerencias };
  }

  if (/^(hola|buenos|buenas|ayuda|que puedes|como funciona|que sabes)\b/.test(pregunta)) {
    return {
      tipo: 'AYUDA',
      respuesta:
        'Puedo consultarle sobre existencias y disponibles para venta, órdenes de compra y unidades en tránsito, revisiones físicas y sugerencias de reposición. Respondo únicamente con datos registrados en CONSTRUMAX.',
      sugerencias,
    };
  }

  if (/\b(alerta|alertas|stock bajo|revision|discrepancia|bloquead\w*|resumen|panorama|estado general|como esta todo|situacion general)\b/.test(pregunta)) {
    const bajos = ctx.existencias.filter((e) => e.alertaStockBajo);
    const revision = ctx.existencias.filter((e) => e.enRevision > 0);
    const abiertas = ctx.ordenes.filter((o) => o.estado !== 'CERRADA');
    const partes: string[] = [];
    partes.push(
      bajos.length > 0
        ? `Stock bajo: ${bajos.map((b) => `${b.sku} (disponible ${n(b.disponibleVenta)} u., umbral ${n(b.umbralCritico ?? 0)} u.)`).join('; ')}.`
        : 'No hay productos con alerta de stock bajo.',
    );
    partes.push(
      revision.length > 0
        ? `En revisión física: ${revision.map((r) => `${r.sku} (${n(r.enRevision)} u. en revisión; disponible para venta ${n(r.disponibleVenta)} u.)`).join('; ')}.`
        : 'No hay unidades en revisión física.',
    );
    if (abiertas.length > 0) {
      const pendientes = abiertas.map((o) => {
        const total = o.lineas.reduce((acc, l) => acc + l.cantidadPendiente, 0);
        return `${o.idOc} (${ETIQUETA_ESTADO_OC[o.estado].toLowerCase()}, ${n(total)} u. pendientes)`;
      });
      partes.push(`Órdenes abiertas: ${pendientes.join('; ')}.`);
    } else {
      partes.push('No hay órdenes de compra abiertas.');
    }
    return { tipo: 'CONSULTA', respuesta: partes.join(' '), sugerencias };
  }

  if (/\b(reponer|reposicion|repon|pedir|comprar|compra)\b/.test(pregunta)) {
    const sugeridos = ctx.reposicion.filter(
      (r) => r.calculo.estado === 'CALCULADO' && r.calculo.resultado?.sugerencia === 'SUGERIR_COMPRA',
    );
    const incompletos = ctx.reposicion.filter((r) => r.calculo.estado === 'DATOS_INCOMPLETOS');
    const partes: string[] = [];
    partes.push(
      sugeridos.length > 0
        ? `Productos que requieren reposición: ${sugeridos
            .map((r) => `${r.sku} ${n(r.calculo.resultado!.cantidadSugerida)} u. (prioridad ${ETIQUETA_PRIORIDAD[r.calculo.resultado!.prioridad].toLowerCase()})`)
            .join('; ')}.`
        : 'Ningún producto requiere reposición por ahora.',
    );
    if (incompletos.length > 0) {
      partes.push(
        `Sin cálculo por datos faltantes: ${incompletos
          .map((r) => `${r.sku} (falta ${r.calculo.faltantes.map((f) => f.etiqueta.toLowerCase()).join(', ')})`)
          .join('; ')}.`,
      );
    }
    return { tipo: 'CONSULTA', respuesta: partes.join(' '), sugerencias };
  }

  if (/\b(orden|ordenes|oc|pendiente|pendientes|transito|recibir|recepcion)\b/.test(pregunta)) {
    const abiertas = ctx.ordenes.filter((o) => o.estado !== 'CERRADA');
    if (abiertas.length === 0) {
      return { tipo: 'CONSULTA', respuesta: 'No hay órdenes de compra abiertas en este momento.', sugerencias };
    }
    const detalle = abiertas.map((o) => {
      const lineas = o.lineas
        .filter((l) => l.cantidadPendiente > 0)
        .map((l) => `${l.sku}: ${n(l.cantidadPendiente)} ${l.unidad} pendientes`)
        .join(', ');
      return `${o.idOc} (${ETIQUETA_ESTADO_OC[o.estado as EstadoOrdenCompra].toLowerCase()}, proveedor ${o.proveedor}): ${lineas}`;
    });
    return { tipo: 'CONSULTA', respuesta: `Órdenes de compra abiertas: ${detalle.join('; ')}.`, sugerencias };
  }

  return respuestaDatoNoRegistrado();
}
