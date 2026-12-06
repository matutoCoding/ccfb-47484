// 极简哈希路由
export type Route =
  | { page: 'caves' }
  | { page: 'batches' }
  | { page: 'survey' }
  | { page: 'tunnel' }
  | { page: 'plan' }
  | { page: 'drawings' };

const PAGES: Route['page'][] = ['caves', 'batches', 'survey', 'tunnel', 'plan', 'drawings'];

export function parseRoute(hash: string): Route {
  const page = hash.replace('#/', '') as Route['page'];
  return PAGES.includes(page) ? { page } : { page: 'caves' };
}

export function navigate(page: Route['page']): void {
  location.hash = `#/${page}`;
}

export function onRouteChange(fn: (r: Route) => void): () => void {
  const handler = (): void => fn(parseRoute(location.hash));
  window.addEventListener('hashchange', handler);
  return () => window.removeEventListener('hashchange', handler);
}
