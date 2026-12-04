'use client';

import { CircleAlert, CircleCheck, Info } from 'lucide-react';
import { Toaster as SonnerToaster } from 'sonner';
import { useIsMobile } from '@/hooks/use-mobile';

export default function Toaster() {
  const isMobile = useIsMobile();
  const position = isMobile ? 'top-center' : 'bottom-center';

  return (
    <SonnerToaster
      position={position}
      icons={{
        success: <CircleCheck className="size-4" />,
        error: <CircleAlert className="size-4" />,
        info: <Info className="size-4" />,
      }}
      toastOptions={{
        // Sonner sets its own font stack, so the toast opts back into Inter.
        classNames: {
          toast:
            'font-sans! inset-x-0! mx-auto! w-fit! max-[600px]:right-8! max-w-[min(calc(100vw-32px),356px)]! gap-2! rounded-[22px]! border-border! bg-card! px-4! py-2.5! text-foreground! shadow-[0_10px_30px_-10px_rgb(15_23_42/0.25),0_1px_2px_rgb(15_23_42/0.06)]! data-[type=error]:border-foreground! data-[type=error]:bg-foreground! data-[type=error]:text-background! data-[type=error]:shadow-[0_10px_30px_-10px_rgb(15_23_42/0.5)]!',
          title: 'text-[13px]! font-semibold! leading-5!',
          // Inter's contextual alternates draw "3x9" as "3×9", which breaks pasted links.
          description:
            'text-[13px]! leading-5! text-muted-foreground! [font-variant-ligatures:no-contextual]',
          icon: 'size-4! self-start! mt-0.5! mx-0!',
          success: '[&_[data-icon]]:text-success',
          info: '[&_[data-icon]]:text-primary',
          error:
            '[&_[data-icon]]:text-[color-mix(in_srgb,var(--destructive)_70%,white)] [&_[data-description]]:text-background/70! [&_[data-close-button]]:border-white/15! [&_[data-close-button]]:bg-foreground! [&_[data-close-button]]:text-background/80!',
          closeButton:
            'left-auto! right-0! translate-x-[35%]! border-border! bg-card! text-muted-foreground! hover:text-foreground!',
        },
      }}
    />
  );
}
