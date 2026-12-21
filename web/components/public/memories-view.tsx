'use client';
import { Monogram } from '@/components/wedding/monogram';
import { Frame, Rule } from '@/components/wedding/ornaments';
import { SiteFooter, SiteNav } from '@/components/wedding/site-chrome';
import { cfg } from '@/lib/config';
import { useSiteContent } from '@/lib/content';
import { MemoryGrid, ShareMemories, useMemories } from './memories';

const c = cfg.couple;

/** Photos and videos from the day: the couple's own first, then everyone else's, and a form to share more. */
export function MemoriesView() {
  const { content } = useSiteContent();
  const list = useMemories();
  const ours = list?.filter((m) => m.fromCouple) ?? [];
  const theirs = list?.filter((m) => !m.fromCouple) ?? [];
  return (
    <>
      <SiteNav
        links={[
          { href: '/', label: 'Home' },
          { href: '/#day', label: 'The Day' },
          { href: '/our-story', label: 'Our Story' },
          { href: '/gallery', label: 'Gallery' },
          { href: content.registryUrl || '/#gifts', label: 'Gifts', external: !!content.registryUrl },
        ]}
      />
      <main className="mx-auto max-w-[980px] pb-6">
        <header className="pt-[clamp(32px,8vw,64px)] text-center">
          <div className="eyebrow">Memories</div>
          <Monogram className="mt-3 text-gold" />
          <p className="m-0 font-lavish text-[clamp(2.3rem,8vw,3.4rem)] leading-tight text-ivory">
            {c.bride} &amp; {c.groom}
          </p>
          <Rule />
          <h1 className="display m-0 text-[clamp(1.4rem,4.4vw,2rem)]">Photos &amp; videos from our day</h1>
          <p className="lede mx-auto mt-3 max-w-[32em]">Through your eyes and ours. Tap any photo or video to see it full size.</p>
        </header>

        {list === null ? null : list.length === 0 ? (
          <p className="lede mt-6 text-center italic">Be the first to share a photo or video from the day.</p>
        ) : (
          <>
            {ours.length > 0 && (
              <section className="mt-8" aria-labelledby="from-us">
                <h2 id="from-us" className="eyebrow text-center">
                  From {c.bride} &amp; {c.groom}
                </h2>
                <MemoryGrid items={ours} />
              </section>
            )}
            {theirs.length > 0 && (
              <section className="mt-10" aria-labelledby="from-you">
                <h2 id="from-you" className="eyebrow text-center">
                  From our family &amp; friends
                </h2>
                <MemoryGrid items={theirs} />
              </section>
            )}
          </>
        )}

        <Frame id="share">
          <div className="eyebrow">Share yours</div>
          <h2 className="display mt-2.5 text-[clamp(1.25rem,3.6vw,1.6rem)]">Were you there? Send us what you captured</h2>
          <p className="lede mt-2.5">
            Photos and videos from the church, the traditional wedding or the reception. They appear here once {c.bride} or {c.groom} have seen them.
          </p>
          <ShareMemories />
        </Frame>
      </main>
      <SiteFooter />
    </>
  );
}
