import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = {
  title: 'LifeLog · 时间记录与生活档案',
  description: '从记录时间开始，保存自己的生活。',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/favicon.svg?v=e1', apple: '/apple-touch-icon.png?v=e1' },
  appleWebApp: { capable: true, title: 'LifeLog', statusBarStyle: 'default' },
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
