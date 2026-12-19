import type { NextConfig } from "next";

// Cabeceras de seguridad básicas para todas las páginas. (HSTS ya lo pone
// Vercel por su cuenta.)
const securityHeaders = [
  // Nadie puede meter la app dentro de un <iframe> de otra web para
  // engañar a alguien y que pulse botones sin darse cuenta.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
