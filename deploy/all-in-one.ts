// Starts the simulator, API, and worker in one Node process for small hosts such as
// Render's free web service, which has no background workers and 512 MB of memory.
// Locally and in Docker Compose the three processes still run separately.
//
// The host routes public traffic to PORT, so the API listens there. The simulator and
// the worker metrics server stay on internal ports that the host does not expose.
process.env.API_PORT = process.env.PORT ?? process.env.API_PORT ?? '4000';
process.env.SIMULATOR_PORT ??= '4010';
process.env.WORKER_METRICS_PORT ??= '4002';
process.env.BLINKIT_BASE_URL ??= `http://localhost:${process.env.SIMULATOR_PORT}/blinkit`;
process.env.OMS_BASE_URL ??= `http://localhost:${process.env.SIMULATOR_PORT}/oms`;

await import('../apps/simulator/src/main');
await import('../apps/api/src/main');
await import('../apps/worker/src/main');
