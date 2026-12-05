// 极简 DOM 构建辅助
export type ElChild = Node | string | number | boolean | null | undefined;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | EventListener | undefined> = {},
  ...children: ElChild[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'class') {
      node.className = String(v);
    } else if (k === 'value') {
      (node as HTMLInputElement).value = String(v);
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child === false || child === null || child === undefined || child === true) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node: HTMLElement): void {
  node.replaceChildren();
}

export function fmt(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return '—';
  return n.toFixed(digits);
}

export function fmtRatio(n: number): string {
  if (!Number.isFinite(n)) return '∞(完全闭合)';
  return `1 / ${Math.round(n).toLocaleString()}`;
}

export function toast(message: string, kind: 'info' | 'error' | 'ok' = 'info'): void {
  const box = document.getElementById('toast-root')!;
  const t = el('div', { class: `toast toast-${kind}` }, message);
  box.append(t);
  setTimeout(() => {
    t.classList.add('toast-out');
    setTimeout(() => t.remove(), 400);
  }, 2600);
}

export function confirmDialog(message: string): Promise<boolean> {
  return Promise.resolve(window.confirm(message));
}

export function downloadDataUrl(filename: string, dataUrl: string): void {
  const a = el('a', { href: dataUrl, download: filename }) as HTMLAnchorElement;
  document.body.append(a);
  a.click();
  a.remove();
}
