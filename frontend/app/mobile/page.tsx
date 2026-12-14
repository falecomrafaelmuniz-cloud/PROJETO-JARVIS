import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { MobileApp } from '@/components/mobile/mobile-app';
import { getAppConfig } from '@/lib/utils';

export const metadata: Metadata = {
  title: 'JARVIS',
  description: 'JARVIS no iPhone',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'JARVIS',
    statusBarStyle: 'black-translucent',
  },
  icons: {
    apple: [{ url: '/jarvis-icon-180.png', sizes: '180x180', type: 'image/png' }],
    icon: [
      { url: '/jarvis-icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/jarvis-icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
  themeColor: '#05070f',
};

export default async function MobilePage() {
  const hdrs = await headers();
  const appConfig = await getAppConfig(hdrs);
  return <MobileApp appConfig={appConfig} />;
}
