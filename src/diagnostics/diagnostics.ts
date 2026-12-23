/**
 * Runtime diagnostics — the house replacement for `// TODO` / `// FIXME`.
 *
 * A TODO never runs. These fire the first time the code path is actually hit,
 * dedup'd per category and detail, greppable, and routable to a debug panel via the hook.
 *
 *   warnDegraded("Chart.scale", "linear interp; cubic deferred, upstream:120-140")
 *   warnNotImplemented("Export.pdf", "exists upstream, not ported yet")
 *   warnUnexpected("Api.parse", "expected number, got string", { value })
 */

export type DiagnosticKind = "not-implemented" | "degraded" | "unexpected";

export type DiagnosticEvent = {
  kind: DiagnosticKind;
  category: string;
  detail: string;
  stack: string;
  data?: Record<string, unknown>;
  timestamp: number;
};

export type DiagnosticHook = (event: DiagnosticEvent) => void;

/** An ordinary log entry. A type of its own, so a match over DiagnosticKind stays exhaustive. */
export type LogEvent = Omit<DiagnosticEvent, "kind"> & { kind: "info" | "error" };

export type LogListener = (event: LogEvent) => void;

let hook: DiagnosticHook | null = null;
const listeners = new Set<DiagnosticHook>();
const logListeners = new Set<LogListener>();

/** The app's own hook: one slot, the last call wins. A library uses `addDiagnosticListener`. */
export function setDiagnosticHook(next: DiagnosticHook | null): void {
  hook = next;
}

/** Subscribe next to the hook and to other listeners. Returns the unsubscribe function. */
export function addDiagnosticListener(listener: DiagnosticHook): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Subscribe to `logInfo` and `logError`. Returns the unsubscribe function. */
export function addLogListener(listener: LogListener): () => void {
  logListeners.add(listener);
  return () => {
    logListeners.delete(listener);
  };
}

/** The currently installed hook, or null. */
export function getDiagnosticHook(): DiagnosticHook | null {
  return hook;
}

const seen = new Set<string>();

// A different detail on the same category is a different degraded path, so it reports too.
function dedupKey(kind: DiagnosticKind, category: string, detail: string): string {
  return JSON.stringify([kind, category, detail]);
}

/** Clear the dedup set (and, optionally in tests, start from a clean slate). */
export function resetDiagnostics(): void {
  seen.clear();
}

// Own frames to skip: miniStack, the emit function, the public function. V8 puts a
// header line ("Error") above them, Safari and Firefox do not.
const OWN_FRAMES = 3;
const CALLER_FRAMES = 3;

function miniStack(): string {
  const lines = (new Error().stack ?? "").split("\n");
  const first = OWN_FRAMES + (lines[0]?.startsWith("Error") ? 1 : 0);
  return lines
    .slice(first, first + CALLER_FRAMES)
    .map((line) => line.trim())
    .join(" > ");
}

function emit(
  kind: DiagnosticKind,
  category: string,
  detail: string,
  data?: Record<string, unknown>,
): void {
  const event: DiagnosticEvent =
    data === undefined
      ? { kind, category, detail, stack: miniStack(), timestamp: Date.now() }
      : { kind, category, detail, stack: miniStack(), data, timestamp: Date.now() };
  hook?.(event);
  for (const listener of listeners) listener(event);
}

function emitLog(
  kind: LogEvent["kind"],
  category: string,
  detail: string,
  data?: Record<string, unknown>,
): void {
  const event: LogEvent = {
    kind,
    category,
    detail,
    stack: miniStack(),
    timestamp: Date.now(),
    ...(data === undefined ? {} : { data }),
  };
  for (const listener of logListeners) listener(event);
}

/** This path works, but not the way it should. Fires once per category and detail. */
export function warnDegraded(category: string, detail: string): void {
  const key = dedupKey("degraded", category, detail);
  if (seen.has(key)) return;
  seen.add(key);
  emit("degraded", category, detail);
  console.warn(`⚡ DEGRADED ${category}: ${detail}`);
}

/** This path does nothing yet. Fires once per category and detail. */
export function warnNotImplemented(category: string, detail: string): void {
  const key = dedupKey("not-implemented", category, detail);
  if (seen.has(key)) return;
  seen.add(key);
  emit("not-implemented", category, detail);
  console.warn(`⚠ NOT IMPLEMENTED ${category}: ${detail}`);
}

/** Reality contradicted an assumption. Always fires — never dedup'd. */
export function warnUnexpected(
  category: string,
  detail: string,
  data?: Record<string, unknown>,
): void {
  emit("unexpected", category, detail, data);
  console.error(`🔴 UNEXPECTED ${category}: ${detail}`, data ?? "");
}

/** A lifecycle or ops message, nothing is wrong. Always fires. */
export function logInfo(category: string, detail: string, data?: Record<string, unknown>): void {
  emitLog("info", category, detail, data);
  // biome-ignore lint/suspicious/noConsole: the log sink itself
  console.log(`ℹ INFO ${category}: ${detail}`, data ?? "");
}

/** Report a caught value. An Error keeps its name, message and stack in `data`. Always fires. */
export function logError(category: string, err: unknown, detail?: string): void {
  const data: Record<string, unknown> =
    err instanceof Error
      ? { name: err.name, message: err.message, stack: err.stack ?? "" }
      : { err };
  const text = detail ?? (err instanceof Error ? err.message : String(err));
  emitLog("error", category, text, data);
  console.error(`❌ ERROR ${category}: ${text}`, data);
}

export type TryCatchResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Run `fn`, sync or async. A throw goes through `logError` and comes back as `{ ok: false }`. */
export async function tryCatchWarn<T>(
  category: string,
  fn: () => T | Promise<T>,
): Promise<TryCatchResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    logError(category, error);
    return { ok: false, error };
  }
}
