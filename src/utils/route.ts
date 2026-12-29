export type Route = { name: 'home' } | { name: 'body' } | { name: 'exercise'; id: string };

/** 解析 Hash 路由：#/ → 首页，#/body → 身体变化，#/exercise/:id → 动作详情；其余归回首页 */
export function parseHash(hash: string): Route {
  const raw = (hash || '').replace(/^#/, '');
  const path = raw.split('?')[0].replace(/^\/+/, '');
  if (path === '' || path === '/') return { name: 'home' };
  if (path === 'body') return { name: 'body' };
  const match = /^exercise\/([^/]+)\/?$/.exec(path);
  if (match) {
    let id = match[1];
    try {
      id = decodeURIComponent(id);
    } catch {
      // keep raw id
    }
    return { name: 'exercise', id };
  }
  return { name: 'home' };
}

export function exerciseHash(id: string): string {
  return `#/exercise/${encodeURIComponent(id)}`;
}

export const HOME_HASH = '#/';
export const BODY_HASH = '#/body';
