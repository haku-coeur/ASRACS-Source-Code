// Adapted from ASCS/dashboard/js/serial.js. Transport never sends configuration on open.
export const serialSupported = () => typeof navigator !== 'undefined' && 'serial' in navigator;

export async function openSerial({ onLine, onClose, onError, port: suppliedPort } = {}) {
  if (!serialSupported()) throw new Error('Web Serial requires Chrome or Edge on localhost.');
  const port = suppliedPort ?? await navigator.serial.requestPort();
  await port.open({ baudRate: 115200, bufferSize: 1024 });
  let reader;
  let writer;
  let closed = false;
  let closePromise;
  let notified = false;
  let readLoop = Promise.resolve();
  const notify = () => { if (!notified) { notified = true; onClose?.(); } };
  const close = () => closePromise ??= (async () => {
    closed = true;
    try { await reader?.cancel(); } catch {}
    try { await readLoop; } catch {}
    try { reader?.releaseLock(); } catch {}
    try { writer?.releaseLock(); } catch {}
    try { await port.close(); } catch {}
    notify();
  })();
  try {
    reader = port.readable.getReader();
    writer = port.writable.getWriter();
  } catch (e) { await close(); throw e; }
  const encoder = new TextEncoder();
  let line = '';
  let overflow = false;
  readLoop = (async () => {
    try {
      while (!closed) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const byte of value) {
          if (byte === 10) {
            if (!overflow && line) onLine?.(line.replace(/\r$/, ''));
            line = ''; overflow = false;
          } else if (!overflow) {
            if (line.length >= 512) { line = ''; overflow = true; }
            else line += String.fromCharCode(byte);
          }
        }
      }
    } catch (e) { if (!closed) onError?.(e); }
    finally { if (!closed) setTimeout(() => void close(), 0); }
  })();
  return {
    kind: 'serial',
    port,
    send: async value => {
      if (closed) throw new Error('Serial port is closed');
      const bytes = encoder.encode(value.endsWith('\n') ? value : value + '\n');
      await writer.write(bytes);
    },
    close,
    done: readLoop,
  };
}
