import type { Metadata } from 'next';
import { AdminGate } from '@/components/staff/admin/admin-gate';
import { MemoriesDesk } from '@/components/staff/admin/memories';

export const metadata: Metadata = { title: 'Photos & videos · Sarah & Damilare', robots: { index: false } };

export default function Page() {
  return (
    <AdminGate>
      <MemoriesDesk />
    </AdminGate>
  );
}
