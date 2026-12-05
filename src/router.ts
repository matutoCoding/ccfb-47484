// Hash 路由
export type RouteName = 'caves' | 'batches' | 'shots' | 'passage' | 'dive' | 'drawings';

export interface Route {
  name: RouteName;
  param?: string;
}

const ROUTES: RouteName[] = ['caves', 'batches', 'shots', 'passage', 'dive', 'drawings'];

export function parseHash(): Route {
  const raw = location.hash.replace(/^#\/?/, '');
  const [name, param] = raw.split('/');
  if (ROUTES.includes(name as RouteName)) return { name: name as RouteName, param };
  return { name: 'caves' };
}

export function navigate(name: RouteName, param?: string): void {
  location.hash = param ? `/${name}/${param}` : `/${name}`;
}

export function onRouteChange(fn: (r: Route) => void): () => void {
  const handler = () => fn(parseHash());
  window.addEventListener('hashchange', handler);
  return () => window.removeEventListener('hashchange', handler);
}
