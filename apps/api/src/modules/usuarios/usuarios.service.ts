import { z } from 'zod';
import type { Pool } from 'pg';
import { ROLES, type Rol, type UsuarioAdmin, type CrearUsuarioInput, type ActualizarUsuarioInput } from '@construmax/domain';
import { q } from '../../db/query';
import { errores } from '../../lib/errors';
import { hashPassword } from '../../lib/password';
import { registrarEvento } from '../auditoria/auditoria.repo';

const emailSchema = z
  .string({ error: 'Ingrese el correo electrónico.' })
  .trim()
  .toLowerCase()
  .max(160, 'El correo admite como máximo 160 caracteres.')
  .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Ingrese un correo electrónico válido.');

const nombreSchema = z
  .string({ error: 'Ingrese el nombre.' })
  .trim()
  .min(2, 'El nombre debe tener al menos 2 caracteres.')
  .max(120, 'El nombre admite como máximo 120 caracteres.');

const rolSchema = z.enum(ROLES, { error: 'Seleccione un rol válido.' });

const passwordSchema = z
  .string({ error: 'Ingrese la contraseña.' })
  .min(8, 'La contraseña debe tener al menos 8 caracteres.')
  .max(200, 'La contraseña excede el máximo permitido.');

export const crearUsuarioSchema = z.object({
  email: emailSchema,
  nombre: nombreSchema,
  rol: rolSchema,
  password: passwordSchema,
  debeCambiarPassword: z.boolean().optional().default(false),
});

export const actualizarUsuarioSchema = z
  .object({
    email: emailSchema.optional(),
    nombre: nombreSchema.optional(),
    rol: rolSchema.optional(),
    activo: z.boolean().optional(),
    bloqueado: z.boolean().optional(),
    debeCambiarPassword: z.boolean().optional(),
    passwordNueva: passwordSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Debe enviar al menos un campo para actualizar.' });

interface FilaUsuario {
  id_usuario: string;
  email: string;
  nombre: string;
  rol: Rol;
  activo: boolean;
  bloqueado: boolean;
  debe_cambiar_password: boolean;
  creado_en: Date;
  actualizado_en: Date | null;
  ultimo_acceso: Date | null;
}

function mapear(f: FilaUsuario): UsuarioAdmin {
  return {
    id: Number(f.id_usuario),
    email: f.email,
    nombre: f.nombre,
    rol: f.rol,
    activo: f.activo,
    bloqueado: f.bloqueado,
    debeCambiarPassword: f.debe_cambiar_password,
    creadoEn: f.creado_en.toISOString(),
    actualizadoEn: f.actualizado_en ? f.actualizado_en.toISOString() : null,
    ultimoAcceso: f.ultimo_acceso ? f.ultimo_acceso.toISOString() : null,
  };
}

const SELECT_USUARIO = `SELECT id_usuario, email, nombre, rol, activo, bloqueado, debe_cambiar_password, creado_en, actualizado_en, ultimo_acceso FROM usuarios`;

export async function listarUsuarios(pool: Pool): Promise<UsuarioAdmin[]> {
  const { rows } = await q<FilaUsuario>(pool, `${SELECT_USUARIO} ORDER BY id_usuario ASC`);
  return rows.map(mapear);
}

async function asegurarAdminActivoRestante(pool: Pool, excluirId: number, cambio: { activo?: boolean; bloqueado?: boolean; rol?: Rol }): Promise<void> {
  const dejaDeSerAdminActivo =
    (cambio.rol !== undefined && cambio.rol !== 'ADMIN') ||
    cambio.activo === false ||
    cambio.bloqueado === true;
  if (!dejaDeSerAdminActivo) return;
  const { rows } = await q<{ total: string }>(
    pool,
    `SELECT COUNT(*)::text AS total
     FROM usuarios
     WHERE rol = 'ADMIN' AND activo = TRUE AND bloqueado = FALSE AND id_usuario <> $1`,
    [excluirId],
  );
  const restantes = Number(rows[0]?.total ?? '0');
  if (restantes < 1) {
    throw errores.conflicto(
      'ULTIMO_ADMIN_ACTIVO',
      'No se puede dejar el sistema sin al menos un administrador activo.',
    );
  }
}

export async function crearUsuario(pool: Pool, input: CrearUsuarioInput, actor: { id: number; email: string; rol: Rol; nombre: string }): Promise<UsuarioAdmin> {
  const dto = crearUsuarioSchema.parse(input);
  const passwordHash = hashPassword(dto.password);
  try {
    const { rows } = await q<FilaUsuario>(
      pool,
      `INSERT INTO usuarios (email, nombre, rol, password_hash, activo, bloqueado, debe_cambiar_password, actualizado_en)
       VALUES ($1, $2, $3, $4, TRUE, FALSE, $5, now())
       RETURNING id_usuario, email, nombre, rol, activo, bloqueado, debe_cambiar_password, creado_en, actualizado_en, ultimo_acceso`,
      [dto.email, dto.nombre, dto.rol, passwordHash, dto.debeCambiarPassword ?? false],
    );
    const creado = mapear(rows[0]!);
    await registrarEvento(pool, {
      tipo: 'USUARIO_CREADO',
      entidad: 'USUARIO',
      entidadId: String(creado.id),
      actor,
      resumen: `Usuario creado: ${creado.nombre} (${creado.email}, rol ${creado.rol}).`,
      detalle: { email: creado.email, rol: creado.rol, debeCambiarPassword: creado.debeCambiarPassword },
    });
    return creado;
  } catch (e: any) {
    if (e?.code === '23505') {
      throw errores.conflicto('USUARIO_DUPLICADO', 'Ya existe un usuario con ese correo electrónico.');
    }
    throw e;
  }
}

export async function actualizarUsuario(
  pool: Pool,
  id: number,
  input: ActualizarUsuarioInput,
  actor: { id: number; email: string; rol: Rol; nombre: string },
): Promise<UsuarioAdmin> {
  const dto = actualizarUsuarioSchema.parse(input);
  const { rows: actuales } = await q<FilaUsuario>(pool, `${SELECT_USUARIO} WHERE id_usuario = $1`, [id]);
  const actual = actuales[0];
  if (!actual) throw errores.noEncontrado('USUARIO_NO_ENCONTRADO', 'No se encontró el usuario solicitado.');

  if (actor.id === id) {
    if (dto.activo === false) {
      throw errores.conflicto('USUARIO_AUTO_DESACTIVACION', 'No puede desactivar su propio usuario.');
    }
    if (dto.bloqueado === true) {
      throw errores.conflicto('USUARIO_AUTO_BLOQUEO', 'No puede bloquear su propio usuario.');
    }
    if (dto.rol && dto.rol !== actual.rol) {
      throw errores.conflicto('USUARIO_AUTO_CAMBIO_ROL', 'No puede cambiar su propio rol.');
    }
  }

  await asegurarAdminActivoRestante(pool, id, { activo: dto.activo, bloqueado: dto.bloqueado, rol: dto.rol });

  const campos: string[] = [];
  const valores: unknown[] = [];
  const push = (sql: string, val: unknown) => { valores.push(val); campos.push(`${sql} = $${valores.length}`); };

  if (dto.email !== undefined) push('email', dto.email);
  if (dto.nombre !== undefined) push('nombre', dto.nombre);
  if (dto.rol !== undefined) push('rol', dto.rol);
  if (dto.activo !== undefined) push('activo', dto.activo);
  if (dto.bloqueado !== undefined) push('bloqueado', dto.bloqueado);
  if (dto.debeCambiarPassword !== undefined) push('debe_cambiar_password', dto.debeCambiarPassword);
  if (dto.passwordNueva !== undefined) {
    push('password_hash', hashPassword(dto.passwordNueva));
    // Al rotar contraseña, por defecto se marca que debe cambiarla salvo que se indique explícitamente.
    if (dto.debeCambiarPassword === undefined) push('debe_cambiar_password', true);
  }
  push('actualizado_en', new Date());

  try {
    const { rows } = await q<FilaUsuario>(
      pool,
      `UPDATE usuarios SET ${campos.join(', ')} WHERE id_usuario = $${valores.length + 1}
       RETURNING id_usuario, email, nombre, rol, activo, bloqueado, debe_cambiar_password, creado_en, actualizado_en, ultimo_acceso`,
      [...valores, id],
    );
    const actualizado = mapear(rows[0]!);
    await registrarEvento(pool, {
      tipo: 'USUARIO_ACTUALIZADO',
      entidad: 'USUARIO',
      entidadId: String(actualizado.id),
      actor,
      resumen: `Usuario actualizado: ${actualizado.nombre} (${actualizado.email}).`,
      detalle: {
        cambios: {
          ...(dto.email !== undefined ? { email: dto.email } : {}),
          ...(dto.nombre !== undefined ? { nombre: dto.nombre } : {}),
          ...(dto.rol !== undefined ? { rol: dto.rol } : {}),
          ...(dto.activo !== undefined ? { activo: dto.activo } : {}),
          ...(dto.bloqueado !== undefined ? { bloqueado: dto.bloqueado } : {}),
          ...(dto.debeCambiarPassword !== undefined ? { debeCambiarPassword: dto.debeCambiarPassword } : {}),
          ...(dto.passwordNueva !== undefined ? { passwordRotada: true } : {}),
        },
      },
    });
    return actualizado;
  } catch (e: any) {
    if (e?.code === '23505') {
      throw errores.conflicto('USUARIO_DUPLICADO', 'Ya existe un usuario con ese correo electrónico.');
    }
    throw e;
  }
}
