export const metadata = { title: 'Lovart Canvas', description: 'Infinite canvas + agent' };
import './globals.css';
import Script from 'next/script';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <head>
        <Script src="https://unpkg.com/fabric@5.3.0/dist/fabric.min.js" strategy="beforeInteractive" />
      </head>
      <body>{children}</body>
    </html>
  );
}

