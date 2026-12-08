/**
 * Hash routes, so GitHub Pages needs no server rewrites:
 *   #/host           the laptop
 *   #/join/<code>    a phone
 *   #/workbench      adding and fixing songs
 */
export type Route =
  | { name: 'home' }
  | { name: 'host' }
  | { name: 'join'; code: string }
  | { name: 'workbench' };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  switch (parts[0]) {
    case 'host':
      return { name: 'host' };
    case 'join':
      return parts[1] ? { name: 'join', code: parts[1].toUpperCase() } : { name: 'home' };
    case 'workbench':
      return { name: 'workbench' };
    default:
      return { name: 'home' };
  }
}

/** The current route, kept in step with the address bar. */
export function createRouter() {
  let route = $state(parseRoute(location.hash));
  const update = () => (route = parseRoute(location.hash));

  $effect(() => {
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  });

  return {
    get current() {
      return route;
    },
  };
}
