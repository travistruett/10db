# Views lay out by their container's width

- **Date:** 2026-11-17

## Decision

A view that changes layout with width (the Workbench's queue and thread, a session's composer, the Changes
drawer) measures its own root with `useElementSize`, not the window with `useViewportSize` or a media query. Only
the frame decides by the window's width (`useShellBand`), because the frame decides what its content gets.

## Why

The rail (60 or 200 px) and panel (240 to 480 px) take part of the window, so a rule tuned to the window switches at
the wrong width.
