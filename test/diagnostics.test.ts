import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addDiagnosticListener,
  addLogListener,
  type DiagnosticEvent,
  type LogEvent,
  logError,
  logInfo,
  resetDiagnostics,
  setDiagnosticHook,
  tryCatchWarn,
  warnDegraded,
  warnNotImplemented,
  warnUnexpected,
} from "../src/diagnostics/index.js";

describe("runtime diagnostics", () => {
  let events: DiagnosticEvent[];

  beforeEach(() => {
    events = [];
    resetDiagnostics();
    setDiagnosticHook((event) => events.push(event));
    // biome-ignore lint/suspicious/noEmptyBlockStatements: a deliberate no-op, not an unfinished block
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // biome-ignore lint/suspicious/noEmptyBlockStatements: a deliberate no-op, not an unfinished block
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    setDiagnosticHook(null);
    resetDiagnostics();
    vi.restoreAllMocks();
  });

  it("reports a degraded path with its category and detail", () => {
    warnDegraded("Chart.scale", "linear interp; cubic deferred");

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "degraded",
      category: "Chart.scale",
      detail: "linear interp; cubic deferred",
    });
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("fires a degraded warning only once per category and detail", () => {
    warnDegraded("Chart.scale", "first");
    warnDegraded("Chart.scale", "first");

    expect(events).toHaveLength(1);
    expect(events[0]?.detail).toBe("first");
  });

  it("fires again when the same category comes with a different detail", () => {
    warnDegraded("Chart.scale", "first");
    warnDegraded("Chart.scale", "second");
    warnNotImplemented("Export.pdf", "A");
    warnNotImplemented("Export.pdf", "B");

    expect(events.map((e) => e.detail)).toEqual(["first", "second", "A", "B"]);
  });

  it("keeps category and detail apart in the dedup key", () => {
    warnDegraded("a:b", "c");
    warnDegraded("a", "b:c");

    expect(events).toHaveLength(2);
  });

  it("dedups not-implemented separately from degraded on the same category", () => {
    warnDegraded("Export.pdf", "degraded");
    warnNotImplemented("Export.pdf", "missing");

    expect(events.map((e) => e.kind)).toEqual(["degraded", "not-implemented"]);
  });

  it("fires again after resetDiagnostics", () => {
    warnNotImplemented("Export.pdf", "missing");
    resetDiagnostics();
    warnNotImplemented("Export.pdf", "missing");

    expect(events).toHaveLength(2);
  });

  it("never dedups warnUnexpected, and carries its data", () => {
    warnUnexpected("Api.parse", "expected number", { value: "x" });
    warnUnexpected("Api.parse", "expected number", { value: "y" });

    expect(events).toHaveLength(2);
    expect(events[0]?.data).toEqual({ value: "x" });
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it("omits the data key entirely when none is given", () => {
    warnUnexpected("Api.parse", "expected number");
    expect("data" in (events[0] ?? {})).toBe(false);
  });

  it("attaches a call-site stack to every event", () => {
    warnDegraded("Chart.scale", "detail");
    expect(events[0]?.stack).toEqual(expect.any(String));
  });

  it("starts the stack at the caller, not inside the package", () => {
    function chartScale() {
      warnDegraded("Chart.scale", "detail");
    }
    chartScale();
    expect(events[0]?.stack.split(" > ")[0]).toContain("chartScale");
  });

  it("reaches every listener next to the hook, until it unsubscribes", () => {
    const a: string[] = [];
    const b: string[] = [];
    const offA = addDiagnosticListener((e) => a.push(e.detail));
    const offB = addDiagnosticListener((e) => b.push(e.detail));
    warnDegraded("Chart.scale", "one");
    offA();
    warnDegraded("Chart.scale", "two");
    offB();

    expect(a).toEqual(["one"]);
    expect(b).toEqual(["one", "two"]);
    expect(events.map((e) => e.detail)).toEqual(["one", "two"]);
  });

  it("stops reporting once the hook is cleared", () => {
    setDiagnosticHook(null);
    warnDegraded("Chart.scale", "detail");
    expect(events).toHaveLength(0);
  });
});

describe("log entries", () => {
  let logs: LogEvent[];
  let off: () => void;

  beforeEach(() => {
    logs = [];
    off = addLogListener((event) => logs.push(event));
    // biome-ignore lint/suspicious/noEmptyBlockStatements: a deliberate no-op, not an unfinished block
    vi.spyOn(console, "log").mockImplementation(() => {});
    // biome-ignore lint/suspicious/noEmptyBlockStatements: a deliberate no-op, not an unfinished block
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    off();
    setDiagnosticHook(null);
    vi.restoreAllMocks();
  });

  it("reports every logInfo, and leaves the diagnostic hook alone", () => {
    const hook = vi.fn();
    setDiagnosticHook(hook);
    logInfo("server.boot", "listening", { port: 7800 });
    logInfo("server.boot", "listening");

    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({ kind: "info", category: "server.boot", data: { port: 7800 } });
    expect("data" in (logs[1] ?? {})).toBe(false);
    expect(hook).not.toHaveBeenCalled();
  });

  it("keeps the name, message and stack of an Error", () => {
    logError("polling.tick", new TypeError("boom"));
    logError("polling.tick", "plain", "said differently");

    expect(logs[0]).toMatchObject({
      kind: "error",
      detail: "boom",
      data: { name: "TypeError", message: "boom", stack: expect.any(String) },
    });
    expect(logs[1]).toMatchObject({ detail: "said differently", data: { err: "plain" } });
  });

  it("tryCatchWarn returns the value, or the error after logging it", async () => {
    const error = new Error("boom");
    expect(await tryCatchWarn("op", () => 1)).toEqual({ ok: true, value: 1 });
    expect(await tryCatchWarn("op", () => Promise.reject(error))).toEqual({ ok: false, error });
    expect(logs.map((e) => e.detail)).toEqual(["boom"]);
  });
});
