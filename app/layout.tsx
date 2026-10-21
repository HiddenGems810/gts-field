import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GTS Field — Installation record",
  description: "A local demonstration of the GTS Field surveillance installation workflow.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
