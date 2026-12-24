// A desktop preload belongs to the parent window. Drop its subscriptions when
// Settings closes, even if the upstream component never receives an unmount.
if (parent !== window && !window.desktopBridge && parent.desktopBridge) {
  const disposers = new Set();
  const parentObjectProto = parent?.Object?.prototype;
  const isPlainObject = (value) => {
    if (!value || typeof value !== "object") return false;
    const proto = Object.getPrototypeOf(value);
    return (
      proto === null ||
      proto === Object.prototype ||
      proto === parentObjectProto
    );
  };
  const wrapValue = (api, key, value) => {
    if (isPlainObject(value)) return bridge(value);
    if (typeof value !== "function") return value;
    if (!/^on[A-Z]/.test(String(key))) return value.bind(api);
    return (...args) => {
      const off = value.apply(api, args);
      if (typeof off !== "function") return off;
      disposers.add(off);
      return () => {
        if (disposers.delete(off)) off();
      };
    };
  };
  const bridge = (api) =>
    new Proxy(
      {},
      {
        get(_, key) {
          return wrapValue(api, key, api[key]);
        },
        has: (_, key) => key in api,
        ownKeys: () => Reflect.ownKeys(api),
        getOwnPropertyDescriptor: (_, key) => {
          if (!(key in api)) return undefined;
          const desc = Reflect.getOwnPropertyDescriptor(api, key);
          return {
            configurable: true,
            enumerable: desc ? Boolean(desc.enumerable) : true,
            writable: true,
            value: wrapValue(api, key, api[key]),
          };
        },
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
