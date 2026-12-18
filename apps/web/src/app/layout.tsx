import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'CONSTRUMAX · Gestión de inventario',
    template: '%s · CONSTRUMAX',
  },
  description:
    'Gestión operativa de existencias, recepciones de compra, reposición, salidas y kardex para la distribución de materiales de construcción.',
  applicationName: 'CONSTRUMAX',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0f2744',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
