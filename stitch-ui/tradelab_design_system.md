---
name: "TradeLab"
description: "Dark athletic frosted-glassmorphism design system for TradeLab, a mobile-first personal trading journal and discipline tracker."
---

## Overview

TradeLab is a mobile-first Progressive Web App (PWA) for disciplined personal trading—combining the precision of a financial execution log with the motivational clarity of a modern dark athletic performance tracker. The interface feels calm, focused, and high-trust: deep midnight navy gradients, frosted slate-blue glass cards with subtle hairline borders, crisp tabular typography, and high-signal semantic accents that surface risk guardrails, discipline scores, and profit/loss outcomes at a glance.

## Colors

The palette is built for a dark-first environment anchored on a deep midnight navy (`#090F1E`) to dark slate blue (`#13223D`) canvas with subtle ambient cyan radial glows behind focal cards.

- **Primary (`#38BDF8`):** Electric cyan / ice blue for active progress, radial gauge arcs, equity curve glow, and active navigation states.
- **Success (`#10B981`):** Emerald green exclusively for realized profit, Take Profit (TP) badges, and positive percentage deltas.
- **Error (`#F43F5E`):** Soft coral red exclusively for realized loss, Stop Loss (SL) badges, and guardrail limit warnings.
- **Warning (`#F59E0B`):** Amber for pending orders and active guardrail caution states.
- **Signature CTA (`#FFFFFF` / `#090F1E`):** Solid crisp white pill button with deep midnight navy text and a circular dark arrow badge.
- **Neutral Surfaces:** Translucent slate-blue glass containers (`#13223D` / `#1B2D4E`) paired with crisp white (`#FFFFFF`) primary figures and cool gray-blue (`#94A3B8`) secondary labels.

```yaml
colors:
  background: "#090F1E"
  on-background: "#FFFFFF"
  midnight-navy: "#090F1E"
  slate-blue: "#13223D"
  surface: "#0F1A30"
  on-surface: "#FFFFFF"
  surface-container-low: "#13223D"
  surface-container: "#182A4A"
  surface-container-high: "#1E3358"
  on-surface-variant: "#94A3B8"
  outline: "#334155"
  outline-variant: "#1E293B"
  primary: "#38BDF8"
  on-primary: "#090F1E"
  primary-container: "#0C4A6E"
  on-primary-container: "#E0F2FE"
  success: "#10B981"
  on-success: "#052E16"
  success-container: "#064E3B"
  on-success-container: "#D1FAE5"
  error: "#F43F5E"
  on-error: "#090F1E"
  error-container: "#4C0519"
  on-error-container: "#FFE4E6"
  warning: "#F59E0B"
  on-warning: "#090F1E"
  warning-container: "#451A03"
  on-warning-container: "#FEF3C7"
  cta: "#FFFFFF"
  on-cta: "#090F1E"
```

## Typography

TradeLab pairs **Plus Jakarta Sans** for crisp geometric headlines and hero financial figures with **Instrument Sans** for clean UI labels and **Spline Sans Mono** for tabular price levels and R:R ratios. All numeric metrics, balances, percentages, and timestamps use `tabular-nums` so columns and deltas align cleanly.

```yaml
typography:
  display-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 42px
    letterSpacing: -0.75px
  display-lg-mobile:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 38px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.4px
  headline-lg-mobile:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 22px
    fontWeight: 700
    lineHeight: 28px
    letterSpacing: -0.3px
  headline-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 26px
    letterSpacing: -0.2px
  title-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.1px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0.1px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Instrument Sans"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-md:
    fontFamily: "Spline Sans Mono"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  input-md:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 500
    lineHeight: 22px
    letterSpacing: 0px
```

## Layout & Spacing

Mobile-first single-column layout (`390px` target viewport) with `20px` horizontal page gutters and a `16px` vertical rhythm between glass cards. Bottom-docked navigation screens reserve generous bottom padding (`120px`) so scrolling content never collides with the floating frosted navigation dock or primary pill CTA.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 20px
  section: 24px
  page-margin: 20px
```

## Elevation & Depth

Depth is achieved through **dark frosted glassmorphism** rather than heavy drop shadows:
- Cards sit on translucent slate-blue fills (`bg-surface-container-low/65`) with `backdrop-blur-xl` and a crisp `1px` top-lit hairline border (`border-white/15`).
- Subtle ambient radial blue light glows (`radial-gradient`) sit behind the Hero Balance card and Radial Progress Gauge to create atmospheric depth without cluttering card interiors.
- Floating bottom navigation docks and primary CTAs use elevated blur (`backdrop-blur-2xl`) and soft ambient shadow (`shadow-2xl shadow-midnight-navy/80`) to separate from scrolling content.

## Shapes

Generous athletic-tracker curvature softens the technical data density:
- Primary glass cards use `24px` (`rounded-xl`) to `28px` (`rounded-2xl`) corner radii.
- Form inputs and inner nested stat tiles use `16px` (`rounded-lg`) to `20px` (`rounded-card-inner`), stepping down from their parent container.
- Buttons, segmented toggles, filter pills, and status badges use full pill geometry (`9999px` / `rounded-full`).

```yaml
rounded:
  sm: 8px
  DEFAULT: 12px
  md: 16px
  lg: 20px
  xl: 24px
  2xl: 28px
  full: 9999px
```

## Motion & Micro-interaction

Interactions feel crisp, immediate, and athletic—fast tactile feedback on toggles and pill filters, smooth deceleration on progress arcs and drawer reveals, and zero idle decorative looping.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  gauge-fill:
    duration: 600ms
    delay: 80ms
    timingFunction: cubic-bezier(0.16, 1, 0.3, 1)
```

## Voice & Content Strategy

- **Tone:** Encouraging, disciplined, direct, and grounded in Indonesian trading terminology (`"Hi Gege, Disiplin Hari Ini!"`, `"Fase Pengumpulan Data"`, `"Sesuai Plan"`, `"Catat Trade"`, `"Jurnal Transaksi"`).
- **Capitalisation:** Sentence case for headings and labels; uppercase only for compact ticker/badge codes (`BUY`, `SELL`, `TP`, `SL`, `PENDING`, `CSV`).
- **Numbers & Currency:** Indonesian Rupiah formatted with `Rp` prefix and dot thousand separators (`Rp204.200`, `Rp5.152`, `+Rp10.304`), percentages with 2 decimals (`+2.10%`, `62.5%`), and ratios with `1:X.X` (`1:2.0`). Always apply `tabular-nums`.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
