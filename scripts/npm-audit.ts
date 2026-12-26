/**
 * Stub for the red run of shyden-labs/repo-template#464: the tests compile against it and fail.
 */

export interface Exception {
  advisory: string;
  package: string;
  expires: string;
  ticket: string;
  why: string;
}

export interface Finding {
  advisory: string;
  package: string;
  severity: string;
  title: string;
}

export interface AuditOptions {
  exceptions?: string | undefined;
  today: string;
}

function notWritten(...inputs: unknown[]): never {
  throw new Error(`not written (${String(inputs.length)} inputs)`);
}

export function findings(report: unknown): Finding[] {
  return notWritten(report);
}

export function parseExceptions(text: string): Exception[] {
  return notWritten(text);
}

export function judge(found: Finding[], exceptions: Exception[], today: string): string[] {
  return notWritten(found, exceptions, today);
}

export function audit(options: AuditOptions): Promise<number> {
  return Promise.reject(new Error(`not written (${options.today})`));
}
