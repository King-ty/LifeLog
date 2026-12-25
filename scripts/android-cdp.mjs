// Minimal Chrome DevTools Protocol client for driving a debug Android WebView.
// Usage:
//   PID=$(adb -s emulator-5554 shell pidof app.timeflow.mobile)
//   adb -s emulator-5554 forward tcp:9222 localabstract:webview_devtools_remote_$PID
//   import { connect, DOM } from './scripts/android-cdp.mjs';
// Only ever point this at a disposable emulator or test device, never a daily install.
const TARGETS =
  process.env.ANDROID_CDP_URL || 'http://127.0.0.1:9222/json/list';

export async function connect(url = TARGETS) {
  const targets = await (await fetch(url)).json();
  const page = targets.find((t) => t.type === 'page');
  if (!page)
    throw new Error(
      'No Android WebView page target; is the app running in a debug build?',
    );
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('CDP socket error'));
  });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const next = ++id;
      pending.set(next, { resolve, reject });
      ws.send(JSON.stringify({ id: next, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression: `(async () => { ${expression} })()`,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails)
      throw new Error(
        result.exceptionDetails.exception?.description ||
          result.exceptionDetails.text,
      );
    return result.result.value;
  };
  return { send, evaluate, close: () => ws.close() };
}

/** DOM helpers injected at the start of an `evaluate` body. */
export const DOM = `
  const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const visible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const byText = (selector, text, exact = true) =>
    [...document.querySelectorAll(selector)].find((el) => {
      if (!visible(el)) return false;
      const t = norm(el.innerText || el.textContent);
      return exact ? t === text : t.includes(text);
    });
  const clickText = (selector, text, exact = true) => {
    const el = byText(selector, text, exact);
    if (!el) throw new Error('Not found: ' + selector + ' "' + text + '"');
    el.scrollIntoView({ block: 'center' });
    el.click();
    return norm(el.innerText || el.textContent);
  };
  const setValue = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const bodyText = () => norm(document.body.innerText);
`;
