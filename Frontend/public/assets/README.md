# Overlay assets

Normalized from the Figma storyboard export and the existing `Frontend/designs` reference set. Paths are lowercase kebab-case; no spaces, `&`, `bastplate`, or numeric suffixes.

- `agents/splash/<slug>.png` — 394x648 full-body pick art, 30 agents including Sage.
- `agents/icon/<slug>.png` — 91x80 color headshot.
- `agents/icon-bw/<slug>.png` — 91x55 dead/pick headshot.
- `agents/ult/<slug>.png` — 35x35 ultimate icon.
- `roles/<role>.png` — supplied white controller, duelist, initiator, and sentinel circular class-symbol badges with clean glyph cutouts.
- `weapons/<slug>.png` — flat white killfeed silhouettes for all 21 weapons, including Warden.
- `armor/<tier>.png` — light, heavy, regen; `none` is rendered by omitting the icon.
- `ui/topbar/top-hud.png` — 853x105 scorebar base.
- `ui/cards/` — 422x125 live card baseplates for attack/defense and dead states.
- `ui/leaderboard/` — 492x71 economy baseplates plus the 327x71 information baseplate.
- `ui/agent-select/` — 394x648 baseplate and attack/defense/undecided gradients.
- `icons/` — credits, spike/defender spike, spike carrier, map win/undecided pips.

The Sage splash is derived from the full portrait embedded in the Figma storyboard; the other 29 are the exported 394x648 crops. The flat Figma export, `storyboard.svg`, and `OVERLAYS.pdf` are not required at runtime.
