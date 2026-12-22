import { isolateTestEnvironment } from '../../support/isolate';

process.env.ENABLE_TEST_HOOKS = 'true';
process.env.LOG_LEVEL = 'warn';

await isolateTestEnvironment({
  database: 'pobridge_eval',
  redisDatabase: 5,
  simulatorPort: 4031,
  apiPort: 4030,
});

const { main } = await import('./program');
await main();
