import type { Metadata } from 'next';
import { PrivateOrder } from '@/components/order-private';
export const metadata: Metadata = { title: 'Private order', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default function OrderPage() { return <main className="hero"><PrivateOrder /></main>; }
