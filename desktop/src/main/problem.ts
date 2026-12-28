import type { Problem } from '../shared/types';

/** An error the person sees as it is written */
export class ProblemError extends Error {
  readonly problem: Problem;

  constructor(
    title: string,
    detail = '',
    kind: Problem['kind'] = 'failed',
    options?: ErrorOptions,
  ) {
    super(title, options);
    this.name = 'ProblemError';
    this.problem = { kind, title, detail };
  }
}
