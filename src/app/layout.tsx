import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans } from "next/font/google";
import { connection } from "next/server";
import "./globals.css";
import { RegisterServiceWorker } from "./offline/register-service-worker";
import { ConnectionProvider } from "./ui/connection/connection";
import { APP_NAME } from "@/domain/site";

const sans = IBM_Plex_Sans({ variable: "--font-sans", subsets: ["latin"], weight: ["400", "700"] });
const brand = IBM_Plex_Sans({ variable: "--font-brand", subsets: ["latin"], weight: "600", preload: false });

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  applicationName: APP_NAME,
  description: "Flights, stays and plans in one place, in local time.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "default" },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-32.png", type: "image/png", sizes: "32x32" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0f1113" },
  ],
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  await connection();
  return (
    <html lang="en" className={`${sans.variable} ${brand.variable}`}>
      <body>
        <ConnectionProvider>{children}</ConnectionProvider>
        <RegisterServiceWorker />
      </body>
    </html>
  );
}
