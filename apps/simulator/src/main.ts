import { env } from '@pobridge/config';
import { logger } from '@pobridge/observability';
import { createSimulatorApp } from './app';

const app = createSimulatorApp();
app.listen(env.SIMULATOR_PORT, () => {
  logger.info({ port: env.SIMULATOR_PORT }, 'simulator listening');
});
