export type {
  DiagnosticEvent,
  DiagnosticHook,
  DiagnosticKind,
  LogEvent,
  LogListener,
  TryCatchResult,
} from "./diagnostics.js";
export {
  addDiagnosticListener,
  addLogListener,
  getDiagnosticHook,
  logError,
  logInfo,
  resetDiagnostics,
  setDiagnosticHook,
  tryCatchWarn,
  warnDegraded,
  warnNotImplemented,
  warnUnexpected,
} from "./diagnostics.js";
