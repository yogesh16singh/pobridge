export class SimulatedProcessKill extends Error {
  override readonly name = 'SimulatedProcessKill';
}

export class NotFoundError extends Error {
  override readonly name = 'NotFoundError';
}

export class ForbiddenError extends Error {
  override readonly name = 'ForbiddenError';
}

export class ConflictError extends Error {
  override readonly name = 'ConflictError';
}

export class PartialScanError extends Error {
  override readonly name = 'PartialScanError';
}
