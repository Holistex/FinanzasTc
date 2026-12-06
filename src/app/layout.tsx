import type { Metadata } from "next";
import "./globals.css";
import { QueryProvider } from "@/components/providers/query-provider";

export const metadata: Metadata = {
  title: {
    template: "%s | FinanzasTc · holisteX",
    default: "FinanzasTc · holisteX",
  },
  description: "Control Financiero y Gestión ERP - Tensacon",
  icons: {
    icon: "/logo-holistex.png?v=3",
    shortcut: "/logo-holistex.png?v=3",
    apple: "/logo-holistex.png?v=3",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <body className="min-h-screen bg-slate-50 font-sans text-slate-900">
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
