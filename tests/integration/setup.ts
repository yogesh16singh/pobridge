import { isolateTestEnvironment } from '../support/isolate';

await isolateTestEnvironment({
  database: 'pobridge_integration',
  redisDatabase: 4,
  simulatorPort: 4021,
  apiPort: 4020,
});
