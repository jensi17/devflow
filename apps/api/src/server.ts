import { createApp } from './app';
import { loadEnv } from './config/env';
import { logger } from './config/logger';

const env = loadEnv();
const app = createApp(env);

app.listen(env.PORT, () => {
  logger.info(`DevFlow API listening on port ${env.PORT} (${env.NODE_ENV})`);
});
