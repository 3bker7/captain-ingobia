# Captain Ingobia Design System

> Concrete implementation contract for the Arabic RTL mobile web/PWA. Patterns are adapted, not copied: no competitor assets, layouts, copy, icons, or brand colors are reused.

## 1. Diagnosis of the current auth screenshot

The problem is not merely “dark mode”. It is visual weight and hierarchy:

- Near-black green surfaces make every card feel heavy; borders carry hierarchy instead of tonal surfaces.
- The role and gender selectors are four large competing boxes before the primary Google action.
- The heading is oversized relative to the task, while supporting text and legal links are weak.
- Mint text is used too broadly, so brand color stops meaning “selected/action”.
- A raw Firebase error exposes implementation language and breaks trust.
- There is no visible motion/state feedback explaining loading, selection, or failure.
- The bottom navigation, card, and page share almost the same darkness, so depth disappears.

The redesign therefore uses warm neutral surfaces, one clear primary action, progressive disclosure, tonal elevation, and short human Arabic.

## 2. Research synthesis

### Figma/community kits

- Arabic-first kits treat RTL, light/dark variables, components, and prototypes as one system rather than flipping an English file at the end. Yameen describes Arabic RTL and English LTR with light/dark variables and component variants; Karoon similarly exposes locale and color as variable modes and includes auth templates and RTL rules for icons, numerals, and mixed-direction text. [1][2]
- Delivery kits repeatedly separate foundations, reusable components, home, tracking, checkout, and account. Their useful lesson is coverage and token discipline, not their visual identity. [3][4]
- Arabic UI requires its own metrics: line-height around 1.7 for body text, `letter-spacing: 0`, logical properties (`margin-inline`, `padding-inline`, `inset-inline`, `text-align:start`), and mirroring only directional icons. Search, cart, phone, plate, and media controls do not mirror; back/forward and progress do. [5]
- Readex Pro is a strong Arabic UI face; Alexandria is a useful display alternative. Use one family only to avoid visual noise: **Readex Pro** for UI, with system fallback. [1][5]

### Giant-app patterns worth adapting

- **Careem:** calm service grid, highest-intent actions first, progressive disclosure for the long tail, trust signals inside the booking flow. [6]
- **Talabat:** location/search prominence, reorder from real history, clear stage tracking, separated money. Arabic is architecture, not translation. [7][8]
- **inDrive:** route first, fare second, then comparable human offers. The next decision owns the hierarchy; rating, vehicle, fare, and arrival context must be comparable at a glance. [9][10]
- **Uber:** one question at a time, map/context plus bottom sheet, restrained chrome, color reserved for meaning, strong type hierarchy. Captain Ingobia should borrow restraint and sheet behavior, not Uber’s monochrome identity. [11]
- **Amazon:** permanent search and organized doors are useful; catalogue clutter and promo fatigue are not.

### Dynamic color and dark surfaces

Material 3 assigns color by role and uses five tone-based surface-container levels instead of relying on shadows. Dark mode is a remapping of roles to darker tones, not color inversion. [12][13]

Captain Ingobia’s “dynamic” behavior is therefore:

1. Brand seed remains teal + warm amber.
2. System preference selects light/dark on first visit.
3. Manual toggle overrides system and persists.
4. Surfaces shift by tone; selected states use containers, not saturated fills everywhere.
5. Time/context may change only the hero accent wash (morning/day/evening/night) by at most one tonal step. Never recolor text, errors, prices, or primary actions by time.
6. Respect `prefers-contrast: more` by strengthening muted text and outlines.
7. Respect `forced-colors: active`; do not fight the user’s forced palette.

## 3. Color tokens

Warm paper in light mode and warm charcoal-green in dark mode reduce glare versus pure white/black. Primary teal is deep enough for white text in light mode and becomes a light mint container/action in dark mode.

| Token | Light | Dark | Use |
|---|---:|---:|---|
| `--bg` | `#F7F3EA` | `#121A18` | page canvas |
| `--surface` | `#FFFCF6` | `#18221F` | cards/sheets |
| `--surface-2` | `#F1EBDD` | `#1F2C28` | grouped areas, inputs |
| `--surface-3` | `#E8E0CF` | `#283832` | pressed/selected neutral |
| `--text` | `#173A35` | `#F3EFE6` | primary text |
| `--muted` | `#5B6B66` | `#B9C4BE` | secondary text |
| `--outline` | `#C9C2B2` | `#3A4B45` | hairlines |
| `--primary` | `#087F6F` | `#63D6BE` | primary action/selected |
| `--on-primary` | `#FFFFFF` | `#06231D` | text on primary |
| `--primary-container` | `#DDF3EC` | `#17483F` | selected chips/cards |
| `--on-primary-container` | `#173A35` | `#CFF7EC` | selected text |
| `--accent` | `#B96A00` | `#FFC46B` | fare/attention accent |
| `--accent-container` | `#FFF0D6` | `#2A2114` | fare/warning container |
| `--on-accent-container` | `#7A4A00` | `#FFD28A` | accent text |
| `--error` | `#B42318` | `#FFB4A8` | error text/icon |
| `--error-container` | `#FFF1F0` | `#331B18` | error surface |
| `--success` | `#067647` | `#7EE2B8` | success |
| `--focus` | `#006B5E` | `#8FE3D0` | focus ring |

Verified contrast examples (WCAG relative luminance):

- Light text/bg: **11.20:1**
- Light muted/bg: **5.07:1**
- White/primary: **4.91:1**
- Dark text/bg: **15.42:1**
- Dark muted/bg: **9.86:1**
- Dark on-primary/primary: **9.39:1**
- Accent-container pairs: **6.66:1 light**, **11.19:1 dark**
- Error-container pairs: **5.98:1 light**, **9.42:1 dark**

Rules:

- Body text ≥4.5:1; large text and essential icons ≥3:1.
- Never put mint text on near-black for paragraphs. Mint is for selected state, focus, and short labels only.
- Never use pure `#000` or `#fff` as page canvas.
- Gradients: one soft hero wash only, using primary-container → accent-container at low saturation. No gradient buttons, text, or cards.
- Status is never color alone; pair with icon + Arabic label.

## 4. Forced browser dark mode contract

The site must own its theme instead of letting Brave/Chrome auto-darken it.

Implementation requirements:

- Pre-paint inline script before CSS reads saved choice, else `prefers-color-scheme`, sets `data-theme`, `document.documentElement.style.colorScheme`, and meta `theme-color`.
- Meta initially declares `color-scheme: light dark`; after a manual choice, update it to the single chosen scheme.
- CSS:
  - system/no override: `:root { color-scheme: light dark; }`
  - manual light: `:root[data-theme="light"] { color-scheme: only light; }`
  - manual dark: `:root[data-theme="dark"] { color-scheme: only dark; }`
- `only light` is the standard opt-out from Chrome Auto Dark Theme. [14]
- Every surface, input, button, sheet, nav, and card gets an explicit token background; transparent surfaces invite browser reinterpretation.
- Update `theme-color` to `--bg` for the active theme so browser chrome blends with the page.
- Listen to system scheme changes only when the user has not made a manual choice.
- Toggle is a real button with Arabic label and `aria-pressed`; icon morphs sun/moon in 180ms.
- Honest limit: a user-enabled browser force-dark flag can still alter rendering. Explicit colors + `only light` keep the designed light theme readable and prevent double-darkening in supporting browsers.

## 5. Typography

Font stack:

```css
font-family: "Readex Pro", "Noto Sans Arabic", system-ui, sans-serif;
```

| Role | Size | Weight | Line-height | Use |
|---|---:|---:|---:|---|
| Display | 30px | 700 | 1.35 | home greeting only |
| H1 | 26px | 700 | 1.4 | screen title |
| H2 | 20px | 650 | 1.45 | section title |
| H3 | 17px | 650 | 1.5 | card title |
| Body | 16px | 400 | 1.7 | paragraphs/inputs |
| Body small | 14px | 400 | 1.65 | supporting text |
| Label | 14px | 600 | 1.45 | buttons/chips |
| Caption | 12.5px | 500 | 1.55 | metadata only |

- Arabic `letter-spacing: 0` always.
- Inputs at 16px to prevent iOS zoom.
- Prices use tabular numerals where available; keep Western digits consistently in money and phone/plate values, wrapped with `<bdi>` when mixed with Arabic.
- Maximum two weights visible on one screen besides the title.
- No technical terms on user screens: no Firebase, API, token, provider, internal, migration, or raw error codes.

## 6. Spacing, shape, elevation

Spacing scale: `4, 8, 12, 16, 20, 24, 32, 40`.

- Page inline padding: 16px mobile, 24px ≥768px.
- Section gap: 24px; card internal padding: 16px; compact row: 12px.
- Touch target: minimum 48×48px.
- Bottom nav height: 68px + safe-area inset.
- Primary button height: 54px; secondary: 50px; chip: 40px visual with 48px hit area.

Radii:

- Input/button: 16px
- Card: 20px
- Hero/service card: 24px
- Bottom sheet: 28px top corners
- Chip/avatar: 999px

Elevation:

- Light: `0 1px 2px rgb(23 58 53 / .06), 0 8px 24px rgb(23 58 53 / .06)` for sheets only.
- Dark: tonal surface steps + 1px outline; almost no black shadow.
- Cards at rest: surface + outline, no floating shadow. This removes the heavy boxed look.

## 7. Motion system

Motion explains state; it is not decoration.

| Token | Duration | Easing | Use |
|---|---:|---|---|
| `--motion-fast` | 120ms | `cubic-bezier(.2,0,0,1)` | press, chip select |
| `--motion-base` | 200ms | `cubic-bezier(.2,0,0,1)` | tabs, cards, theme |
| `--motion-enter` | 280ms | `cubic-bezier(.05,.7,.1,1)` | sheet/page enter |
| `--motion-exit` | 180ms | `cubic-bezier(.3,0,.8,.15)` | sheet/page exit |

Patterns:

- Press: scale `.985`, no bounce.
- Selection: container color + check icon fade/slide 4px.
- Page change: fade + 8px inline-start shift; RTL direction respected.
- Bottom sheet: translateY 24px → 0 with scrim fade.
- Offer arrival: one soft highlight pulse on the new card, then stop.
- Loading: skeleton shimmer only where layout is known; button spinner replaces label without changing width.
- Success: check draw 320ms once.
- Theme toggle: icon rotate/morph 180ms; colors cross-fade 200ms. Do not animate layout.
- Hero: optional 12s ambient gradient drift at ≤4% opacity; pause off-screen.

Reduced motion:

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
    scroll-behavior: auto !important;
  }
}
```

Keep instant state changes and focus visibility; remove parallax, pulse, shimmer, and scale.

## 8. Auth screen redesign

Goal: one decision, one primary action, no wall of boxes.

Hierarchy:

1. Compact header: logo + theme toggle.
2. Title: «أهلًا بيك في انجوبيا» at 26px, not display size.
3. One line: «ادخل بسرعة واطلب أو اشتغل ككابتن.»
4. Segmented control, full width, 52px: «عميل | كابتن». Selected segment uses primary-container + check; unselected is surface-2.
5. Gender as two compact chips in one row labelled «النوع»: «ست» / «راجل». Required only when the chosen flow needs it; explain in one short line only for وصلني safety or captain verification.
6. Primary Google button: 56px, surface in light / surface-3 in dark, official G mark, label «المتابعة باستخدام Google».
7. Divider: «أو».
8. Email/password collapsed under «الدخول بالبريد» until tapped.
9. Legal line, 12.5px muted, centered: «بالمتابعة أنت توافق على الشروط وسياسة الخصوصية.» with links.
10. Error appears above the Google button as a human message with retry:
    - «ما قدرناش نكمل الدخول بـGoogle. جرّب تاني أو ادخل بالبريد.»
    - Never show `Firebase: Error (auth/internal-error)` or any raw code.
11. Loading state disables duplicate taps, shows spinner + «جارٍ الدخول…», preserves draft/order intent.
12. After Google, ask only missing phone/gender in a bottom sheet; do not restart auth.

Layout: content max-width 430px, top padding 20px, gaps 16/20px. No giant enclosing card; the page surface is the canvas and only controls are contained.

## 9. Home hierarchy

1. **Context bar:** delivery location (real saved/GPS/manual) + notifications + theme.
2. **Question/search:** «عايز إيه النهارده؟» with search field. Search is a door, not a catalogue.
3. **Active order first** when real: stage, captain, next action. It replaces promotional content.
4. **Three services, unequal weight:**
   - وصلني: wide hero card, vehicle choices visible as small labels.
   - اشتريلي and وصّل حاجة: two balanced cards below.
5. **Shortcuts:** pharmacy, supermarket, food, supplies as icon chips; only if they start a real draft.
6. **Real rails only:** pending offers, reorder, recent places. Hide empty rails; never invent offers, counts, ETAs, or places.
7. **Trust at decision point:** one short line near fare/choice, e.g. «أنت تختار الكابتن والأجرة». Legal detail stays in legal pages.
8. **Bottom nav:** الرئيسية / طلباتي / اطلب / حسابي for customers; captain variant keeps earnings. Selected item uses container pill + label, not color alone.

Captain home mirrors the same system: assigned work first, open orders second, points/earnings summary third.

## 10. Component rules

- **Buttons:** one filled primary per screen; secondary is tonal; destructive is error-container until final confirmation.
- **Chips:** selected = primary-container + check; fare chips show amount + «ج» consistently; «أكتر من 105 ج» is wider and focuses the fare input.
- **Inputs:** filled surface-2, 16px radius, label above, helper/error below; focus ring 2px `--focus` with 2px offset.
- **Offer cards:** fare largest, captain name/rating/completed orders, vehicle/plate for rides, delta from proposed fare. No fake “best” badge.
- **Sheets:** drag handle, title, one primary action sticky at bottom with safe-area padding.
- **Empty states:** one icon, one sentence, one action. No explanatory wall.
- **Toasts:** bottom above nav, 3.5s, human Arabic, action only when reversible.
- **Install prompt:** show only after real `beforeinstallprompt`; if unavailable, show honest browser instructions («من قائمة المتصفح اختر: تثبيت التطبيق») instead of a dead button. Never fake installation.

## 11. Acceptance checks for implementation

- Screenshot auth/home at 320, 360, 390, 430px in light, dark, system-dark + manual-light, and forced-dark browser.
- No raw technical error text anywhere user-facing.
- Contrast audit for every token pair used for text.
- Keyboard focus visible; touch targets ≥48px; Arabic line-height and logical properties verified.
- Reduced-motion emulation removes pulse/shimmer/scale.
- Theme persists, follows system only without manual override, and updates browser chrome.
- Install button either triggers the real prompt or gives real instructions; no dead control.
- Home shows no fabricated offers, places, counts, ETAs, or trust claims.

## Sources

1. Yameen UI Arabic-first delivery kit: https://www.behance.net/gallery/259262173/Yameen-UI-Arabic-First-Food-Delivery-App-UI-Kit
2. Karoon RTL UI Kit: https://www.figma.com/community/file/1698394041960849933/karoon-rtl-ui-kit-for-persian-arabic-and-english
3. Panier delivery UI kit: https://www.figma.com/community/file/1702268377305035600/panier-grocery-recipe-delivery-ui-kit-free-version
4. Saska shipping/delivery UI kit: https://www.figma.com/community/file/1215616898565006187/saska-shipping-delivery-app-ui-kit
5. Arabic/RTL UI Kit correctness notes: https://kit.ottospace.co/
6. Super-app home breakdown (Careem): https://gummble.com/blog/super-app-ui-design-breakdown
7. Arabic localization at Careem/talabat: https://www.productledalliance.com/3-ways-product-teams-get-arabic-localization-wrong/
8. Talabat-style MENA delivery patterns: https://vp0.com/blogs/talabat-app-clone-ui-react-native
9. inDrive UX review: https://appyee.com/blog/indrive-review-more-control-more-choices-and-more-guesswork
10. inDrive offer/counter-offer design: https://www.retrocube.com/blog/build-ride-app-like-indrive-passenger-offers-driver-bids/
11. Uber Base pattern summary: https://brands.nickharty.com/uber
12. Material 3 tone-based surfaces: https://m3.material.io/blog/tone-based-surface-color-m3
13. Material 3 surface roles: https://m3.material.io/blog/android-stable-release-1-12-0
14. MDN `color-scheme`: https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/color-scheme
