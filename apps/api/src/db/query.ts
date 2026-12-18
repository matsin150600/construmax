import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

export type Db = Pool | PoolClient;

/** Ejecuta una consulta parametrizada sobre un pool o un cliente en transacción. */
export function q<T extends QueryResultRow = QueryResultRow>(
  db: Db,
  texto: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  return (db as Pool).query<T>(texto, params as never[]);
}
