import { redirect } from 'next/navigation';
export default function Dashboard() { redirect('/sign-in?returnTo=%2Fdashboard'); }
