'use client';
import Link from 'next/link';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { OwnerWorkspace } from './workspace';
import { OwnerOrder } from './order-owner';
import { OwnerAppointment } from './appointment-owner';
import { VariantStock } from './online-stock';
import { AppointmentAvailability } from './appointment-availability';

export function OwnerOrderRecord({ businessId, orderId }: { businessId: string; orderId: string }) {
  const destination = `/dashboard/${businessId}/orders/${orderId}`;
  return <OwnerWorkspace businessId={businessId} destination={destination}><Link href={`/dashboard/${businessId}/activity`}>Attention and activity</Link><h1>Order record</h1><OrderRecord businessId={businessId as Id<'businesses'>} orderId={orderId as Id<'orders'>} /></OwnerWorkspace>;
}
function OrderRecord({ businessId, orderId }: { businessId: Id<'businesses'>; orderId: Id<'orders'> }) {
  const order = useQuery(api.orders.ownerGet, { businessId, orderId });
  return order ? <OwnerOrder businessId={businessId} order={order} /> : <p>Loading order…</p>;
}

export function OwnerAppointmentRecord({ businessId, appointmentId }: { businessId: string; appointmentId: string }) {
  const destination = `/dashboard/${businessId}/appointments/${appointmentId}`;
  return <OwnerWorkspace businessId={businessId} destination={destination}><Link href={`/dashboard/${businessId}/activity`}>Attention and activity</Link><h1>Appointment record</h1><AppointmentRecord businessId={businessId as Id<'businesses'>} appointmentId={appointmentId as Id<'appointments'>} /></OwnerWorkspace>;
}
function AppointmentRecord({ businessId, appointmentId }: { businessId: Id<'businesses'>; appointmentId: Id<'appointments'> }) {
  const booking = useQuery(api.appointments.ownerGet, { businessId, appointmentId });
  return booking ? <OwnerAppointment businessId={businessId} booking={booking} /> : <p>Loading appointment…</p>;
}

export function OwnerStockRecord({ businessId, productId, variantId }: { businessId: string; productId: string; variantId: string }) {
  const destination = `/dashboard/${businessId}/products/${productId}/stock/${variantId}`;
  return <OwnerWorkspace businessId={businessId} destination={destination}><Link href={`/dashboard/${businessId}/activity`}>Attention and activity</Link><StockRecord businessId={businessId as Id<'businesses'>} productId={productId as Id<'products'>} variantId={variantId as Id<'productVariants'>} /></OwnerWorkspace>;
}
function StockRecord(reference: { businessId: Id<'businesses'>; productId: Id<'products'>; variantId: Id<'productVariants'> }) {
  const label = useQuery(api.stock.describe, reference);
  if (!label) return <p>Loading stock record…</p>;
  return <section className="card online-stock" aria-label="Online stock allocation"><h1>{label.productName || 'Untitled product'}</h1><h2>{label.size || 'No size'} · {label.color || 'No color'}</h2><VariantStock {...reference} /></section>;
}

export function OwnerAvailability({ businessId }: { businessId: string }) {
  return <OwnerWorkspace businessId={businessId} destination={`/dashboard/${businessId}/availability`}><Link href={`/dashboard/${businessId}`}>Back to overview</Link><h1>Limited availability</h1><p>Add or remove business-wide breaks and time off. Use a desktop for working hours, capacity, services and staff configuration. Existing appointments keep their booked times; review any resulting conflicts.</p><Link href={`/dashboard/${businessId}/activity`}>Review attention and activity</Link><AppointmentAvailability businessId={businessId as Id<'businesses'>} /></OwnerWorkspace>;
}
