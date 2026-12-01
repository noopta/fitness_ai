// Build-time prerender of public routes (script/prerender-routes.tsx).
//
// Renders one route of the real app to HTML on the server, so crawlers and AI
// engines that don't run JavaScript get the page's own text, title, canonical
// and JSON-LD instead of the empty app shell. The browser still boots the app
// with createRoot, which replaces this markup on load.
import { renderToString } from "react-dom/server";
import { splitHead, type RenderedRoute } from "./lib/prerenderShell";
import { HelmetProvider } from "react-helmet-async";
import { Router as WouterRouter } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { AuthProvider } from "@/context/AuthContext";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppRoutes } from "./App";

export function render(path: string): RenderedRoute {
  const ctx = {};
  const html = renderToString(
    <HelmetProvider context={ctx}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <TooltipProvider>
            <WouterRouter ssrPath={path}>
              <AppRoutes />
            </WouterRouter>
          </TooltipProvider>
        </AuthProvider>
      </QueryClientProvider>
    </HelmetProvider>,
  );
  // react-helmet-async 3 on React 19 renders <title>, <meta> and <link> inline
  // (React hoists them in the browser), so lift them out of the markup here.
  return splitHead(html);
}
