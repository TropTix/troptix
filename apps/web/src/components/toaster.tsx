'use client';

import { CircleAlert, CircleCheck, Info } from 'lucide-react';
import { Toaster as SonnerToaster } from 'sonner';
import { useIsMobile } from '@/hooks/use-mobile';

export default function Toaster() {
  const isMobile = useIsMobile();
  const position = isMobile ? 'top-center' : 'bottom-right';

  return (
    <SonnerToaster
      position={position}
      icons={{
        success: <CircleCheck className="size-[18px]" />,
        error: <CircleAlert className="size-[18px]" />,
        info: <Info className="size-[18px]" />,
      }}
      toastOptions={{
        // Sonner sets its own font stack, so the toast opts back into Inter.
        classNames: {
          toast:
            'font-sans! gap-2.5! rounded-xl! border-border! bg-card! px-4! py-3.5! text-foreground! shadow-[0_8px_24px_-6px_rgb(15_23_42/0.12),0_2px_6px_-2px_rgb(15_23_42/0.06)]!',
          title: 'text-sm! font-medium! leading-5!',
          // Inter's contextual alternates draw "3x9" as "3×9", which breaks pasted links.
          description:
            'text-[13px]! leading-5! text-muted-foreground! [font-variant-ligatures:no-contextual]',
          icon: 'size-[18px]! self-start! mt-px! mx-0!',
          success: '[&_[data-icon]]:text-success',
          error: '[&_[data-icon]]:text-destructive',
          info: '[&_[data-icon]]:text-primary',
          closeButton:
            'left-auto! right-0! translate-x-[35%]! bg-card! border-border! text-muted-foreground! hover:text-foreground!',
        },
      }}
    />
  );
}
