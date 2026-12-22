import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'Aigent · Owner workspace', description: 'Your Basic pilot workspace' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><header><a href="/" className="wordmark">aigent<span> / owner workspace</span></a></header>{children}</body></html>;
}
