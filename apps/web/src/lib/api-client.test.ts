import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CalculoReposicionInput, ParametrosReposicion } from '@construmax/domain';
import { ErrorApi, HttpConstrumaxClient, esErrorApi, mensajeDeError } from './api-client';

function respuestaJson(cuerpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function simularFetch(impl: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => impl(String(url), init));
  vi.stubGlobal('fetch', fn);
  return fn;
}

async function capturarError(promesa: Promise<unknown>): Promise<ErrorApi> {
  try {
    await promesa;
  } catch (error) {
    expect(esErrorApi(error)).toBe(true);
    return error as ErrorApi;
  }
  throw new Error('Se esperaba un ErrorApi y la operación se completó correctamente.');
}

const PARAMS: ParametrosReposicion = {
  demandaDiaria: 10,
  plazoEntregaDias: 7,
  stockSeguridad: 20,
  coberturaAdicionalDias: 5,
  umbralCritico: 30,
  loteMinimo: 25,
  multiplo: 10,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HttpConstrumaxClient · transporte por /api/proxy', () => {
  it('realiza GET con credentials same-origin, cache no-store y query escapada', async () => {
    const fetchMock = simularFetch(() => respuestaJson({ items: [], total: 0 }));
    const cliente = new HttpConstrumaxClient();

    expect(await cliente.listarExistencias('cem 001')).toEqual({ items: [], total: 0 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/proxy/existencias?q=cem+001');
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      body: undefined,
    });
    const headers = new Headers(init!.headers);
    expect(headers.get('accept')).toBe('application/json');
    expect(headers.get('content-type')).toBeNull();

    await cliente.listarExistencias();
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/proxy/existencias');
  });

  it('omite parámetros vacíos, nulos o indefinidos al construir la query', async () => {
    const fetchMock = simularFetch(() => respuestaJson([]));
    const cliente = new HttpConstrumaxClient();

    await cliente.listarMovimientos({ limite: 25, sku: '', tipo: undefined });
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/proxy/movimientos?limite=25');

    await cliente.listarEventos({ limite: 10, resultado: 'OK', tipo: 'RECEPCION_CONFIRMADA' });
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/proxy/auditoria/eventos?limite=10&resultado=OK&tipo=RECEPCION_CONFIRMADA');

    await cliente.listarAjustes(5);
    expect(fetchMock.mock.calls[2]![0]).toBe('/api/proxy/auditoria/ajustes?limite=5');

    await cliente.listarAjustes();
    expect(fetchMock.mock.calls[3]![0]).toBe('/api/proxy/auditoria/ajustes');
  });

  it('envía POST/PUT con JSON y content-type, incluyendo idMov en la OC', async () => {
    const fetchMock = simularFetch(() => respuestaJson({ idOc: 'OC-2026-0007' }, 201));
    const cliente = new HttpConstrumaxClient();

    const input = {
      idMov: 'OC-IDEM-0001',
      idProveedor: 3,
      observacion: 'Compra',
      lineas: [{ sku: 'ACR-002', cantidad: 5, precioUnitario: 33.333 }],
    };
    await cliente.emitirOrdenCompra(input);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/proxy/ordenes-compra');
    expect(init!.method).toBe('POST');
    expect(init!.body).toBe(JSON.stringify(input));
    const headers = new Headers(init!.headers);
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('accept')).toBe('application/json');
  });

  it('codifica identificadores en el path de todos los endpoints', async () => {
    const fetchMock = simularFetch(() => respuestaJson({}));
    const cliente = new HttpConstrumaxClient();

    await cliente.obtenerSesion();
    await cliente.listarProveedores();
    await cliente.listarOrdenesCompra();
    await cliente.recuperarMovimiento('REC 1/2');
    await cliente.guardarParametros('TUB/004', PARAMS);
    await cliente.listarReposicion();
    await cliente.calcularReposicion({ disponibleVenta: 1, enTransito: 0, reservado: 0 } as CalculoReposicionInput);
    await cliente.consultarAsistente('¿Cuánto CEM-001 hay?');
    await cliente.listarDiscrepancias();
    await cliente.resolverDiscrepancia(7, { decision: 'MANTENER', observacion: 'Conteo erróneo' });
    await cliente.registrarConteo({ sku: 'CEM-001', cantidadFisica: 8 });
    await cliente.registrarRecepcion({ idMov: 'REC-1', idOc: 'OC-2026-0001', numLinea: 1, cantidad: 1 });
    await cliente.registrarSalida({ idMov: 'SAL-1', sku: 'CEM-001', cantidad: 1 });

    const llamadas = fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${url}`);
    expect(llamadas).toEqual([
      'GET /api/proxy/auth/me',
      'GET /api/proxy/proveedores',
      'GET /api/proxy/ordenes-compra',
      'GET /api/proxy/movimientos/REC%201%2F2',
      'PUT /api/proxy/reposicion/parametros/TUB%2F004',
      'GET /api/proxy/reposicion',
      'POST /api/proxy/reposicion/calcular',
      'POST /api/proxy/asistente/consulta',
      'GET /api/proxy/auditoria/discrepancias',
      'POST /api/proxy/auditoria/discrepancias/7/resolver',
      'POST /api/proxy/conteos',
      'POST /api/proxy/recepciones',
      'POST /api/proxy/salidas',
    ]);
    expect(fetchMock.mock.calls[7]![1]!.body).toBe(JSON.stringify({ pregunta: '¿Cuánto CEM-001 hay?' }));
  });

  it('convierte una respuesta de error de la API en ErrorApi con código, estado y detalles', async () => {
    simularFetch(() =>
      respuestaJson(
        {
          error: {
            codigo: 'STOCK_INSUFICIENTE',
            mensaje: 'No hay stock disponible suficiente.',
            detalles: { sku: 'TUB-004', disponibleVenta: 13 },
          },
        },
        422,
      ),
    );
    const cliente = new HttpConstrumaxClient();

    const error = await capturarError(cliente.registrarSalida({ idMov: 'SAL-1', sku: 'TUB-004', cantidad: 15 }));
    expect(error).toBeInstanceOf(ErrorApi);
    expect(error).toMatchObject({
      name: 'ErrorApi',
      codigo: 'STOCK_INSUFICIENTE',
      status: 422,
      detalles: { sku: 'TUB-004', disponibleVenta: 13 },
    });
    expect(error.message).toBe('No hay stock disponible suficiente.');
  });

  it('usa ERROR_INTERNO y mensaje genérico si el error no trae JSON válido', async () => {
    simularFetch(() => new Response('texto plano', { status: 500 }));
    const cliente = new HttpConstrumaxClient();
    const error = await capturarError(cliente.listarExistencias());
    expect(error).toMatchObject({
      codigo: 'ERROR_INTERNO',
      status: 500,
      detalles: undefined,
    });
    expect(error.message).toBe('No se pudo completar la operación. Intente nuevamente.');

    simularFetch(() => new Response('', { status: 503 }));
    const vacio = await capturarError(cliente.listarExistencias());
    expect(vacio).toMatchObject({ codigo: 'ERROR_INTERNO', status: 503 });
  });

  it('maneja el 401 sin depender de window en el servidor', async () => {
    simularFetch(() =>
      respuestaJson({ error: { codigo: 'NO_AUTENTICADO', mensaje: 'Sesión expirada.' } }, 401),
    );
    const cliente = new HttpConstrumaxClient();
    const error = await capturarError(cliente.obtenerSesion());
    expect(error).toMatchObject({ codigo: 'NO_AUTENTICADO', status: 401 });
  });

  it('convierte un fallo de red en API_NO_DISPONIBLE con estado 0', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const cliente = new HttpConstrumaxClient();
    const error = await capturarError(cliente.listarExistencias());
    expect(error).toMatchObject({
      codigo: 'API_NO_DISPONIBLE',
      status: 0,
    });
    expect(error.message).toBe(
      'No se pudo contactar con el servicio de CONSTRUMAX. Verifique su conexión e intente nuevamente.',
    );
  });

  it('devuelve null cuando la respuesta exitosa no tiene cuerpo', async () => {
    simularFetch(() => new Response(null, { status: 204 }));
    const cliente = new HttpConstrumaxClient();
    expect(await cliente.obtenerSesion()).toBeNull();
  });
});

describe('helpers de error de api-client', () => {
  it('esErrorApi reconoce ErrorApi y errores con name ErrorApi', () => {
    expect(esErrorApi(new ErrorApi('X', 'mensaje', 400))).toBe(true);
    expect(esErrorApi(Object.assign(new Error('mensaje'), { name: 'ErrorApi' }))).toBe(true);
    expect(esErrorApi(new Error('mensaje'))).toBe(false);
    expect(esErrorApi({ codigo: 'X' })).toBe(false);
    expect(esErrorApi(null)).toBe(false);
    expect(esErrorApi(undefined)).toBe(false);
  });

  it('mensajeDeError devuelve el mensaje del Error o un texto genérico', () => {
    expect(mensajeDeError(new Error('Fallo concreto'))).toBe('Fallo concreto');
    expect(mensajeDeError(new ErrorApi('X', 'Error de negocio', 409))).toBe('Error de negocio');
    expect(mensajeDeError(new Error(''))).toBe('Ocurrió un error inesperado. Intente nuevamente.');
    expect(mensajeDeError('texto')).toBe('Ocurrió un error inesperado. Intente nuevamente.');
    expect(mensajeDeError(null)).toBe('Ocurrió un error inesperado. Intente nuevamente.');
  });
});
