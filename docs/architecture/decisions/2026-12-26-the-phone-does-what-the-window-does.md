# The phone does what the window does

- **Date:** 2026-12-26
- **Amended by:** `decisions/2026-12-26-a-paired-device-connects-review-links-and-keeps-the-mac-awake.md`, for the routes the daemon keeps to this Mac

## Decision

The phone's app offers every section the Mac's window does, from the same views and the same route tree
(`apps/desktop/src/routes.tsx`), and a feature isn't done until it works there.

- Leaving something out needs a reason of its own: it makes no sense on a phone (a Finder window, the Mac's Terminal,
  the traffic lights), or a security decision says so. "It is easier on the Mac" is not one.
- What the Mac has to do itself still starts from the phone. Where the phone can't show a native dialog, the view asks
  in its own words (a typed path for a folder picker) or hands over what to use (a command to copy).
- Neither 10db nor an agent working for it tells the builder to go back to the computer for something either could do.
- Phone widths, 360 to 430 px, are part of every view: words wrap, a table's row becomes a card, a row of controls takes
  a second line. Nothing the builder needs is cut short, since a phone has no tooltip to say the rest.
- Sessions is where the phone opens. The bottom bar holds Sessions, Inbox, Board and Factory, and More holds the rest.

The daemon still keeps a few routes to this Mac, by its own decisions (`docs/security.md`); this one doesn't open them.

## Why

The phone is the screen the builder uses most. The app began as an Inbox to answer from, and every feature after it was
built for the window, so work begun on the phone kept ending in "you'll need your Mac".

Turned down:

- **A phone app with its own views.** Two of everything, and the phone's would trail: it had a copy of the Factory
  that showed five numbers.
- **Native apps.** They could do more with notifications and files, at the cost of two more codebases and a store's
  review. The web app installs, gets pushes and is updated with the Mac.
- **Fitting the layout to the window's width.** A view beside a panel or in a split is narrow in a wide window, so each
  lays itself out by its own width (container queries).
