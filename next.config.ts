import type { NextConfig } from "next";

// Seiten, die das Ideen-Board in einem iframe anzeigen dürfen: das Portal. Alle anderen
// Einbettungen blockiert der Browser weiterhin (Schutz vor Clickjacking).
// Weitere Adressen mit Leerzeichen getrennt in der Umgebungsvariable FRAME_ANCESTORS.
const frameAncestors = [
  "https://portal-psi-six-27.vercel.app",
  "https://portal-marcelstalder-5140s-projects.vercel.app",
  ...(process.env.FRAME_ANCESTORS ?? "").split(/\s+/).filter(Boolean),
];

const securityHeaders = [
  { key: "Content-Security-Policy", value: `frame-ancestors ${frameAncestors.join(" ")}` },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

// Kennung dieses Deployments, beim Build in Client und Server gleich eingebaut: Ein offener Tab erkennt damit,
// dass inzwischen eine neuere Version läuft, und lädt sich neu (siehe useAppData). Lokal leer = keine Prüfung.
const appVersion = process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || "";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  env: { NEXT_PUBLIC_APP_VERSION: appVersion },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
