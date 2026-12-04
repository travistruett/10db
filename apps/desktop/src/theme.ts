import {
  ActionIcon,
  Button,
  Container,
  createTheme,
  defaultVariantColorsResolver,
  Input,
  Modal,
  MultiSelect,
  NavLink,
  Paper,
  Popover,
  rem,
  SegmentedControl,
  Select,
  Switch,
  Tooltip,
  type CSSVariablesResolver,
  type MantineColorsTuple,
  type VariantColorsResolver,
} from '@mantine/core';
import paper from './paper.module.css';
import segmented from './segmented-control.module.css';
import { CONTENT_WIDTH_PX, ContentWidth, isContentWidth } from './shell/content-width';
import { ControlSize, TOOLBAR_CONTROL_PX } from './shell/control-size';
import tooltip from './tooltip.module.css';
import {
  SelenizedDark,
  SelenizedLight,
  type SelenizedAccent,
  type SelenizedVariant,
} from './selenized';

// Every color 10db paints is a Selenized value, unadjusted: Selenized dark in the dark scheme and
// Selenized light in the light one (docs/architecture/decisions/2026-10-28-selenized-exactly.md).

/** Every Mantine hue maps to a Selenized accent, so no stock Mantine color reaches the screen. */
const ACCENT_OF_HUE = {
  red: 'red',
  pink: 'magenta',
  grape: 'magenta',
  violet: 'violet',
  indigo: 'violet',
  blue: 'blue',
  cyan: 'cyan',
  teal: 'cyan',
  green: 'green',
  lime: 'green',
  yellow: 'yellow',
  orange: 'orange',
} as const satisfies Record<string, SelenizedAccent>;
type Hue = keyof typeof ACCENT_OF_HUE;

function isHue(name: string): name is Hue {
  return name in ACCENT_OF_HUE;
}

/** An accent's scale, lightest first: the dark variant's bright and base, the light variant's base and bright. */
function accentScale(accent: SelenizedAccent): MantineColorsTuple {
  const dark = SelenizedDark.accents[accent];
  const light = SelenizedLight.accents[accent];
  return [
    dark.bright,
    dark.bright,
    dark.bright,
    dark.bright,
    dark.bright,
    dark.base,
    dark.base,
    light.base,
    light.bright,
    light.bright,
  ];
}

const D = SelenizedDark;
const L = SelenizedLight;

/** Mantine's `dark` scale paints the dark scheme: text at 0 and 1, the body at 7. */
const dark: MantineColorsTuple = [
  D.fg1,
  D.fg0,
  D.dim0,
  D.dim0,
  D.bg2,
  D.bg1,
  D.bg1,
  D.bg0,
  D.bg0,
  D.bg0,
];

/** Mantine's `gray` scale paints the light scheme: the body at 0, text at 7 and 8. */
const gray: MantineColorsTuple = [
  L.bg0,
  L.bg1,
  L.bg1,
  L.bg2,
  L.bg2,
  L.dim0,
  L.dim0,
  L.fg0,
  L.fg1,
  L.fg1,
];

/** Text on a filled color is the scheme's body color, as a terminal draws reverse video. */
const variantColorResolver: VariantColorsResolver = (input) => {
  const colors = defaultVariantColorsResolver(input);
  return input.variant === 'filled' ? { ...colors, color: 'var(--mantine-color-body)' } : colors;
};

/**
 * The elevation scale, named for what a thing is: `edge` is the content pane's inner shade, the subtlest; `lift` a
 * small step up (a Board card, a raised panel, a scroll edge, a sticky bar, a docked card); `float` what floats
 * above the page (menus, popovers, hover cards, tooltips, a dragged card). New shadows use these, as
 * `var(--tendb-shadow-*)` in a stylesheet or `shadow="lift"` on a Mantine component.
 */
export const Elevation = { Edge: 'edge', Lift: 'lift', Float: 'float' } as const;

export const theme = createTheme({
  shadows: {
    [Elevation.Edge]: 'var(--tendb-shadow-edge)',
    [Elevation.Lift]: 'var(--tendb-shadow-lift)',
    [Elevation.Float]: 'var(--tendb-shadow-float)',
  },
  colors: {
    dark,
    gray,
    ...Object.fromEntries(
      Object.entries(ACCENT_OF_HUE).map(([hue, accent]) => [hue, accentScale(accent)]),
    ),
  },
  // Where Mantine uses white or black directly, white is the dark scheme's ink and black the light one's.
  white: D.fg1,
  black: L.fg1,
  primaryColor: 'blue',
  // The light variant's base sits at shade 7 and the dark variant's at shade 5.
  primaryShade: { light: 7, dark: 5 },
  variantColorResolver,
  defaultRadius: 'md',
  // With the system's Reduce Motion on, Mantine's modals, drawers, popovers and menus open and close at once.
  respectReducedMotion: true,
  // One type scale under the page's title (14 / 600): a section's head, a group's head and a card's head
  // are all 14 / 600, and a drawer's title sets 16 itself. Sizes above h3 belong to the first run.
  headings: {
    sizes: {
      h3: { fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.4' },
      h4: { fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.4' },
      h5: { fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.4' },
      h6: { fontSize: '0.8125rem', fontWeight: '600', lineHeight: '1.4' },
    },
  },
  fontFamilyMonospace: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  components: {
    // Mantine gives a modal's close button no accessible name; naming it here names every modal's, present and future.
    Modal: Modal.extend({ defaultProps: { closeButtonProps: { 'aria-label': 'Close' } } }),
    // A content width is a Container size: `<Container size={ContentWidth.Page}>`, centred, with no padding
    // of its own, since the content area already has it.
    Container: Container.extend({
      defaultProps: { px: 0 },
      vars: (_, { size }) => ({
        root: isContentWidth(size) ? { '--container-size': rem(CONTENT_WIDTH_PX[size]) } : {},
      }),
    }),
    // A control on a page's tab row is `size={ControlSize.Toolbar}` (`shell/control-size.ts`): one height and type
    // size for its buttons, icons and selects, whatever page it is on.
    Button: Button.extend({
      vars: (_, { size }) => ({
        root:
          size === ControlSize.Toolbar
            ? {
                '--button-height': rem(TOOLBAR_CONTROL_PX),
                '--button-padding-x': rem(12),
                '--button-fz': 'var(--mantine-font-size-xs)',
              }
            : {},
      }),
    }),
    ActionIcon: ActionIcon.extend({
      vars: (_, { size }) => ({
        root: size === ControlSize.Toolbar ? { '--ai-size': rem(TOOLBAR_CONTROL_PX) } : {},
      }),
    }),
    // Select, MultiSelect and TextInput draw through Input, so this sizes each of them too.
    Input: Input.extend({
      vars: (_, { size }) => ({
        wrapper:
          size === ControlSize.Toolbar
            ? {
                '--input-height': rem(TOOLBAR_CONTROL_PX),
                '--input-fz': 'var(--mantine-font-size-xs)',
              }
            : {},
      }),
    }),
    Select: Select.extend({ defaultProps: { checkIconPosition: 'right' } }),
    MultiSelect: MultiSelect.extend({ defaultProps: { checkIconPosition: 'right' } }),
    Switch: Switch.extend({ defaultProps: { withThumbIndicator: false } }),
    // Level 1 of the elevation is `<Paper variant="raised">`, drawn in `paper.module.css` (DESIGN.md, Elevation).
    Paper: Paper.extend({ classNames: paper }),
    // Level 2: what floats above the page. Menus, hover cards and select lists are popovers, so they all take it.
    Popover: Popover.extend({ defaultProps: { shadow: 'float' } }),
    SegmentedControl: SegmentedControl.extend({ classNames: segmented }),
    Tooltip: Tooltip.extend({ classNames: tooltip }),
    NavLink: NavLink.extend({
      styles: (_theme, props) => ({
        // Dense rows, as a sidebar of a dozen links reads at a glance.
        root: { borderRadius: 'var(--mantine-radius-md)', paddingBlock: 5, paddingInline: 10 },
        label: props.active ? { fontWeight: 600 } : {},
      }),
    }),
  },
});

/**
 * One color's variables in one variant. A hue is drawn in its accent: filled, outlined and as text in
 * base, hovered in bright. Gray and dark are drawn in dim_0, hovered in fg_0. Light variants sit on bg_1
 * and hover on bg_2.
 */
function colorVariables(name: string, variant: SelenizedVariant): [string, string][] {
  const { base, bright } = isHue(name)
    ? variant.accents[ACCENT_OF_HUE[name]]
    : { base: variant.dim0, bright: variant.fg0 };
  const prefix = `--mantine-color-${name}`;
  return [
    [`${prefix}-filled`, base],
    [`${prefix}-filled-hover`, bright],
    [`${prefix}-text`, base],
    [`${prefix}-light`, variant.bg1],
    [`${prefix}-light-hover`, variant.bg2],
    [`${prefix}-light-color`, base],
    [`${prefix}-outline`, base],
    [`${prefix}-outline-hover`, variant.bg1],
  ];
}

/**
 * The Board's column surfaces: the recessed tray a column of cards sits in. The card itself is level 1
 * (`elevationVariables`), so the pair swaps between schemes: Selenized dark lightens from bg_0 to bg_2,
 * Selenized light darkens.
 */
function boardVariables(
  variant: SelenizedVariant,
  scheme: 'light' | 'dark',
): Record<string, string> {
  return {
    '--tendb-color-column': scheme === 'dark' ? variant.bg0 : variant.bg1,
    '--tendb-color-column-header': scheme === 'dark' ? variant.bg1 : variant.bg2,
    '--tendb-color-column-border': variant.bg1,
  };
}

/**
 * Level 1 of the elevation, a self-contained thing the builder scans as a unit (DESIGN.md, Elevation):
 * one Selenized step lighter than the body in dark, the body's own tone in light, and the `lift` shadow.
 */
function elevationVariables(
  variant: SelenizedVariant,
  scheme: 'light' | 'dark',
): Record<string, string> {
  return {
    '--tendb-color-card': scheme === 'dark' ? variant.bg1 : variant.bg0,
    '--tendb-elevation-raised': 'var(--tendb-shadow-lift)',
  };
}

/**
 * The panel tone, bg_1 in both schemes, that a block inside the content takes to stand apart without
 * rising (the composer, a diff, an opened Plan row), and the row a pointer is over: a faint tint of the
 * accent, so a clickable row shows itself without reading as a group header.
 */
function panelVariables(
  variant: SelenizedVariant,
  scheme: 'light' | 'dark',
): Record<string, string> {
  return {
    '--tendb-color-panel': variant.bg1,
    [`--mantine-datatable-highlight-on-hover-color-${scheme}`]: `color-mix(in srgb, ${variant.bg1} 88%, ${variant.accents.blue.base})`,
  };
}

/** Mantine's scheme variables, each one a value from `variant`. */
function schemeVariables(
  names: readonly string[],
  variant: SelenizedVariant,
): Record<string, string> {
  return {
    '--mantine-color-body': variant.bg0,
    '--mantine-color-text': variant.fg0,
    '--mantine-color-bright': variant.fg1,
    '--mantine-color-dimmed': variant.dim0,
    '--mantine-color-placeholder': variant.dim0,
    '--mantine-color-anchor': variant.accents.blue.base,
    '--mantine-color-error': variant.accents.red.base,
    '--mantine-color-success': variant.accents.green.base,
    '--mantine-color-default': variant.bg1,
    '--mantine-color-default-hover': variant.bg2,
    '--mantine-color-default-color': variant.fg0,
    '--mantine-color-default-border': variant.bg2,
    '--mantine-color-disabled': variant.bg1,
    '--mantine-color-disabled-color': variant.dim0,
    '--mantine-color-disabled-border': variant.bg2,
    '--mantine-primary-color-contrast': variant.bg0,
    ...Object.fromEntries(names.flatMap((name) => colorVariables(name, variant))),
  };
}

export const cssVariablesResolver: CSSVariablesResolver = (t) => {
  const names = Object.keys(t.colors);
  return {
    // The content widths, for stylesheets that cannot import them (DESIGN.md, Content width).
    variables: {
      '--tendb-width-reading': rem(CONTENT_WIDTH_PX[ContentWidth.Reading]),
      '--tendb-width-page': rem(CONTENT_WIDTH_PX[ContentWidth.Page]),
      // The elevation scale (`Elevation`): a darker shade of the content's own tone for the edge, and two steps up.
      '--tendb-shade-edge':
        'color-mix(in srgb, color-mix(in srgb, var(--mantine-color-body), black 45%) 40%, transparent)',
      '--tendb-shadow-edge': 'inset 0 0 3px var(--tendb-shade-edge)',
      '--tendb-shadow-lift':
        '0 1px 3px light-dark(rgba(0, 0, 0, 0.1), rgba(0, 0, 0, 0.32)), 0 1px 2px light-dark(rgba(0, 0, 0, 0.06), rgba(0, 0, 0, 0.2))',
      '--tendb-shadow-float':
        '0 8px 24px light-dark(rgba(0, 0, 0, 0.14), rgba(0, 0, 0, 0.45)), 0 2px 6px light-dark(rgba(0, 0, 0, 0.08), rgba(0, 0, 0, 0.3))',
    },
    light: {
      ...schemeVariables(names, SelenizedLight),
      ...boardVariables(SelenizedLight, 'light'),
      ...elevationVariables(SelenizedLight, 'light'),
      ...panelVariables(SelenizedLight, 'light'),
    },
    dark: {
      ...schemeVariables(names, SelenizedDark),
      ...boardVariables(SelenizedDark, 'dark'),
      ...elevationVariables(SelenizedDark, 'dark'),
      ...panelVariables(SelenizedDark, 'dark'),
    },
  };
};
