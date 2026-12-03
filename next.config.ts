import type { NextConfig } from "next";

// どのページにも付ける、基本的なセキュリティのヘッダー
const securityHeaders = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" }, // 他のサイトに埋め込まれて、ボタンを押させる攻撃を防ぐ
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
