import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { Archivo, IBM_Plex_Mono } from "next/font/google";
import AuthRecoveryListener from "@/components/auth-recovery-listener";
import { restoreColorTheme } from "@/lib/color-theme";
import "./globals.css";

const archivo = Archivo({
  subsets: ["latin"],
  variable: "--font-archivo",
  display: "swap",
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Georgia Technology Systems — Business & Field Operations",
  description:
    "Unified proposals, projects, field delivery, quality review, and billing workspace for Georgia Technology Systems.",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "GTS Workspace" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${archivo.variable} ${ibmPlexMono.variable}`}
      data-scroll-behavior="smooth"
    >
      <body>
        <Script id="gts-color-theme" strategy="beforeInteractive">
          {restoreColorTheme}
        </Script>
        <AuthRecoveryListener />
        {children}
      </body>
    </html>
  );
}
