/**
 * Keep the app at exactly one scale.
 *
 * The viewport meta tag (`user-scalable=no`, `maximum-scale=1`) and
 * `touch-action: pan-x pan-y` cover Android and the desktop browsers, but iOS
 * Safari ignores both for a pinch — it fires its own `gesture*` events instead
 * — and a double tap can still zoom where `touch-action` is not honoured.
 *
 * Every screen here is laid out for the device width, so a zoom never reveals
 * anything useful: it only slides the header, the tables and the tab bar out of
 * place. Hence the belt-and-braces lock below.
 *
 * @param {Document} [doc]
 * @returns {() => void} a function that removes the listeners again
 */
export function lockZoom(doc = typeof document === 'undefined' ? null : document) {
  if (!doc || typeof doc.addEventListener !== 'function') return () => {};

  const options = { passive: false };
  const stop = (event) => event.preventDefault();
  const stopPinch = (event) => {
    if (event && event.touches && event.touches.length > 1) event.preventDefault();
  };

  const handlers = [
    ['gesturestart', stop],
    ['gesturechange', stop],
    ['gestureend', stop],
    ['touchmove', stopPinch],
    ['dblclick', stop]
  ];
  for (const [type, handler] of handlers) doc.addEventListener(type, handler, options);

  return () => {
    const remove = doc.removeEventListener;
    if (typeof remove !== 'function') return;
    for (const [type, handler] of handlers) remove.call(doc, type, handler, options);
  };
}
