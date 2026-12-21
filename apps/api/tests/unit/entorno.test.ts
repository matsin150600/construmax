import { describe, expect, it } from 'vitest';
import { cargarConfig, obtenerSslMode } from '../../src/config/env';
import { usaSsl } from '../../src/db/pool';

const BASE_ENV = {
  DATABASE_URL: 'postgres://postgres:postgres@localhost:5433/construmax',
  JWT_SECRET: 'secreto-de-pruebas-construmax-2026-0123456789abcdef',
};

describe('configuración de entorno', () => {
  it('aplica valores por defecto seguros: TRUST_PROXY=0, DB_SSL=auto, IA deshabilitada', () => {
    const config = cargarConfig({ ...BASE_ENV });
    expect(config.puerto).toBe(4000);
    expect(config.trustProxy).toBe(0);
    expect(config.dbSsl).toBe('auto');
    expect(config.directUrl).toBeUndefined();
    expect(config.ai).toEqual({ apiUrl: null, apiKey: null, modelo: 'gpt-4o-mini', timeoutMs: 8000 });
  });

  it('trata cadenas vacías del .env como variables no definidas', () => {
    const config = cargarConfig({
      ...BASE_ENV,
      DIRECT_URL: '',
      DB_SSL: '',
      AI_API_URL: '',
      AI_API_KEY: '',
      AI_MODEL: '',
    });
    expect(config.directUrl).toBeUndefined();
    expect(config.dbSsl).toBe('auto');
    expect(config.ai.apiUrl).toBeNull();
    expect(config.ai.apiKey).toBeNull();
    expect(config.ai.modelo).toBe('gpt-4o-mini');
  });

  it('lee DIRECT_URL, DB_SSL y la configuración opcional de IA', () => {
    const config = cargarConfig({
      ...BASE_ENV,
      DIRECT_URL: 'postgres://postgres.ref:clave@aws-0-us-east-1.pooler.supabase.com:5432/postgres',
      DB_SSL: 'require',
      TRUST_PROXY: '1',
      AI_API_URL: 'https://api.openai.com/v1/chat/completions',
      AI_API_KEY: 'sk-prueba',
      AI_MODEL: 'modelo-x',
      AI_TIMEOUT_MS: '3000',
    });
    expect(config.directUrl).toContain(':5432/postgres');
    expect(config.dbSsl).toBe('require');
    expect(config.trustProxy).toBe(1);
    expect(config.ai).toEqual({
      apiUrl: 'https://api.openai.com/v1/chat/completions',
      apiKey: 'sk-prueba',
      modelo: 'modelo-x',
      timeoutMs: 3000,
    });
  });

  it('rechaza configuraciones inválidas', () => {
    expect(() => cargarConfig({ ...BASE_ENV, JWT_SECRET: 'corto' })).toThrow(/JWT_SECRET/);
    expect(() => cargarConfig({ JWT_SECRET: BASE_ENV.JWT_SECRET })).toThrow(/DATABASE_URL/);
    expect(() => cargarConfig({ ...BASE_ENV, AI_API_URL: 'no-es-url' })).toThrow(/AI_API_URL/);
    expect(() => cargarConfig({ ...BASE_ENV, DB_SSL: 'quizas' })).toThrow(/DB_SSL/);
  });

  it('obtenerSslMode cae a auto si el valor no es válido', () => {
    expect(obtenerSslMode({ DB_SSL: 'disable' })).toBe('disable');
    expect(obtenerSslMode({ DB_SSL: 'require' })).toBe('require');
    expect(obtenerSslMode({ DB_SSL: 'invalido' })).toBe('auto');
    expect(obtenerSslMode({})).toBe('auto');
  });
});

describe('detección de TLS para PostgreSQL', () => {
  it('usa SSL para hosts de Supabase y URLs con sslmode=require', () => {
    expect(usaSsl('postgres://postgres.ref:clave@aws-0-us-east-1.pooler.supabase.com:6543/postgres')).toBe(true);
    expect(usaSsl('postgres://postgres.ref:clave@db.ref.supabase.co:5432/postgres')).toBe(true);
    expect(usaSsl('postgres://usuario:clave@host.ejemplo/db?sslmode=require')).toBe(true);
    expect(usaSsl('postgresql://usuario:clave@host.ejemplo/db?sslmode=verify-full')).toBe(true);
  });

  it('no usa SSL en local por defecto ni cuando DB_SSL=disable', () => {
    expect(usaSsl('postgres://postgres:postgres@localhost:5433/construmax')).toBe(false);
    expect(usaSsl('postgres://postgres.ref:clave@aws-0-us-east-1.pooler.supabase.com:6543/postgres', 'disable')).toBe(false);
  });

  it('DB_SSL=require fuerza SSL incluso en local; DB_SSL=auto respeta sslmode=disable', () => {
    expect(usaSsl('postgres://postgres:postgres@localhost:5433/construmax', 'require')).toBe(true);
    expect(usaSsl('postgres://usuario:clave@host.ejemplo/db?sslmode=disable', 'auto')).toBe(false);
  });
});
