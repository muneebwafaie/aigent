'use client';
import { Component, useEffect, useState, type ReactNode } from 'react';
import { ConvexProvider, ConvexReactClient, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { PrivateOrderCancellation } from './order-adjustments';
import { OrderDetails } from './order-details';
import { ShopperDeliveryAgreement } from './order-delivery';
export function PrivateOrder() {
  const [client] = useState(() => new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!));
  return <ConvexProvider client={client}><PrivateError><PrivateView /></PrivateError></ConvexProvider>;
}
function PrivateView() {
  const [access, setAccess] = useState<{ businessId: string; orderId: string; token: string } | null>(null);
  useEffect(() => {
    const read = () => { const fragment = new URLSearchParams(window.location.hash.slice(1)); setAccess({ businessId: fragment.get('businessId') ?? '', orderId: fragment.get('orderId') ?? '', token: fragment.get('token') ?? '' }); };
    read(); window.addEventListener('hashchange', read); return () => window.removeEventListener('hashchange', read);
  }, []);
  const order = useQuery(api.orders.privateView, access ?? 'skip');
  if (!access || order === undefined) return <p role="status">Loading your pickup request…</p>;
  if (!order) return <><h1>Order link unavailable</h1><p>This private link is invalid or has been revoked. Contact the retailer for a replacement link.</p></>;
  return <><h1>{order.delivery ? 'Your delivery request' : 'Your pickup request'}</h1><OrderDetails order={order} /><PrivateOrderCancellation key={`${access.orderId}:${access.token}`} access={access} order={order} /><ShopperDeliveryAgreement access={access} order={order} /><p>Keep this link private. Anyone with it can view this request, request cancellation and agree its current delivery quote. Contact the retailer for other changes.</p></>;
}
class PrivateError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <><h1>Unable to load order</h1><p>Check your connection and reload this private link.</p></> : this.props.children; }
}
