'use client';

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import Image from 'next/image';
import { useAnimate } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CreditCard,
  Minus,
  Plus,
  Share2,
  Ticket,
  X,
} from 'lucide-react';

import { cn, getFormattedCurrency } from '@/lib/utils';
import { Spinner } from '@/components/ui/spinner';
import { RollingText } from '@/components/ui/rolling-text';
import { deriveThemeVars, extractFlyerPaletteFromUrl } from '@/lib/flyerTheme';
import type { DemoEvent } from './loadDemoEvents';

type Step = 'select' | 'details' | 'pay' | 'done';

const money = (cents: number) => getFormattedCurrency(cents / 100);
const SWIPE_MS = 450;

class Stopped extends Error {}

const REDUCE = '(prefers-reduced-motion: reduce)';

// Motion's useReducedMotion reads the setting during the first client render,
// which hydration ignores; this re-renders once the real value is known.
function useReducedMotion() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(REDUCE);
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    },
    () => window.matchMedia(REDUCE).matches,
    () => false
  );
}

function useFlyerThemes(events: DemoEvent[]) {
  const [themes, setThemes] = useState<(CSSProperties | undefined)[]>([]);
  useEffect(() => {
    let live = true;
    Promise.all(events.map((e) => extractFlyerPaletteFromUrl(e.flyerUrl))).then(
      (palettes) => {
        if (!live) return;
        setThemes(
          events.map(
            (e, i) =>
              (deriveThemeVars(e.theme, palettes[i]) ?? undefined) as
                | CSSProperties
                | undefined
          )
        );
      }
    );
    return () => {
      live = false;
    };
  }, [events]);
  return themes;
}

export default function CheckoutDemo({ events }: { events: DemoEvent[] }) {
  const reduced = useReducedMotion();
  const themes = useFlyerThemes(events);
  const last = events.length - 1;
  const buy = events[last];
  const ticketIndex = buy.tickets.findIndex((t) => t.available);
  const ticket = buy.tickets[ticketIndex];

  const [index, setIndex] = useState(0);
  const [jump, setJump] = useState(false);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('select');
  const [qty, setQty] = useState(0);
  const [paying, setPaying] = useState(false);

  const [scope, animate] = useAnimate<HTMLDivElement>();
  const finger = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = scope.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { threshold: 0.3 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [scope]);

  useEffect(() => {
    if (reduced || !visible) return;
    let stopped = false;
    const screen = scope.current!;
    const dot = finger.current!;

    const wait = (ms: number) =>
      new Promise<void>((resolve, reject) =>
        setTimeout(() => (stopped ? reject(new Stopped()) : resolve()), ms)
      );
    const check = () => {
      if (stopped) throw new Stopped();
    };
    const pointOf = (name: string) => {
      const target = screen.querySelector<HTMLElement>(`[data-demo="${name}"]`);
      const s = screen.getBoundingClientRect();
      const r = target!.getBoundingClientRect();
      return {
        x: r.left - s.left + r.width / 2,
        y: r.top - s.top + r.height / 2,
      };
    };
    const show = async (x: number, y: number) => {
      await animate(dot, { x, y, opacity: 0, scale: 1 }, { duration: 0 });
      await animate(dot, { opacity: 1 }, { duration: 0.15 });
    };
    const hide = () => animate(dot, { opacity: 0 }, { duration: 0.2 });
    const press = async () => {
      await animate(dot, { scale: 0.8 }, { duration: 0.1 });
      await animate(dot, { scale: 1 }, { duration: 0.15 });
    };
    const tap = async (name: string) => {
      const p = pointOf(name);
      if (Number(getComputedStyle(dot).opacity) < 0.5) {
        await show(p.x + 40, p.y + 60);
      }
      await animate(
        dot,
        { x: p.x, y: p.y },
        { duration: 0.5, ease: [0.22, 1, 0.36, 1] }
      );
      check();
      await press();
      check();
    };
    const swipe = async (to: number) => {
      const { width, height } = screen.getBoundingClientRect();
      await show(width * 0.78, height * 0.42);
      await animate(dot, { scale: 0.85 }, { duration: 0.1 });
      setIndex(to);
      await animate(
        dot,
        { x: width * 0.22 },
        { duration: SWIPE_MS / 1000, ease: [0.3, 0, 0.2, 1] }
      );
      await animate(dot, { scale: 1 }, { duration: 0.1 });
      await hide();
      check();
    };

    const reset = () => {
      setJump(true);
      setIndex(0);
      setOpen(false);
      setStep('select');
      setQty(0);
      setPaying(false);
      requestAnimationFrame(() => setJump(false));
    };

    async function run() {
      for (;;) {
        reset();
        await wait(1400);
        for (let i = 1; i <= last; i++) {
          await swipe(i);
          await wait(1300);
        }
        await tap('get');
        setOpen(true);
        await wait(800);
        await tap('plus');
        setQty(1);
        await wait(800);
        await tap('continue');
        setStep('details');
        await wait(1100);
        await tap('to-pay');
        setStep('pay');
        await wait(1100);
        await tap('pay');
        setPaying(true);
        await wait(1100);
        setPaying(false);
        setStep('done');
        await hide();
        await wait(2600);
        await tap('close');
        setOpen(false);
        await wait(600);
        await swipe(last + 1);
        await wait(SWIPE_MS);
      }
    }

    run().catch((err) => {
      if (!(err instanceof Stopped)) throw err;
    });
    return () => {
      stopped = true;
      reset();
      animate(dot, { opacity: 0 }, { duration: 0 });
    };
  }, [reduced, visible, last, animate, scope]);

  const track = [...events, events[0]];
  const totalCents = qty * (ticket.priceCents + ticket.feesCents);
  const buyTheme = themes[last];

  return (
    <div
      aria-hidden
      className="relative mx-auto w-[300px] rounded-[48px] bg-neutral-950 p-[10px] shadow-[0_30px_60px_-30px_rgba(15,23,42,0.5)] ring-1 ring-black/10"
    >
      <div
        ref={scope}
        className="relative h-[580px] overflow-hidden rounded-[38px] bg-background font-sans text-foreground"
      >
        <div
          className={cn(
            'flex h-full',
            !jump && 'transition-transform ease-[cubic-bezier(0.3,0,0.2,1)]'
          )}
          style={{
            transform: `translateX(-${(reduced ? last : index) * 100}%)`,
            transitionDuration: `${SWIPE_MS}ms`,
          }}
        >
          {track.map((event, i) => (
            <EventPage
              key={`${event.id}-${i}`}
              event={event}
              theme={themes[i % events.length]}
              buyTarget={i === last}
            />
          ))}
        </div>

        <StatusBar
          theme={
            open ? buyTheme : themes[(reduced ? last : index) % events.length]
          }
        />

        <div
          className={cn(
            'absolute inset-0 transition-colors duration-500',
            open && step === 'details' ? 'bg-black/50' : 'bg-transparent',
            'pointer-events-none'
          )}
        />

        <div
          style={buyTheme}
          className={cn(
            'absolute inset-0 bg-background text-foreground transition-[transform,border-radius] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
            !open && 'translate-y-full',
            open && step === 'details' && 'translate-y-[300px] rounded-t-3xl'
          )}
        >
          <button
            data-demo="close"
            tabIndex={-1}
            className={cn(
              'absolute right-4 z-10 grid size-8 place-items-center rounded-full text-foreground transition-[top] duration-500',
              step === 'details' ? 'top-4' : 'top-12'
            )}
          >
            <X className="size-5" />
          </button>

          <Pane on={step === 'select'}>
            <SheetHead title="Choose tickets" sub={buy.name} />
            <div className="grid gap-2.5 px-4">
              {buy.tickets.map((t, i) => {
                const picked = i === ticketIndex && qty > 0;
                return (
                  <div
                    key={i}
                    className={cn(
                      'flex items-center justify-between gap-3 rounded-xl border bg-card px-3.5 py-3 transition-colors',
                      picked && 'border-primary ring-1 ring-primary',
                      !t.available && 'opacity-50'
                    )}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold">
                        {t.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        <b className="font-semibold text-foreground">
                          {money(t.priceCents)}
                        </b>
                        {t.feesCents > 0 && ` + ${money(t.feesCents)} fees`}
                      </p>
                    </div>
                    {!t.available ? (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                        Unavailable
                      </span>
                    ) : (
                      <div className="flex items-center gap-2">
                        {picked && (
                          <>
                            <span className="grid size-7 place-items-center rounded-full border text-muted-foreground">
                              <Minus className="size-3.5" />
                            </span>
                            <span className="w-3 text-center text-sm font-bold tabular-nums">
                              {qty}
                            </span>
                          </>
                        )}
                        <span
                          data-demo={i === ticketIndex ? 'plus' : undefined}
                          className="grid size-7 place-items-center rounded-full bg-primary text-primary-foreground"
                        >
                          <Plus className="size-3.5" />
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="absolute inset-x-0 bottom-0 grid gap-3 border-t px-4 pb-7 pt-3.5">
              <div className="flex items-end justify-between">
                <div className="text-xs text-muted-foreground">
                  <p className="text-[13px] font-semibold text-foreground">
                    Total
                  </p>
                  {qty > 0 ? `${qty} ticket · incl. fees` : 'incl. fees'}
                </div>
                <RollingText
                  value={totalCents}
                  text={money(totalCents)}
                  className="text-xl font-bold tabular-nums"
                />
              </div>
              <span
                data-demo="continue"
                className={cn(
                  'grid h-11 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground transition-opacity',
                  qty === 0 && 'opacity-40'
                )}
              >
                Continue
              </span>
            </div>
          </Pane>

          <Pane on={step === 'details'}>
            <div className="flex items-center gap-2 px-4 pb-3 pt-4">
              <ArrowLeft className="size-4 text-muted-foreground" />
              <div>
                <p className="text-base font-bold leading-tight">
                  Your details
                </p>
                <p className="text-xs text-muted-foreground">{buy.name}</p>
              </div>
            </div>
            <div className="grid gap-3 px-4">
              <div className="grid grid-cols-2 gap-3">
                <DemoField label="First name" value="Maya" />
                <DemoField label="Last name" value="Thompson" />
              </div>
              <DemoField label="Email" value="maya@example.com" />
              <span
                data-demo="to-pay"
                className="mt-1 grid h-11 place-items-center rounded-2xl bg-primary text-sm font-bold text-primary-foreground"
              >
                Continue to payment
              </span>
            </div>
          </Pane>

          <Pane on={step === 'pay'}>
            <div className="flex items-center justify-between px-4 pb-3 pr-14 pt-14 text-xs text-muted-foreground">
              <span className="font-semibold">Back</span>
              <span className="tabular-nums">Held for 9:58</span>
            </div>
            <div className="grid gap-3 px-4">
              <div className="rounded-xl border bg-muted/30 p-3.5 text-xs">
                <p className="text-[13px] font-bold">{buy.name}</p>
                <p className="text-muted-foreground">{buy.place}</p>
                <div className="mt-2.5 grid gap-1">
                  <Line
                    left={`1 × ${ticket.name}`}
                    right={money(ticket.priceCents)}
                  />
                  {ticket.feesCents > 0 && (
                    <Line
                      left="Service fees"
                      right={money(ticket.feesCents)}
                      muted
                    />
                  )}
                  <div className="mt-1 border-t pt-2 font-semibold">
                    <Line left="Total" right={money(totalCents)} />
                  </div>
                </div>
              </div>
              <DemoField
                label="Card number"
                value="4242 4242 4242 4242"
                icon={<CreditCard className="size-4 text-muted-foreground" />}
              />
              <div className="grid grid-cols-2 gap-3">
                <DemoField label="Expiration" value="12 / 28" />
                <DemoField label="CVC" value="123" />
              </div>
              <span
                data-demo="pay"
                className="mt-1 flex h-11 items-center justify-center gap-2 rounded-full bg-primary text-sm font-semibold text-primary-foreground"
              >
                {paying ? (
                  <>
                    <Spinner className="size-4" /> Processing…
                  </>
                ) : (
                  `Pay ${money(totalCents)}`
                )}
              </span>
            </div>
          </Pane>

          <Pane on={step === 'done'} className="bg-accent">
            <div className="flex flex-col items-center px-6 pt-16 text-center">
              <p className="text-xl font-extrabold tracking-tight">
                {buy.name}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">{buy.place}</p>
              <p className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-primary">
                <Check className="size-3.5" /> Order confirmed · 1 ticket
              </p>
              <div className="relative mt-4 aspect-4/5 w-[200px] overflow-hidden rounded-2xl shadow-xl">
                <Image
                  src={buy.flyerUrl}
                  alt=""
                  fill
                  sizes="200px"
                  className="object-cover"
                />
              </div>
            </div>
            <div className="absolute inset-x-0 bottom-0 flex gap-2 px-4 pb-6">
              <span className="flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-foreground text-sm font-bold text-background">
                <Ticket className="size-4" /> View tickets
              </span>
              <span className="grid size-11 place-items-center rounded-2xl border border-black/10 bg-black/5">
                <Share2 className="size-4" />
              </span>
            </div>
          </Pane>
        </div>

        <div
          ref={finger}
          className="pointer-events-none absolute left-0 top-0 -ml-5 -mt-5 size-10 rounded-full border border-white/70 bg-white/45 opacity-0 shadow-[0_4px_14px_rgba(0,0,0,0.25)] backdrop-blur-[2px]"
        />
      </div>
    </div>
  );
}

function EventPage({
  event,
  theme,
  buyTarget,
}: {
  event: DemoEvent;
  theme: CSSProperties | undefined;
  buyTarget: boolean;
}) {
  return (
    <div
      style={theme}
      className="relative h-full w-full shrink-0 bg-background text-foreground transition-colors duration-500"
    >
      <div className="px-4 pt-12">
        <div className="relative aspect-4/5 w-full overflow-hidden rounded-2xl bg-muted shadow-sm">
          <Image
            src={event.flyerUrl}
            alt=""
            fill
            sizes="260px"
            className="object-cover"
          />
          <span className="absolute left-3 top-3 grid size-8 place-items-center rounded-full bg-card/90 text-foreground shadow">
            <ArrowLeft className="size-4" />
          </span>
          <span className="absolute right-3 top-3 grid size-8 place-items-center rounded-full bg-card/90 text-foreground shadow">
            <Share2 className="size-4" />
          </span>
        </div>
        <p className="mt-3 line-clamp-2 text-lg font-bold leading-tight tracking-tight">
          {event.name}
        </p>
        <p className="mt-1 truncate text-xs text-muted-foreground">
          {event.place}
        </p>
      </div>
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-3 border-t bg-card px-4 pb-6 pt-3">
        <div className="text-xs text-muted-foreground">
          {event.fromPriceCents !== null && (
            <>
              From
              <p className="text-sm font-bold text-foreground">
                {money(event.fromPriceCents)}
              </p>
            </>
          )}
        </div>
        <span
          data-demo={buyTarget ? 'get' : undefined}
          className="inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          Get tickets <ArrowRight className="size-4" />
        </span>
      </div>
    </div>
  );
}

function StatusBar({ theme }: { theme: CSSProperties | undefined }) {
  return (
    <div
      style={theme}
      className="pointer-events-none absolute inset-x-0 top-0 z-20 flex h-11 items-center justify-between px-7 text-[13px] font-semibold text-foreground transition-colors duration-500"
    >
      <span>9:41</span>
      <span className="absolute left-1/2 top-2.5 h-6 w-[84px] -translate-x-1/2 rounded-full bg-neutral-950" />
      <span className="flex items-center gap-1">
        <span className="h-2.5 w-4 rounded-[3px] border border-current" />
      </span>
    </div>
  );
}

function Pane({
  on,
  className,
  children,
}: {
  on: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        'absolute inset-0 transition-[opacity,transform] duration-200',
        on
          ? 'translate-y-0 opacity-100 delay-75'
          : 'pointer-events-none translate-y-2 opacity-0',
        className
      )}
    >
      {children}
    </section>
  );
}

function SheetHead({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="mb-3 border-b px-4 pb-3 pr-14 pt-12">
      <p className="text-base font-bold leading-tight">{title}</p>
      <p className="truncate text-xs text-muted-foreground">{sub}</p>
    </div>
  );
}

function DemoField({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="grid gap-1">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span className="flex h-9 items-center justify-between rounded-lg border bg-card px-2.5 text-[13px]">
        {value}
        {icon}
      </span>
    </div>
  );
}

function Line({
  left,
  right,
  muted,
}: {
  left: string;
  right: string;
  muted?: boolean;
}) {
  return (
    <div
      className={cn('flex justify-between', muted && 'text-muted-foreground')}
    >
      <span className="truncate pr-2">{left}</span>
      <span className="tabular-nums">{right}</span>
    </div>
  );
}
