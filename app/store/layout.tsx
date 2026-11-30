import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "店舗管理画面",
  manifest: "/store.webmanifest",
  appleWebApp: {
    capable: true,
    title: "AkiBoard店舗",
    statusBarStyle: "default",
  },
  robots: {
    index: false,
    follow: false,
  },
};

export default function StoreLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
