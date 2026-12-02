export const routeLoaders = {
  '/': () => import('../pages/Landing'),
  '/login': () => import('../features/login/login.page'),
  '/signup': () => import('../features/signup/signup.page'),
  '/invite': () => import('../pages/Invitation'),
  '/privacy-policy': () => import('../pages/PrivacyPolicy'),
  '/terms-of-service': () => import('../pages/TermsOfService'),
  '/contact': () => import('../pages/Contact'),
  '/dashboard': () => import('../features/dashboard/dashboard.page'),
  '/integrations': () => import('../pages/Integrations'),
  '/transactions': () => import('../pages/Transactions'),
  '/approvals': () => import('../pages/Approvals'),
  '/analytics': () => import('../pages/Analytics'),
  '/insights': () => import('../pages/Insights'),
  '/finance': () => import('../pages/Finance'),
  '/team': () => import('../pages/Team'),
  '/settings': () => import('../pages/Settings'),
};

const prefetchedRoutes = new Set();

export function prefetchRoute(pathname) {
  const loader = routeLoaders[pathname];
  if (!loader || prefetchedRoutes.has(pathname)) {
    return;
  }

  prefetchedRoutes.add(pathname);
  loader().catch(() => {
    prefetchedRoutes.delete(pathname);
  });
}
