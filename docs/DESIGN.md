# DevFlow web design notes

A short guide to how the interface is built, so the choices can be explained.

## Direction: calm precision

A cool grey canvas, white surfaces, near-black text, and **one** blue accent used only for actions and focus. Colour never decorates; it appears where it carries meaning (priority dots, overdue dates, status dots on board lanes).

| Token                       | Value     | Used for                                    |
| --------------------------- | --------- | ------------------------------------------- |
| `--canvas` / `--background` | `#f5f5f7` | Page background                             |
| `--card`                    | `#ffffff` | Surfaces: cards, sections, drawer, popovers |
| `--foreground`              | `#1d1d1f` | Text                                        |
| `--muted-foreground`        | `#6e6e73` | Secondary text                              |
| `--primary` / `--ring`      | `#0071e3` | Primary buttons, links, focus ring          |
| `--border`                  | 8% black  | Hairlines                                   |

Type: Instrument Sans for everything, with slightly tightened tracking on headings. Geist Mono only for task keys such as `DEV-3`.

Shape: 12 px surfaces, 10 px controls, pill chips. Surfaces are flat with a hairline ring; only floating things (drawer, popovers, dragged card) get a shadow.

## Navigation model

All signed-in routes sit in `src/app/(app)/`. Its `layout.tsx` renders `AppShell` once, so moving between pages keeps the sidebar and top bar in place (no remounting, no flash).

- **Sidebar**: workspace switcher, Home, Workspace, the projects of the open workspace, and Board / Analytics for the open project.
- **Breadcrumbs**: Home / Workspace / Project / Page, each level a link, built from the same TanStack Query cache the pages use (no extra requests).
- **Project tabs**: Board and Analytics switch from right under the project title.

## Rules worth remembering

- Next.js here uses Cache Components. Anything that reads the URL at runtime (`usePathname`, `useParams`) must sit in its own `<Suspense>` boundary, or the page content gets dropped from prerendering. That is why the sidebar, breadcrumbs and menu-close helper are each wrapped separately in `app-shell.tsx`.
- Motion only answers an action (drawer opens, menu appears, a card lifts on hover). Nothing animates on its own, and `prefers-reduced-motion` turns it all off.
- Buttons, links and controls have visible keyboard focus. The sidebar and the board are fully usable with a keyboard; the app has a "Skip to content" link.
