import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";
import {
  devicePreferences,
  loadPreferences,
  rawAudioChoice,
  setRawAudio,
  updatePreferences,
} from "../state/preferences";

const SRC_DIR = path.resolve(process.cwd(), "src");
const EFFECT_HOOKS = new Set(["useEffect", "useLayoutEffect"]);
const VOID_DOM_METHODS = new Set([
  "scrollIntoView",
  "scrollTo",
  "scrollBy",
  "focus",
  "blur",
  "click",
  "select",
  "showModal",
  "show",
  "close",
  "setSelectionRange",
]);

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function unwrapCallCalleeName(expr: ts.Expression): string | null {
  let target = expr;
  while (ts.isParenthesizedExpression(target) || ts.isAsExpression(target) || ts.isNonNullExpression(target)) {
    target = target.expression;
  }
  if (ts.isCallExpression(target)) {
    const callee = target.expression;
    if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
    if (ts.isIdentifier(callee)) return callee.text;
  }
  return null;
}

describe("effect cleanup crash guards", () => {
  it("never uses a concise-arrow useEffect/useLayoutEffect body that returns a DOM method call result", () => {
    const violations: string[] = [];
    for (const file of collectSourceFiles(SRC_DIR)) {
      const text = fs.readFileSync(file, "utf8");
      const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);

      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && node.arguments.length >= 1) {
          const hookName = ts.isIdentifier(node.expression)
            ? node.expression.text
            : ts.isPropertyAccessExpression(node.expression)
              ? node.expression.name.text
              : null;
          if (hookName && EFFECT_HOOKS.has(hookName)) {
            const callback = node.arguments[0];
            if (callback && ts.isArrowFunction(callback) && !ts.isBlock(callback.body)) {
              const callee = unwrapCallCalleeName(callback.body);
              if (callee && VOID_DOM_METHODS.has(callee)) {
                const { line } = source.getLineAndCharacterOfPosition(callback.body.getStart(source));
                const rel = path.relative(process.cwd(), file);
                violations.push(`${rel}:${line + 1} ${hookName}(() => ...${callee}())`);
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      };

      visit(source);
    }

    expect(violations).toEqual([]);
  });
});

describe("ErrorBoundary", () => {
  it("catches a thrown error, renders a recovery panel, and resets cleanly", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const onReset = vi.fn();

    try {
      const child = React.createElement("div", null, "Healthy child");
      const boundary = new ErrorBoundary({
        fallbackTitle: "Dialog crashed",
        inline: true,
        onReset,
        children: child,
      });

      // Healthy render returns children directly.
      expect(boundary.render()).toBe(child);

      // Simulate React catching a thrown error.
      const boom = new Error("destroy is not a function");
      const derived = ErrorBoundary.getDerivedStateFromError(boom);
      expect(derived.error).toBe(boom);
      boundary.state = derived;

      boundary.componentDidCatch(boom, { componentStack: "\n    at SearchList" });
      expect(consoleError).toHaveBeenCalledTimes(1);

      const fallbackHtml = renderToStaticMarkup(boundary.render() as React.ReactElement);
      expect(fallbackHtml).toContain("Dialog crashed");
      expect(fallbackHtml).toContain("destroy is not a function");
      expect(fallbackHtml).toContain("Try again");
      expect(fallbackHtml).toContain("Reload app");

      // Simulate clicking "Try again".
      const setState = vi.fn((next: Partial<{ error: Error | null }>) => {
        boundary.state = { ...boundary.state, ...next };
      });
      boundary.setState = setState as typeof boundary.setState;
      (boundary as unknown as { handleReset: () => void }).handleReset();

      expect(setState).toHaveBeenCalledWith({ error: null });
      expect(onReset).toHaveBeenCalledTimes(1);
      expect(boundary.render()).toBe(child);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("normalizes non-Error thrown values", () => {
    const derived = ErrorBoundary.getDerivedStateFromError("string boom");
    expect(derived.error).toBeInstanceOf(Error);
    expect(derived.error?.message).toBe("string boom");
  });
});

describe("preferences storage guards", () => {
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;

  afterEach(() => {
    Object.defineProperty(globalThis, "window", {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "localStorage", {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  function installStorage(storage: Partial<Storage>) {
    Object.defineProperty(globalThis, "window", {
      value: {},
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
      writable: true,
    });
  }

  it("recovers gracefully from corrupted JSON in localStorage", async () => {
    installStorage({
      getItem: vi.fn(() => "{not valid json"),
      setItem: vi.fn(),
    });

    await expect(loadPreferences()).resolves.toBeUndefined();
    expect(devicePreferences()).toEqual({});
  });

  it("recovers gracefully from non-object JSON in localStorage", async () => {
    installStorage({
      getItem: vi.fn(() => '["unexpected","array"]'),
      setItem: vi.fn(),
    });

    await expect(loadPreferences()).resolves.toBeUndefined();
    expect(devicePreferences()).toEqual({});
  });

  it("does not throw when localStorage access throws", async () => {
    const denied = () => {
      throw new Error("SecurityError");
    };
    installStorage({
      getItem: vi.fn(denied),
      setItem: vi.fn(denied),
    });

    expect(rawAudioChoice()).toBeNull();
    expect(() => setRawAudio(true)).not.toThrow();
    await expect(loadPreferences()).resolves.toBeUndefined();
    expect(devicePreferences()).toEqual({});
    await expect(updatePreferences({ chatWidth: "wide" })).resolves.toBeUndefined();
  });
});
