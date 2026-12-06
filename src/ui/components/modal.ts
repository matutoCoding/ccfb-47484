// 轻量 DOM 工具
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | EventListener> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'class') {
      node.className = String(v);
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    node.append(child instanceof Node ? child : document.createTextNode(child));
  }
  return node;
}

export function openModal(title: string, content: HTMLElement, onMount?: (modal: HTMLElement) => void): () => void {
  const mask = el('div', { class: 'modal-mask' });
  const modal = el('div', { class: 'modal' });
  const head = el('div', { class: 'modal-head' },
    el('h3', { class: 'section-title', style: 'margin:0' }, title),
    el('button', {
      class: 'ghost small',
      onClick: () => close(),
    }, '关闭'),
  );
  modal.append(head, content);
  mask.append(modal);
  mask.addEventListener('click', (e) => { if (e.target === mask) close(); });
  document.body.append(mask);
  function close(): void {
    mask.remove();
    document.removeEventListener('keydown', esc);
  }
  function esc(e: KeyboardEvent): void { if (e.key === 'Escape') close(); }
  document.addEventListener('keydown', esc);
  onMount?.(modal);
  return close;
}

export function field(label: string, input: HTMLElement): HTMLElement {
  return el('label', { class: 'field' }, label, input);
}

export function numInput(value: number, step = 0.1): HTMLInputElement {
  const i = el('input', { type: 'number', step: String(step), value: String(value) }) as HTMLInputElement;
  return i;
}

export function textInput(value: string): HTMLInputElement {
  return el('input', { type: 'text', value }) as HTMLInputElement;
}

export function toast(msg: string, kind: 'ok' | 'warn' | 'err' = 'ok'): void {
  const node = el('div', {
    style: `position:fixed;top:18px;right:18px;z-index:99;padding:12px 18px;border-radius:10px;
      background:${kind === 'ok' ? 'rgba(16,185,129,0.92)' : kind === 'warn' ? 'rgba(245,158,11,0.95)' : 'rgba(239,68,68,0.95)'};
      color:#08131f;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,.4)`,
  }, msg);
  document.body.append(node);
  setTimeout(() => node.remove(), 2800);
}

export function fmt(n: number, digits = 2): string {
  if (!isFinite(n)) return '∞';
  return n.toFixed(digits);
}
