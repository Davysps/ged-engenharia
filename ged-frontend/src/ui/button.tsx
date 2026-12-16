import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from './utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:pointer-events-none disabled:opacity-55 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary:
          'bg-petrol-700 text-white shadow-sm hover:bg-petrol-800 active:bg-petrol-900 dark:bg-petrol-500 dark:hover:bg-petrol-400 dark:text-petrol-950',
        secondary:
          'bg-surface text-ink border border-line shadow-sm hover:bg-surface-2 active:bg-surface-3',
        outline:
          'border border-line-strong bg-transparent text-ink hover:bg-surface-2',
        ghost: 'text-muted hover:bg-surface-2 hover:text-ink',
        danger:
          'bg-rose-600 text-white shadow-sm hover:bg-rose-700 active:bg-rose-800',
        signal:
          'bg-signal-600 text-white shadow-sm hover:bg-signal-700 active:bg-signal-800 dark:bg-signal-400 dark:text-signal-950 dark:hover:bg-signal-300',
        link: 'text-petrol-700 underline-offset-4 hover:underline dark:text-petrol-300',
      },
      size: {
        sm: 'h-8 px-3 text-xs',
        md: 'h-10 px-4',
        lg: 'h-11 px-5 text-base',
        icon: 'size-9 p-0',
        'icon-sm': 'size-8 p-0',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  }
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Component = asChild ? Slot : 'button';
  return <Component className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { buttonVariants };
