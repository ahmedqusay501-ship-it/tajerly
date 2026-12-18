# DESIGN — تاجرلي «Intaglio» (security-print green)

**Idea:** the platform looks like a trusted printed instrument: deep banknote green, engraved wave lattice and rosettes, a gold seal, mint paper. Not a generic emerald SaaS page.

## Color
| Role | Value |
|---|---|
| Field (home/auth ground, topbar, sidebar) | `#07291D` → `#0C4A34` + lattice overlay |
| Primary action | `#1B7A4E` → `#11623F`, bottom edge `#07291D` |
| Mint paper (page bg / cards) | `#E6EFE4` / `#FBFDFA`, card paper on auth `#F4F8F1` |
| Seal gold (rules, active marker, closing CTA) | `#D4A22C`, hi `#F0CF72`, lo `#8E6A10` |
| Stamp red (danger) | `#B83A24` |
| Ink / text / muted | `#08261B` / `#12342A` / `#486659` |
| Dark mode | bg `#06160F`, surface `#0C241A`, accent `#3FB57F` |

## Type
Display (brand, titles, modal titles, section titles): **Amiri** 700 (naskh). UI and body: **Cairo**. Letter-spacing always 0 (Arabic). Inputs 16px.

## Signature
- **Lattice:** crossing sine waves, SVG data-URI (`--lattice`), used on auth ground, topbar, feature cards, closing rule.
- **Medallion:** CSS 3D stack (`.medal`) of four generated guilloche rosettes + gold-rimmed seal, slow counter-rotation, pointer tilt (`js/31-home-medal.js`). Still version on login/join. Stops with `prefers-reduced-motion`.
- **Certificate card:** square corners, `4px double` gold top rule, inner hairline frame.
- **Micro-print band:** top of each stat card.

## Depth (light)
Soft stacked-sheet shadow (`--lift`), buttons with a real darker bottom edge that compresses on press, stat cards lift 2px on hover. No glow, no hard offset shadow.

## Components
Buttons (primary/secondary/danger/warn), fields, topbar, sidebar (active = gold hairline outline), tables (green header + gold rule), badges, toggles, modals (double gold top rule, Amiri title), toasts, home sections (steps, features, closing, FAQ).

## Not covered yet
General market, restaurants page. Merchant store themes are the merchant's choice and are untouched.
