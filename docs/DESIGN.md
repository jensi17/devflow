# DevFlow web design notes

How the interface is built, so the choices can be explained. The look comes from the "DevFlow redesign" canvas made in Claude; this is its React port.

## Direction: soft glass

A pale grey canvas with slow, blurred pastel colour behind frosted white panels. Black pill buttons are the only strong shape; blue is reserved for links, focus and the active tab accents. Small soft 3D icons (`public/art/`) sit half-behind the Home and Analytics cards.

| Token                  | Value                                   | Used for                                             |
| ---------------------- | --------------------------------------- | ---------------------------------------------------- |
| `--background`         | `#f4f4f7`                               | Page background                                      |
| `.glass`               | white 62%, blur 28px, white 80% border  | Sidebar, sections, columns, drawer, popovers         |
| `--foreground`         | `#1d1d1f`                               | Text and primary (black pill) buttons                |
| `--muted-foreground`   | `#5f5f6b`                               | Secondary text                                       |
| `--primary` / `--ring` | `#0a6cdf`                               | Links, focus ring                                    |
| Orbs                   | `#bdf2cf` `#ffd3b8` `#d8d3ff` `#ffd1e6` | Background colour (`components/motion/backdrop.tsx`) |

Type: Inter. Geist Mono only for task keys such as `DEV-3`.

Shape: 28px sections, 24px sidebar and columns, 18px cards, 14px inputs, full pills for buttons.

Logo: `public/logo.webp`, rendered by `components/brand/logo-mark.tsx` and used as the favicon.

## Motion (Framer Motion)

Subtle, and always an answer to something or very slow:

- Pages ease in on navigation (`app/(app)/template.tsx`; a template remounts per navigation, so it needs no path hook).
- A pill glides between sidebar items and between the Board / Analytics tabs (`layoutId`).
- Menus, the notification popover and the task drawer spring or scale in and out.
- Board columns, KPI cards, bars and chart columns appear in a short sequence.
- Background colour drifts a few pixels over ~30 seconds.
- Everything respects `prefers-reduced-motion` (`useReducedMotion`).

Cards on the board do not use Framer layout animation: dnd-kit owns their transforms.

## Board layout

Five columns share the width equally (CSS grid with a 176px minimum), stretch to the same height, and keep their "Add task" rows aligned along the bottom. When the screen is too narrow for five, the board scrolls sideways instead of squeezing. Each column is a container: when it is narrow, the card footer shows the assignee as an initials avatar (name on hover) and shows the full name when there is room.

## Navigation model

All signed-in routes sit in `src/app/(app)/`. Its layout renders `AppShell` once, so moving between pages keeps the sidebar and top row in place.

- **Sidebar**: workspace switcher, Home, Workspace, the open workspace's projects, and Board / Analytics for the open project.
- **Breadcrumbs** use the same TanStack Query cache as the pages (no extra requests).
- **Project tabs** switch Board and Analytics from under the project title.

## Rules worth remembering

- Next.js here uses Cache Components. Anything that reads the URL at runtime (`usePathname`, `useParams`) sits in its own `<Suspense>` boundary, or page content is dropped from prerendering. That is why the sidebar, breadcrumbs and menu-close helper are wrapped separately in `app-shell.tsx`.
- `framer-motion` is the only added dependency for this work.
- Buttons, links and controls keep visible keyboard focus; the app has a "Skip to content" link.
