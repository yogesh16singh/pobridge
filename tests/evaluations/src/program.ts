import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStack, stopStack } from '../../support/stack';
import { scenarios } from './scenarios';

type Result = {
  id: string;
  name: string;
  status: 'pass' | 'fail';
  durationMs: number;
  error: string | null;
};

export async function main(): Promise<void> {
  const started = new Date();
  const results: Result[] = [];
  const ctx = await startStack();
  try {
    for (const scenario of scenarios) {
      const scenarioStarted = performance.now();
      try {
        await scenario.run(ctx);
        const durationMs = Math.round(performance.now() - scenarioStarted);
        results.push({ id: scenario.id, name: scenario.name, status: 'pass', durationMs, error: null });
        console.log(`PASS ${scenario.id} ${scenario.name} (${durationMs} ms)`);
      } catch (error) {
        const durationMs = Math.round(performance.now() - scenarioStarted);
        const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
        results.push({ id: scenario.id, name: scenario.name, status: 'fail', durationMs, error: message });
        console.error(`FAIL ${scenario.id} ${scenario.name} (${durationMs} ms)`);
        console.error(message);
      }
    }
  } finally {
    await stopStack();
  }

  const passed = results.filter((result) => result.status === 'pass').length;
  const failed = results.length - passed;
  const report = {
    generatedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    passed,
    failed,
    durationMs: results.reduce((sum, result) => sum + result.durationMs, 0),
    scenarios: results,
  };
  const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../reports');
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'latest.json'), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(path.join(directory, 'latest.md'), render(report));
  console.log(`Evaluation ${passed}/${results.length} passed in ${report.durationMs} ms`);
  if (failed > 0) process.exitCode = 1;
}

function render(report: {
  generatedAt: string;
  finishedAt: string;
  passed: number;
  failed: number;
  durationMs: number;
  scenarios: Result[];
}): string {
  const lines = [
    '# POBridge evaluation report',
    '',
    `Generated ${report.generatedAt}. Finished ${report.finishedAt}.`,
    '',
    `${report.passed} passed, ${report.failed} failed, ${report.durationMs} ms total.`,
    '',
    '| Scenario | Result | Duration |',
    '| --- | --- | ---: |',
    ...report.scenarios.map((scenario) => `| ${scenario.id} ${scenario.name} | ${scenario.status} | ${scenario.durationMs} ms |`),
    '',
  ];
  const failures = report.scenarios.filter((scenario) => scenario.error);
  if (failures.length > 0) {
    lines.push('## Failures', '');
    for (const failure of failures) {
      lines.push(`### ${failure.id} ${failure.name}`, '', '```', failure.error ?? '', '```', '');
    }
  }
  return `${lines.join('\n')}\n`;
}
