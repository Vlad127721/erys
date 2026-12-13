import 'react';

// Lets components pass CSS custom properties (e.g. grid placement) through `style`.
declare module 'react' {
  interface CSSProperties {
    [property: `--${string}`]: string | number | undefined;
  }
}
