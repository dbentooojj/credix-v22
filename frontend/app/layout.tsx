import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { PwaServiceWorkerRegister } from "../components/pwa-service-worker-register";
import "./globals.css";
import "./mobile.css";
import "./reading.css";

const atkinsonHyperlegibleNext = localFont({
  src: "./fonts/atkinson-hyperlegible-next-latin.woff2",
  weight: "200 800",
  variable: "--font-atkinson",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Credix",
    template: "%s | Credix",
  },
  description: "Frontend Credix em Next.js para migracao incremental",
  applicationName: "Credix",
  manifest: "/site.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-48x48.png", sizes: "48x48", type: "image/png" },
      { url: "/favicon-64x64.png", sizes: "64x64", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: "Credix",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  themeColor: "#081534",
};

type RootLayoutProps = {
  children: ReactNode;
};

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    <html lang="pt-BR" className={atkinsonHyperlegibleNext.variable}>
      <body className="text-slate-800 antialiased">
        <PwaServiceWorkerRegister />
        {children}
      </body>
    </html>
  );
}
