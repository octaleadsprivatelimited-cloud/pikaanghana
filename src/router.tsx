import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
export const getRouter = (options: { nonce?: string; hostname?: string; clientEntry?: string } = {}) => {
  const queryClient = new QueryClient();
  const nonce = options.nonce ?? (typeof document === "undefined" ? undefined : document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.content);
  const clientEntry = options.clientEntry ?? (typeof document === "undefined" ? undefined : document.querySelector<HTMLScriptElement>('script[data-pika-client]')?.getAttribute("src") || undefined);

  const router = createRouter({
    routeTree,
    context: { queryClient, hostname: options.hostname, clientEntry, nonce },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
    ssr: { nonce },
  });

  return router;
};

declare module "@tanstack/react-router" {
  interface Register { router: ReturnType<typeof getRouter> }
}
