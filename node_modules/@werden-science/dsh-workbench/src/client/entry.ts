import { createElement, type ReactElement } from 'react'

/** Visible name of the DSH footer entry that opens the science workbench. */
export const ENTRY_LABEL = '科研工作台'

/**
 * Chrome for the one host-side seat this plugin owns: `sidebar.footer.action`.
 *
 * The seat renders inside the host sidebar footer, outside the science surface, so
 * the entry can neither carry `data-werden-ui` (the exit smoke asserts the host is
 * left with no Werden root or style node) nor borrow the kit stylesheet (that sheet
 * exists only while the surface is open). Every selector below is therefore scoped
 * to our own `data-werden-entry` attribute — it can never match a host node — and
 * reads the host's alias tokens with a `currentColor` fallback, so the row follows
 * the host light/dark skin instead of inventing a second palette.
 *
 * Geometry mirrors the host's own footer action (`CordisPanel.module.css`): a
 * 42px transparent row with a 12px radius in the wide sidebar, a 36px circle in
 * the 56px rail, a hover tint, and an inset focus ring for keyboard users.
 */
export const ENTRY_STYLESHEET = [
  '[data-werden-entry] {',
  '  display: inline-flex;',
  '  align-items: center;',
  '  gap: 8px;',
  '  width: 100%;',
  '  height: 42px;',
  '  margin: 0;',
  '  padding: 0 10px 0 8px;',
  '  border: 0;',
  '  border-radius: 12px;',
  '  background: transparent;',
  '  color: var(--dsw-alias-label-primary, inherit);',
  '  font: inherit;',
  '  text-align: left;',
  '  cursor: pointer;',
  '}',
  '[data-werden-entry-icon] {',
  '  flex: none;',
  '}',
  '[data-werden-entry-label] {',
  '  min-width: 0;',
  '  overflow: hidden;',
  '  text-overflow: ellipsis;',
  '  white-space: nowrap;',
  '}',
  '[data-werden-entry-mode="rail"] {',
  '  width: 36px;',
  '  height: 36px;',
  '  padding: 0;',
  '  justify-content: center;',
  '  border-radius: 50%;',
  '}',
  '[data-werden-entry-mode="rail"] [data-werden-entry-icon] {',
  '  width: 18px;',
  '  height: 18px;',
  '}',
  '@media (hover: hover) {',
  '  [data-werden-entry]:hover {',
  '    background: var(--dsw-alias-interactive-bg-hover, color-mix(in oklch, currentColor 10%, transparent));',
  '  }',
  '}',
  '[data-werden-entry]:active {',
  '  background: color-mix(in oklch, currentColor 16%, transparent);',
  '}',
  '[data-werden-entry]:focus-visible {',
  '  outline: 2px solid var(--dsw-alias-label-primary, currentColor);',
  '  outline-offset: -2px;',
  '}',
].join('\n')

/** Owner props the host hands a `sidebar.footer.action` occupant. */
export interface FooterActionOwnerProps {
  /** `false` while the sidebar renders its 56px rail. */
  wide?: boolean | undefined
}

function flaskIcon(): ReactElement {
  const stroke = {
    stroke: 'currentColor',
    strokeWidth: 1.4,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  }
  return createElement('svg', {
    'data-werden-entry-icon': '',
    width: 16,
    height: 16,
    viewBox: '0 0 16 16',
    fill: 'none',
    'aria-hidden': 'true',
    focusable: 'false',
  },
  createElement('path', { d: 'M6.6 2.2h2.8', ...stroke }),
  createElement('path', { d: 'M7.2 2.2v3.3L3.7 11.4a1.6 1.6 0 0 0 1.35 2.4h5.9a1.6 1.6 0 0 0 1.35-2.4L8.8 5.5V2.2', ...stroke }),
  createElement('path', { d: 'M5.1 10.2h5.8', ...stroke }))
}

/**
 * The footer entry. Wide renders the labeled row the host footer expects; the
 * rail renders the icon alone, so it carries the label as its accessible name.
 */
export function entryElement(props: FooterActionOwnerProps & { onClick?: () => void }): ReactElement {  const wide = props.wide !== false
  return createElement('button', {
    type: 'button',
    'data-werden-entry': '',
    'data-werden-entry-mode': wide ? 'wide' : 'rail',
    ...(wide ? {} : { 'aria-label': ENTRY_LABEL, title: ENTRY_LABEL }),
    onClick: props.onClick,
  },
  flaskIcon(),
  wide ? createElement('span', { 'data-werden-entry-label': '' }, ENTRY_LABEL) : null)
}
