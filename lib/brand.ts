// User-selected E1: layered archive pages with a warm clock.
// React and all generated platform assets share these shapes and colors.
export const brandColor = '#504bd6';
export const brandGradient = ['#7566e9', brandColor] as const;
export const brandViewBox = '0 0 192 192';
export const brandRadius = 43;
export const brandMaskableTransform =
  'translate(96 96) scale(.84) translate(-96 -96)';
// Android's custom foreground fills the 108dp layer. Keep artwork inside its
// central 72dp safe circle; the CLI does not scale a supplied custom layer.
export const brandAdaptiveTransform =
  'translate(96 96) scale(.70) translate(-96 -96)';

type Shape = {
  tag: 'rect' | 'path' | 'circle';
  props: Record<string, string | number>;
};
export const brandShapes: Shape[] = [
  {
    tag: 'rect',
    props: {
      x: 55,
      y: 32,
      width: 105,
      height: 117,
      rx: 19,
      fill: '#b8aff1',
      transform: 'rotate(8 108 91)',
    },
  },
  {
    tag: 'rect',
    props: {
      x: 40,
      y: 36,
      width: 106,
      height: 121,
      rx: 19,
      fill: '#e3dcfa',
      transform: 'rotate(-5 93 96)',
    },
  },
  {
    tag: 'rect',
    props: { x: 31, y: 47, width: 113, height: 117, rx: 19, fill: '#fffaf4' },
  },
  {
    tag: 'path',
    props: {
      d: 'M51 74H86M51 91H107M51 108H97',
      fill: 'none',
      stroke: '#7b70cc',
      strokeWidth: 6,
      strokeLinecap: 'round',
    },
  },
  { tag: 'circle', props: { cx: 130, cy: 140, r: 29, fill: '#ebb284' } },
  {
    tag: 'path',
    props: {
      d: 'M130 125.79V140L141.6 148.41',
      fill: 'none',
      stroke: '#fffaf4',
      strokeWidth: 5.51,
      strokeLinecap: 'round',
    },
  },
];

// Transparent cutouts let the OS tint the small menu-bar mark in either theme.
const monoArtwork = `<defs><mask id="page-cutouts"><rect width="192" height="192" fill="white"/><path d="M52 75H88M52 95H105" stroke="black" stroke-width="9" stroke-linecap="round"/><circle cx="131" cy="139" r="35" fill="black"/></mask></defs><g mask="url(#page-cutouts)"><rect x="54" y="29" width="108" height="125" rx="19" transform="rotate(8 108 91)" fill="none" stroke="#000" stroke-width="8"/><rect x="29" y="45" width="114" height="120" rx="19" fill="#000"/></g><circle cx="131" cy="139" r="25" fill="none" stroke="#000" stroke-width="8"/><path d="M131 126V139L141 146" fill="none" stroke="#000" stroke-width="8" stroke-linecap="round"/>`;

export type BrandVariant =
  | 'rounded'
  | 'full'
  | 'maskable'
  | 'foreground'
  | 'background'
  | 'adaptive-mono'
  | 'mono';
export function brandSvg(variant: BrandVariant = 'rounded') {
  const shapes = brandShapes
    .map(
      ({ tag, props }) =>
        `<${tag} ${Object.entries(props)
          .map(
            ([key, value]) =>
              `${key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}="${value}"`,
          )
          .join(' ')}/>`,
    )
    .join('');
  const background = `<defs><linearGradient id="brand-bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${brandGradient[0]}"/><stop offset="1" stop-color="${brandGradient[1]}"/></linearGradient></defs><rect width="192" height="192" rx="${variant === 'rounded' ? brandRadius : 0}" fill="url(#brand-bg)"/>`;
  const content =
    variant === 'adaptive-mono'
      ? `<g transform="${brandAdaptiveTransform}">${monoArtwork}</g>`
      : variant === 'mono'
        ? monoArtwork
        : (variant === 'foreground' ? '' : background) +
          (variant === 'background'
            ? ''
            : variant === 'foreground'
              ? `<g transform="${brandAdaptiveTransform}">${shapes}</g>`
              : variant === 'maskable'
                ? `<g transform="${brandMaskableTransform}">${shapes}</g>`
                : shapes);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="${brandViewBox}">${content}</svg>\n`;
}
