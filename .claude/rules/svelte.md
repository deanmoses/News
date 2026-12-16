---
paths:
    - 'web/src/**/*.svelte'
    - 'web/src/app.css'
---

# Svelte components and CSS

- **`web/src/app.css` holds only** the colours, sizes and radii, the reset, and what a press on any button does. No classes, and no
  look for anything in particular.
- **Every other style is in the component that draws the thing,** scoped. What two places share is a component, never a class name
  or a rule that reaches into another component's markup.
- **No new `:global` without asking Moses.** The ones there are each style only what the component wraps, is given as a child or
  is attached to: `Button.svelte`, `Segments.svelte`, `Summary.svelte`, `web/src/lib/reading-view/Swipe.svelte`.
- **`web/src/lib/ui/` holds the parts that know nothing of the news:** buttons, icons, grey notes, list rows. Look there before
  writing a style. Where a part nearly fits, give it a named look, as `Button.svelte` has, not a class or a style passed in.
- **Where a part goes is its parent's:** a margin or a column around it is on an element of the parent's own.
- **A menu that drops down is `web/src/lib/ui/menu/`:** `Menu`, with `MenuSection`s of `MenuItem`s in it. It is the browser's own popover, so
  add no code for Escape, focus or stacking. A press outside it only closes it, which a popover alone does not do.
- A button that one place alone has, such as the swipe's circles and the toast's Undo, stays in that place.
- Colours, sizes of text and rounded corners come from the variables in `app.css`, whose comments name the exceptions.
- Content goes in as a `Snippet`, data goes down as props and back up as callbacks. Nothing in `web/src/lib/ui/` fetches.
- A component opens with an `@component` comment on what it is for, and each prop that needs explaining has a `/** */`. Both show in
  the editor where it is used.
- Import a component from its own file: no index file that re-exports.
- A hover's style goes in a `@media (hover: hover)` query, which lint checks: an iPad leaves a hover on after the tap.
