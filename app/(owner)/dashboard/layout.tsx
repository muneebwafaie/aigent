import { WorkspaceProvider } from '@/components/workspace-provider';
import { SessionControls } from '@/components/session-controls';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <WorkspaceProvider><main><SessionControls />{children}</main></WorkspaceProvider>;
}
