/** Stable per-browser device key used for device ownership & concurrent-stream policy. */
export function getDeviceId(): string {
  const KEY = 'ss_device_id';
  try {
    let id = localStorage.getItem(KEY);
    if (!id) { id = `web-${crypto.randomUUID()}`; localStorage.setItem(KEY, id); }
    return id;
  } catch { return `web-ephemeral-${Math.random().toString(36).slice(2, 12)}`; }
}
export function getDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Web browser';
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return `${browser}${os ? ` on ${os}` : ''}`;
}
