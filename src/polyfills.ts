/* Polyfills for old Android WebView (Android 8 / Chrome 69).
 * The tablet uses Chrome 69, which lacks these newer browser APIs.
 * Import this file first in main.tsx. */

const g: any = typeof globalThis !== 'undefined' ? globalThis : window;

// queueMicrotask (Chrome 71)
if (typeof g.queueMicrotask !== 'function') {
  const resolved = Promise.resolve();
  g.queueMicrotask = (cb: () => void) => {
    resolved.then(cb).catch((e) => setTimeout(() => { throw e; }, 0));
  };
}

// Object.fromEntries (Chrome 73)
if (typeof Object.fromEntries !== 'function') {
  (Object as any).fromEntries = function (entries: Iterable<[any, any]>) {
    const obj: any = {};
    const it: Iterator<any> = (entries as any)[Symbol.iterator]();
    let step = it.next();
    while (!step.done) {
      obj[step.value[0]] = step.value[1];
      step = it.next();
    }
    return obj;
  };
}

// Object.hasOwn (Chrome 93)
if (typeof (Object as any).hasOwn !== 'function') {
  (Object as any).hasOwn = (obj: any, key: PropertyKey) =>
    Object.prototype.hasOwnProperty.call(obj, key);
}

// Array.prototype.at (Chrome 92)
if (typeof Array.prototype.at !== 'function') {
  Object.defineProperty(Array.prototype, 'at', {
    value: function (this: any[], index: number) {
      const i = Math.trunc(index) || 0;
      return this[i < 0 ? this.length + i : i];
    },
    writable: true,
    configurable: true,
  });
}

// String.prototype.at (Chrome 92)
if (typeof (String.prototype as any).at !== 'function') {
  Object.defineProperty(String.prototype, 'at', {
    value: function (this: string, index: number) {
      const i = Math.trunc(index) || 0;
      const pos = i < 0 ? this.length + i : i;
      return pos < 0 || pos >= this.length ? undefined : this.charAt(pos);
    },
    writable: true,
    configurable: true,
  });
}

// String.prototype.replaceAll (Chrome 85)
if (typeof (String.prototype as any).replaceAll !== 'function') {
  Object.defineProperty(String.prototype, 'replaceAll', {
    value: function (this: string, search: any, replacement: any) {
      if (search instanceof RegExp) {
        if (!search.global) throw new TypeError('replaceAll must be called with a global RegExp');
        return this.replace(search, replacement);
      }
      return this.split(search).join(replacement);
    },
    writable: true,
    configurable: true,
  });
}

// Promise.allSettled (Chrome 76)
if (typeof (Promise as any).allSettled !== 'function') {
  (Promise as any).allSettled = function (iterable: Iterable<any>) {
    return Promise.all(
      Array.from(iterable).map((p) =>
        Promise.resolve(p).then(
          (value) => ({ status: 'fulfilled', value }),
          (reason) => ({ status: 'rejected', reason })
        )
      )
    );
  };
}

// Promise.any (Chrome 85)
if (typeof (Promise as any).any !== 'function') {
  (Promise as any).any = function (iterable: Iterable<any>) {
    return new Promise((resolve, reject) => {
      const items = Array.from(iterable);
      let rejected = 0;
      if (items.length === 0) return reject(new Error('All promises were rejected'));
      items.forEach((p) => {
        Promise.resolve(p).then(resolve, () => {
          rejected += 1;
          if (rejected === items.length) reject(new Error('All promises were rejected'));
        });
      });
    });
  };
}

// AbortSignal.timeout (Chrome 103)
if (typeof AbortSignal !== 'undefined' && typeof (AbortSignal as any).timeout !== 'function') {
  (AbortSignal as any).timeout = (ms: number) => {
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort(
        typeof DOMException !== 'undefined'
          ? new DOMException('The operation timed out.', 'TimeoutError')
          : new Error('Timeout')
      );
    }, ms);
    return controller.signal;
  };
}

// crypto.randomUUID (Chrome 92)
if (typeof g.crypto !== 'undefined' && typeof g.crypto.randomUUID !== 'function') {
  g.crypto.randomUUID = function () {
    const bytes = new Uint8Array(16);
    g.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex: string[] = [];
    for (let i = 0; i < 16; i += 1) hex.push((bytes[i] + 0x100).toString(16).substring(1));
    return (
      hex.slice(0, 4).join('') +
      '-' +
      hex.slice(4, 6).join('') +
      '-' +
      hex.slice(6, 8).join('') +
      '-' +
      hex.slice(8, 10).join('') +
      '-' +
      hex.slice(10, 16).join('')
    );
  };
}

// structuredClone (Chrome 98)
if (typeof g.structuredClone !== 'function') {
  g.structuredClone = (value: any) => JSON.parse(JSON.stringify(value));
}
