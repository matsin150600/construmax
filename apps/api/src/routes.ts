import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { ConfigApi } from './config/env';
import { baseDatosDisponible } from './db/pool';
import { errores } from './lib/errors';
import type { Logger } from './lib/logger';
import { limiteQuerySchema, validar } from './lib/validation';
import { autenticar, requerirRol } from './middleware/auth';
import { consultarAsistente, consultaSchema } from './modules/asistente/asistente.service';
import { listarEventos, eventosQuerySchema, listarAjustes } from './modules/auditoria/auditoria.service';
import { listarProveedores, emitirOrdenCompra, listarOrdenesCompra } from './modules/recepciones/ordenes.service';
import { nuevaOrdenSchema, recepcionSchema, salidaSchema } from './modules/recepciones/recepciones.schemas';
import { confirmarRecepcion } from './modules/recepciones/recepciones.service';
import { listarExistencias } from './modules/inventario/existencias.service';
import {
  conteoSchema,
  listarDiscrepancias,
  registrarConteo,
  resolucionSchema,
  resolverDiscrepancia,
} from './modules/inventario/discrepancias.service';
import { registrarSalida } from './modules/movimientos/salidas.service';
import { listarMovimientosKardex, recuperarMovimiento } from './modules/movimientos/movimientos.repo';
import {
  calcularSimulacion,
  guardarParametrosReposicion,
  listarReposicion,
  parametrosSchema,
  simulacionSchema,
} from './modules/reposicion/reposicion.service';
import { iniciarSesion, loginSchema } from './modules/auth/auth.service';
import { crearUsuario, actualizarUsuario, listarUsuarios, crearUsuarioSchema, actualizarUsuarioSchema } from './modules/usuarios/usuarios.service';
import { listarCategorias, crearCategoria, actualizarCategoria, listarProveedoresDetalle, crearProveedor, actualizarProveedor, listarProductos, crearProducto, actualizarProducto, listarUnidades, listarUbicaciones, crearUbicacion, actualizarUbicacion } from './modules/catalogos/catalogos.service';

const existenciasQuerySchema = z.object({
  q: z.string().trim().max(80, 'El texto de búsqueda admite como máximo 80 caracteres.').optional(),
});

const movimientosQuerySchema = z.object({
  limite: limiteQuerySchema,
  sku: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .optional(),
  tipo: z.enum(['RECEPCION', 'SALIDA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO']).optional(),
});

const skuParamSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => /^[A-Z0-9][A-Z0-9-]{1,31}$/.test(v), 'El código de producto no es válido.');

const idNumericoSchema = z.coerce
  .number({ error: 'El identificador no es válido.' })
  .int('El identificador no es válido.')
  .positive('El identificador no es válido.');

function textoQuery(valor: unknown): string | undefined {
  return typeof valor === 'string' ? valor : undefined;
}

export function crearRutas(pool: Pool, config: ConfigApi, _logger: Logger): Router {
  const router = Router();
  const auth = autenticar(pool, config.jwtSecret);

  // Límite de intentos de inicio de sesión para frenar fuerza bruta.
  const limiteLogin = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          codigo: 'DEMASIADOS_INTENTOS',
          mensaje: 'Demasiados intentos de inicio de sesión. Espere unos minutos antes de reintentar.',
        },
      });
    },
  });

  /* ───────────────────────────── Salud ───────────────────────────── */

  router.get('/salud', async (_req, res) => {
    const ok = await baseDatosDisponible(pool);
    res.status(ok ? 200 : 503).json({
      estado: ok ? 'ok' : 'degradado',
      baseDatos: ok ? 'conectada' : 'no disponible',
      hora: new Date().toISOString(),
    });
  });

  /* ───────────────────────────── Sesión ──────────────────────────── */

  router.post('/auth/login', limiteLogin, async (req, res) => {
    const dto = validar(loginSchema, req.body);
    const respuesta = await iniciarSesion(pool, dto, config);
    res.json(respuesta);
  });

  router.get('/auth/me', auth, (req, res) => {
    res.json({ usuario: req.usuario });
  });

  /* ─────────────────────────── Existencias ───────────────────────── */

  router.get('/existencias', auth, async (req, res) => {
    const query = validar(existenciasQuerySchema, { q: textoQuery(req.query.q) });
    res.json(await listarExistencias(pool, query.q));
  });

  /* ────────────────────── Órdenes de compra ──────────────────────── */

  router.get('/ordenes-compra', auth, async (_req, res) => {
    res.json(await listarOrdenesCompra(pool));
  });

  router.post('/ordenes-compra', auth, requerirRol('COMPRAS', 'ADMIN'), async (req, res) => {
    const dto = validar(nuevaOrdenSchema, req.body);
    const orden = await emitirOrdenCompra(pool, dto, req.usuario!);
    if (orden.replay) res.setHeader('Idempotent-Replay', 'true');
    res.status(orden.replay ? 200 : 201).json(orden);
  });

  router.get('/proveedores', auth, requerirRol('COMPRAS', 'ADMIN'), async (_req, res) => {
    res.json(await listarProveedoresDetalle(pool));
  });

  router.post('/proveedores', auth, requerirRol('COMPRAS', 'ADMIN'), async (req, res) => {
    res.status(201).json(await crearProveedor(pool, req.body, req.usuario!));
  });

  router.put('/proveedores/:id', auth, requerirRol('COMPRAS', 'ADMIN'), async (req, res) => {
    const id = validar(idNumericoSchema, req.params.id);
    res.json(await actualizarProveedor(pool, id, req.body, req.usuario!));
  });

  /* --------------------------- Catalogos --------------------------- */

  router.get('/categorias', auth, async (_req, res) => { res.json(await listarCategorias(pool)); });
  router.post('/categorias', auth, requerirRol('COMPRAS', 'ADMIN'), async (req, res) => { res.status(201).json(await crearCategoria(pool, req.body, req.usuario!)); });
  router.put('/categorias/:id', auth, requerirRol('COMPRAS', 'ADMIN'), async (req, res) => { const id = validar(idNumericoSchema, req.params.id); res.json(await actualizarCategoria(pool, id, req.body, req.usuario!)); });

  router.get('/productos', auth, async (_req, res) => { res.json(await listarProductos(pool)); });
  router.post('/productos', auth, requerirRol('COMPRAS', 'ADMIN'), async (req, res) => { res.status(201).json(await crearProducto(pool, req.body, req.usuario!)); });
  router.put('/productos/:id', auth, requerirRol('COMPRAS', 'ADMIN'), async (req, res) => { const id = validar(idNumericoSchema, req.params.id); res.json(await actualizarProducto(pool, id, req.body, req.usuario!)); });

  router.get('/unidades', auth, async (_req, res) => { res.json(await listarUnidades(pool)); });

  router.get('/ubicaciones', auth, async (_req, res) => { res.json(await listarUbicaciones(pool)); });
  router.post('/ubicaciones', auth, requerirRol('ADMIN'), async (req, res) => { res.status(201).json(await crearUbicacion(pool, req.body, req.usuario!)); });
  router.put('/ubicaciones/:id', auth, requerirRol('ADMIN'), async (req, res) => { const id = validar(idNumericoSchema, req.params.id); res.json(await actualizarUbicacion(pool, id, req.body, req.usuario!)); });

  /* -------------------- Administracion de usuarios ----------------- */

  router.get('/admin/usuarios', auth, requerirRol('ADMIN'), async (_req, res) => { res.json(await listarUsuarios(pool)); });
  router.post('/admin/usuarios', auth, requerirRol('ADMIN'), async (req, res) => {
    const dto = validar(crearUsuarioSchema, req.body);
    res.status(201).json(await crearUsuario(pool, dto, req.usuario!));
  });
  router.put('/admin/usuarios/:id', auth, requerirRol('ADMIN'), async (req, res) => {
    const id = validar(idNumericoSchema, req.params.id);
    const dto = validar(actualizarUsuarioSchema, req.body);
    res.json(await actualizarUsuario(pool, id, dto, req.usuario!));
  });

  /* ───────────────── Recepciones, salidas y movimientos ──────────── */

  router.post('/recepciones', auth, requerirRol('ALMACEN', 'ADMIN'), async (req, res) => {
    const dto = validar(recepcionSchema, req.body);
    const resultado = await confirmarRecepcion(pool, dto, req.usuario!);
    if (resultado.replay) res.setHeader('Idempotent-Replay', 'true');
    res.status(resultado.replay ? 200 : 201).json(resultado);
  });

  router.post('/salidas', auth, requerirRol('ALMACEN', 'ADMIN'), async (req, res) => {
    const dto = validar(salidaSchema, req.body);
    const resultado = await registrarSalida(pool, dto, req.usuario!);
    if (resultado.replay) res.setHeader('Idempotent-Replay', 'true');
    res.status(resultado.replay ? 200 : 201).json(resultado);
  });

  router.get('/movimientos', auth, async (req, res) => {
    const query = validar(movimientosQuerySchema, {
      limite: textoQuery(req.query.limite) ?? '100',
      sku: textoQuery(req.query.sku) || undefined,
      tipo: textoQuery(req.query.tipo) || undefined,
    });
    res.json(await listarMovimientosKardex(pool, query));
  });

  // Recuperación tras timeout o pérdida de respuesta: devuelve el resultado
  // ya registrado sin volver a ejecutar la operación.
  router.get('/movimientos/:idMov', auth, async (req, res) => {
    const idMov = String(req.params.idMov ?? '');
    const resultado = await recuperarMovimiento(pool, idMov);
    if (!resultado) {
      throw errores.noEncontrado(
        'MOVIMIENTO_NO_ENCONTRADO',
        `No se encontró una operación registrada con el identificador ${idMov.toUpperCase()}.`,
      );
    }
    res.json(resultado);
  });

  /* ─────────────────────── Conteos y revisiones ──────────────────── */

  router.post('/conteos', auth, requerirRol('ALMACEN', 'ADMIN'), async (req, res) => {
    const dto = validar(conteoSchema, req.body);
    const discrepancia = await registrarConteo(pool, dto, req.usuario!);
    res.status(201).json(discrepancia);
  });

  /* ─────────────────────────── Reposición ────────────────────────── */

  router.get('/reposicion', auth, async (_req, res) => {
    res.json(await listarReposicion(pool));
  });

  router.post('/reposicion/calcular', auth, (req, res) => {
    const dto = validar(simulacionSchema, req.body);
    res.json(calcularSimulacion(dto));
  });

  router.put('/reposicion/parametros/:sku', auth, requerirRol('COMPRAS', 'ADMIN'), async (req, res) => {
    const sku = validar(skuParamSchema, req.params.sku);
    const dto = validar(parametrosSchema, req.body);
    res.json(await guardarParametrosReposicion(pool, sku, dto, req.usuario!));
  });

  /* ─────────────────────────── Asistente ─────────────────────────── */

  router.post('/asistente/consulta', auth, async (req, res) => {
    const dto = validar(consultaSchema, req.body);
    res.json(await consultarAsistente(pool, dto.pregunta, config.ai, _logger));
  });

  /* ─────────────── Auditoría (solo Supervisor / ADMIN) ───────────── */

  router.get('/auditoria/discrepancias', auth, requerirRol('ADMIN', 'AUDITORIA'), async (_req, res) => {
    res.json(await listarDiscrepancias(pool));
  });

  router.post('/auditoria/discrepancias/:id/resolver', auth, requerirRol('ADMIN'), async (req, res) => {
    const id = validar(idNumericoSchema, req.params.id);
    const dto = validar(resolucionSchema, req.body);
    res.json(await resolverDiscrepancia(pool, id, dto, req.usuario!));
  });

  router.get('/auditoria/eventos', auth, requerirRol('ADMIN', 'AUDITORIA'), async (req, res) => {
    const query = validar(eventosQuerySchema, {
      limite: textoQuery(req.query.limite) ?? '100',
      resultado: textoQuery(req.query.resultado) || undefined,
      tipo: textoQuery(req.query.tipo) || undefined,
    });
    res.json(await listarEventos(pool, query));
  });

  router.get('/auditoria/ajustes', auth, requerirRol('ADMIN', 'AUDITORIA'), async (req, res) => {
    const limite = validar(limiteQuerySchema, textoQuery(req.query.limite) ?? '100');
    res.json(await listarAjustes(pool, limite));
  });

  return router;
}
