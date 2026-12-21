// A desktop preload belongs to the parent window. Drop its subscriptions when
// Settings closes, even if the upstream component never receives an unmount.
if (parent !== window && !window.desktopBridge && parent.desktopBridge) {
  const disposers = new Set();
  const bridge = (api) =>
    new Proxy(
      {},
      {
        get(_, key) {
          const value = api[key];
          if (value && typeof value === "object") return bridge(value);
          if (typeof value !== "function" || !/^on[A-Z]/.test(String(key)))
            return value;
          return (...args) => {
            const off = value(...args);
            if (typeof off !== "function") return off;
            disposers.add(off);
            return () => {
              if (disposers.delete(off)) off();
            };
          };
        },
        has: (_, key) => key in api,
        ownKeys: () => Reflect.ownKeys(api),
        getOwnPropertyDescriptor: (_, key) =>
          key in api ? { configurable: true, enumerable: true } : undefined,
      },
    );
  window.desktopBridge = bridge(parent.desktopBridge);
  window.addEventListener(
    "pagehide",
    () => {
      for (const off of disposers) {
        try {
          off();
        } catch {
          /* Desktop is already closing. */
        }
      }
      disposers.clear();
    },
    { once: true },
  );
}
