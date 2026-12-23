import type { Pool } from 'pg';
import { z } from 'zod';
import type { LoginRespuesta, Rol, UsuarioSesion } from '@construmax/domain';
import type { ConfigApi } from '../../config/env';
import { q } from '../../db/query';
import { errores } from '../../lib/errors';
import { firmarToken } from '../../lib/jwt';
import { verifyPassword } from '../../lib/password';
import { registrarEvento } from '../auditoria/auditoria.repo';

export const loginSchema = z.object({
  email: z
    .string({ error: 'Ingrese su correo electrónico.' })
    .trim()
    .toLowerCase()
    .max(160, 'El correo admite como máximo 160 caracteres.')
    .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Ingrese un correo electrónico válido.'),
  password: z
    .string({ error: 'Ingrese su contraseña.' })
    .min(1, 'Ingrese su contraseña.')
    .max(200, 'La contraseña excede el máximo permitido.'),
});
export type LoginDto = z.infer<typeof loginSchema>;

interface FilaUsuario {
  id_usuario: string;
  email: string;
  nombre: string;
  rol: Rol;
  password_hash: string;
  activo: boolean;
  bloqueado: boolean;
  debe_cambiar_password: boolean;
}

// Hash señuelo para igualar tiempos cuando el correo no existe.
const HASH_SEÑUELO =
  'scrypt$00000000000000000000000000000000$00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';

export async function iniciarSesion(pool: Pool, dto: LoginDto, config: ConfigApi): Promise<LoginRespuesta & { debeCambiarPassword: boolean }> {
  const { rows } = await q<FilaUsuario>(
    pool,
    `SELECT id_usuario, email, nombre, rol, password_hash, activo, bloqueado, debe_cambiar_password
     FROM usuarios
     WHERE email = $1`,
    [dto.email],
  );
  const fila = rows[0];
  const valida = verifyPassword(dto.password, fila?.password_hash ?? HASH_SEÑUELO);
  if (!fila || !fila.activo || fila.bloqueado || !valida) {
    throw errores.credencialesInvalidas();
  }

  const usuario: UsuarioSesion = {
    id: Number(fila.id_usuario),
    email: fila.email,
    nombre: fila.nombre,
    rol: fila.rol,
  };

  await q(pool, `UPDATE usuarios SET ultimo_acceso = now() WHERE id_usuario = $1`, [usuario.id]);
  await registrarEvento(pool, {
    tipo: 'INICIO_SESION',
    entidad: 'USUARIO',
    entidadId: String(usuario.id),
    actor: usuario,
    resumen: `Inicio de sesión de ${usuario.nombre} (${usuario.email}).`,
    detalle: { rol: usuario.rol },
  });

  const { token, expiraEn } = await firmarToken(usuario, config.jwtSecret, config.sessionTtlMinutos);
  return { token, expiraEn, usuario, debeCambiarPassword: !!fila.debe_cambiar_password };
}

export async function obtenerUsuarioActivo(pool: Pool, id: number): Promise<UsuarioSesion | null> {
  const { rows } = await q<FilaUsuario>(
    pool,
    `SELECT id_usuario, email, nombre, rol, activo, bloqueado, debe_cambiar_password
     FROM usuarios
     WHERE id_usuario = $1`,
    [id],
  );
  const fila = rows[0];
  if (!fila || !fila.activo || fila.bloqueado) return null;
  return { id: Number(fila.id_usuario), email: fila.email, nombre: fila.nombre, rol: fila.rol };
}
