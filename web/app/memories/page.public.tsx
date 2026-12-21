import type { Metadata } from 'next';
import { MemoriesView } from '@/components/public/memories-view';
import { cfg } from '@/lib/config';

const c = cfg.couple;
export const metadata: Metadata = {
  title: `Photos & videos · ${c.bride} & ${c.groom}`,
  description: `Photos and videos from ${c.bride} and ${c.groom}’s wedding day, shared by family and friends.`,
};

export default function Page() {
  return <MemoriesView />;
}
