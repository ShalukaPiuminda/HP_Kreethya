import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import { themeInitScript } from "@/lib/theme-script";
import { ConfirmProvider } from "@/components/confirm-dialog";
import { ErrorPopupHost } from "@/components/error-popup";
import { PrintAnimation } from "@/components/print-animation";
import { LogoFlightProvider } from "@/lib/logo-flight-context";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "HP-Kreethya",
  description: "HP-Kreethya Hire Purchase Enterprise Resource Planning System",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      // The theme script below sets the dark class before React hydrates.
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-full flex flex-col">
        <AuthProvider>
          <LogoFlightProvider>
            <ConfirmProvider>{children}</ConfirmProvider>
            <ErrorPopupHost />
            <PrintAnimation />
          </LogoFlightProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
