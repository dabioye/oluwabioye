'use client';
import { BookOpen, CalendarHeart, Camera, Gift, ImagePlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Intro } from '@/components/wedding/intro';
import { Monogram } from '@/components/wedding/monogram';
import { Wordmark } from '@/components/wedding/wordmark';
import { Frame, Sprig } from '@/components/wedding/ornaments';
import { Contacts, Dock, SiteFooter, SiteNav } from '@/components/wedding/site-chrome';
import { cfg } from '@/lib/config';
import { useSiteContent } from '@/lib/content';
import { longDate, weekday } from '@/lib/format';
import { Gallery } from './gallery';
import { MemoryGrid, useMemories } from './memories';
import { Registry } from './registry';
import { StoryTimeline } from './story';
import { Wishes } from './wishes';

const c = cfg.couple;

function CoupleLockup({ onPhoto = false }: { onPhoto?: boolean }) {
  const name = (role: string, short: string, full: string) => (
    <div className="grid min-w-0 justify-items-center gap-1">
      <span className="font-ui text-[0.64rem] font-medium tracking-[0.2em] text-gold uppercase">{role}</span>
      <strong
        className={`font-body text-[clamp(2rem,8.4vw,4.5rem)] leading-[0.98] font-medium tracking-[-0.025em] [overflow-wrap:anywhere] ${onPhoto ? 'text-white [text-shadow:0_2px_20px_rgb(0_0_0/0.4)]' : 'text-ivory'}`}
      >
        {short}
      </strong>
      <small className={`max-w-full text-[clamp(0.78rem,2.5vw,1rem)] leading-tight ${onPhoto ? 'text-white/80' : 'text-ivory-dim'}`}>{full}</small>
    </div>
  );
  return (
    <div className="mx-auto mt-5 mb-5 grid w-full max-w-[740px] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-[clamp(6px,3vw,28px)]">
      {name('The bride', c.bride, c.brideFull)}
      <span aria-hidden className="font-script text-[clamp(2.4rem,9vw,4.4rem)] leading-none text-gold">
        &amp;
      </span>
      {name('The groom', c.groom, c.groomFull)}
    </div>
  );
}

const dateLine = `${weekday()} · ${longDate(cfg.date)} · Lagos`;

const introName = 'font-lavish text-[clamp(2rem,9vw,3.4rem)] leading-none whitespace-nowrap text-ivory [text-shadow:0_2px_10px_rgb(0_0_0/0.6)]';

/** The wax-seal envelope for the home page (the couple can switch it off in the website editor). */
export function HomeIntro() {
  const { content } = useSiteContent();
  return (
    <Intro
      storageKey="home"
      label="Open our story"
      enabled={content.intro.home}
      beside={[
        <span key="s" className={introName}>
          {c.bride}
        </span>,
        <span key="d" className={introName}>
          {c.groom}
        </span>,
      ]}
    >
      <p className="ui-caps m-0 text-[0.78rem] tracking-[0.3em] text-gold [text-shadow:0_2px_8px_rgb(0_0_0/0.7)]">The Making of</p>
      <Wordmark embossed className="mb-1 w-[min(80vw,440px)] [filter:drop-shadow(0_3px_10px_rgb(0_0_0/0.55))]" />
    </Intro>
  );
}

/** One part of the day, as it happened: time, what, where. */
function DayPart({ ev }: { ev: (typeof cfg.events)[keyof typeof cfg.events] }) {
  return (
    <div className="grid justify-items-center gap-1.5">
      <div className="font-display text-[clamp(1.4rem,4.6vw,1.75rem)] leading-none text-gold">{ev.time}</div>
      <h3 className="m-0 font-display text-[clamp(1.1rem,3.8vw,1.35rem)] font-medium tracking-wide">{ev.name}</h3>
      <p className="m-0 leading-snug text-ivory-dim">
        <span className="text-foreground">{ev.venue}</span>
        <br />
        {ev.venueLine2}
        <br />
        {ev.address}
      </p>
    </div>
  );
}

export function HomeView() {
  const { content } = useSiteContent();
  const memories = useMemories();
  const photo = content.hero.photo;
  const outline = 'ui-caps h-11 rounded-[2px] border-gold bg-transparent px-6 text-[0.74rem] tracking-[0.2em] text-gold hover:bg-gold/10 hover:text-gold';

  return (
    <>
      <SiteNav
        links={[
          { href: '/our-story', label: 'Our Story' },
          { href: '#day', label: 'The Day' },
          { href: '/gallery', label: 'Gallery' },
          { href: '/memories', label: 'Memories' },
          { href: '#wishes', label: 'Wishes' },
          { href: content.registryUrl || '#gifts', label: 'Gifts', external: !!content.registryUrl },
        ]}
      />

      {photo ? (
        <header
          className="relative -mx-4 grid min-h-[min(calc(100svh-150px),860px)] items-end bg-cover bg-[center_30%] text-center"
          style={{
            backgroundImage: `linear-gradient(180deg, rgb(15 26 46 / .1) 0%, rgb(15 26 46 / .15) 40%, rgb(15 26 46 / .85) 78%, var(--navy) 100%), url('${photo}')`,
          }}
        >
          <div className="grid justify-items-center gap-2.5 px-4 pb-[clamp(28px,6vh,56px)]">
            <CoupleLockup onPhoto />
            {content.hero.note && <p className="m-0 max-w-[30em] text-xl text-ivory italic">{content.hero.note}</p>}
          </div>
        </header>
      ) : (
        <header className="relative mx-auto max-w-[760px] pt-[clamp(40px,10vw,90px)] pb-5 text-center">
          <Sprig className="top-0 -left-2" />
          <div className="motion-safe:animate-rise">
            <Monogram className="text-gold" />
          </div>
          <div className="motion-safe:animate-rise [animation-delay:80ms]">
            <CoupleLockup />
          </div>
          {content.hero.note && <p className="lede mt-4 italic">{content.hero.note}</p>}
          <Sprig className="-right-2 -bottom-24 rotate-180" />
        </header>
      )}

      <main className="mx-auto max-w-[760px]">
        <section id="married" className="pt-8 text-center">
          <div className="eyebrow">Married</div>
          <h1 className="mt-3 mb-0 grid justify-items-center gap-3 font-display text-[clamp(1rem,3.4vw,1.25rem)] font-medium tracking-[0.22em] text-gold uppercase">
            The Making of
            <Wordmark className="w-[min(84vw,460px)] text-ivory" />
          </h1>
          <div className="mt-5 font-display text-[clamp(0.9rem,3.2vw,1.1rem)] tracking-[0.16em] text-ivory">{dateLine}</div>
          <p className="lede mx-auto mt-5 max-w-[30em]">
            Thank you to everyone who celebrated with us, in person, in prayer and from afar. This is the story of our day.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button asChild size="lg" className="ui-caps h-12 rounded-[2px] px-7 text-[0.78rem] tracking-[0.22em]">
              <a href="/our-story">
                <BookOpen /> Our story
              </a>
            </Button>
            <Button asChild size="lg" variant="outline" className={`${outline} h-12`}>
              <a href="/memories">
                <Camera /> Photos &amp; videos
              </a>
            </Button>
          </div>
        </section>

        <Frame id="day">
          <div className="eyebrow">The day</div>
          <h2 className="display mt-2.5 mb-3 text-[clamp(1.25rem,3.6vw,1.6rem)]">
            {weekday()}, {longDate(cfg.date)}
          </h2>
          <p className="mx-auto mt-3 mb-0 max-w-[30em] font-display text-[clamp(1.1rem,3.8vw,1.4rem)] leading-snug font-medium tracking-[0.04em] text-ivory">
            {cfg.families.bride}
            <span className="my-1 block font-body text-[0.8em] text-gold italic">and</span>
            {cfg.families.groom}
          </p>
          <div className="eyebrow mt-3.5">came together to celebrate</div>
          <div className="mt-8 grid gap-8 border-y border-hairline-soft py-7 sm:grid-cols-2">
            <DayPart ev={cfg.events.church} />
            <DayPart ev={cfg.events.trad} />
          </div>
          <div className="eyebrow mt-6">Colours of the day</div>
          <div className="mt-4 flex flex-wrap justify-center gap-6">
            {cfg.colours.map((x) => (
              <div key={x.name} className="ui-caps grid justify-items-center gap-2 text-[0.7rem] text-ivory-dim">
                <i className="block size-16 rounded-full border border-gold/60 shadow-[inset_0_2px_6px_rgb(0_0_0/0.3)]" style={{ background: x.hex }} />
                {x.name}
              </div>
            ))}
          </div>
        </Frame>

        <Frame id="story">
          <div className="eyebrow">Our story</div>
          <h2 className="display mt-2.5 mb-3.5 text-[clamp(1.25rem,3.6vw,1.6rem)]">Two lives, one new chapter</h2>
          <p className="lede">Sarah and Damilare brought their families, promises and futures together under one name: Oluwabioye.</p>
          {content.story.length > 0 && <StoryTimeline moments={content.story} />}
          <div className="mt-6 flex justify-center">
            <Button asChild variant="outline" className={outline}>
              <a href="/our-story">Read our story</a>
            </Button>
          </div>
        </Frame>

        <Frame id="gallery">
          <div className="eyebrow">Gallery</div>
          <h2 className="display mt-2.5 text-[clamp(1.25rem,3.6vw,1.6rem)]">Moments from our day</h2>
          {content.gallery.length ? (
            <>
              <Gallery photos={content.gallery.slice(0, 6)} />
              <div className="mt-6 flex justify-center">
                <Button asChild variant="outline" className={outline}>
                  <a href="/gallery">{content.gallery.length > 6 ? `See all ${content.gallery.length} photos` : 'View the gallery'}</a>
                </Button>
              </div>
            </>
          ) : (
            <p className="lede mt-4 italic">Photos from the day are coming soon.</p>
          )}
        </Frame>

        <Frame id="memories">
          <div className="eyebrow">Memories</div>
          <h2 className="display mt-2.5 text-[clamp(1.25rem,3.6vw,1.6rem)]">Photos &amp; videos from the day</h2>
          <p className="lede mt-2.5">Did you take photos or videos at the church, the traditional wedding or the reception? We would love to see them.</p>
          {memories && memories.length > 0 && <MemoryGrid items={memories.slice(0, 6)} />}
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button asChild size="lg" className="ui-caps h-12 rounded-[2px] px-7 text-[0.76rem] tracking-[0.22em]">
              <a href="/memories#share">
                <ImagePlus /> Share yours
              </a>
            </Button>
            {memories && memories.length > 0 && (
              <Button asChild variant="outline" className={`${outline} h-12`}>
                <a href="/memories">{memories.length > 6 ? `See all ${memories.length}` : 'See them all'}</a>
              </Button>
            )}
          </div>
        </Frame>

        <Wishes />

        <Registry content={content} />

        <section className="pt-2.5 pb-5 text-center">
          <div className="eyebrow">Get in touch</div>
          <Contacts />
        </section>
      </main>
      <SiteFooter />
      <Dock
        items={[
          { href: '/our-story', icon: BookOpen, label: 'Our story' },
          { href: '#day', icon: CalendarHeart, label: 'The day' },
          { href: '/memories', icon: Camera, label: 'Photos' },
          content.registryUrl ? { href: content.registryUrl, icon: Gift, label: 'Gifts', external: true } : { href: '#gifts', icon: Gift, label: 'Gifts' },
        ]}
      />
    </>
  );
}
