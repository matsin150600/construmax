import { cargarArchivosEnv, cargarConfig } from './config/env';
import { crearPool } from './db/pool';
import { crearApp } from './app';
import { crearLogger } from './lib/logger';

async function main(): Promise<void> {
  cargarArchivosEnv();
  const config = cargarConfig();
  const logger = crearLogger(config.logLevel);
  const pool = crearPool(config.databaseUrl, 10, config.dbSsl);

  pool.on('error', (error) => {
    logger.error({ err: error }, 'Error inesperado en una conexión inactiva del pool');
  });

  const app = crearApp({ pool, config, logger });

  const servidor = app.listen(config.puerto, () => {
    logger.info({ puerto: config.puerto, entorno: config.nodeEnv }, 'API CONSTRUMAX escuchando');
  });

  let cerrando = false;
  const cerrar = (senal: string) => {
    if (cerrando) return;
    cerrando = true;
    logger.info({ senal }, 'Señal de apagado recibida; cerrando ordenadamente');
    const temporizador = setTimeout(() => {
      logger.fatal('No se pudo cerrar a tiempo; forzando salida');
      process.exit(1);
    }, 10_000);
    temporizador.unref();

    servidor.close((error) => {
      if (error) logger.error({ err: error }, 'Error al cerrar el servidor HTTP');
      void pool.end().finally(() => {
        logger.info('Apagado completado');
        process.exit(error ? 1 : 0);
      });
    });
  };

  process.on('SIGTERM', () => cerrar('SIGTERM'));
  process.on('SIGINT', () => cerrar('SIGINT'));
  process.on('unhandledRejection', (motivo) => {
    logger.error({ err: motivo }, 'Promesa rechazada sin manejar');
  });
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error('No se pudo iniciar la API:', error instanceof Error ? error.message : error);
  process.exit(1);
});
