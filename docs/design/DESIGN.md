# Technical status page

The approved scope is a minimal English status page. Use readable system fonts,
a responsive single column, visible keyboard focus, and explicit Checking,
Connected and Unavailable labels. Use text to convey status and announce
refreshed results to assistive technology. Any resident data, resources,
statistics or interview evidence must come from the actual project.

## Welcome and access

Place the welcome text beside the sign-in card on desktop and above it on
phone widths. Keep email, password and the sign-in action visible in the
initial state. **Solicită acces** switches the card to an email-only form and
reports the outcome for that address. **Nu ai activat contul? Solicită o altă
invitație** opens a separate form in the same card for replacing a lost or
expired invitation. The replacement link also appears when activation fails.
Keep form labels visible and announce errors and completion to assistive technology.

## Căminul Meu visual identity

The design tokens and visual direction are approved. See the
[screen registry](registry.yaml) for the status of each mockup.

### Identity and tone

- Use **Căminul Meu** as the application name. Show the current residence,
  **Cămin 3**, and the building-and-tree symbol from the reference at the top
  left. Treat the symbol as a proposed logo. Check its legibility at small
  sizes on the light background before finalizing it.
- Keep the washer and dryer illustrations recognizable from the references.
  Use icons to distinguish the laundry rooms from the drying room on room
  cards. Keep names and equipment status visible as text.
- On desktop, place the navigation on the left and **Contul meu** at the bottom
  of the sidebar. Below 1024 px, use bottom navigation with an icon above each
  label and the unread count next to the notification icon. Keep the welcome
  text beside the form on desktop and above it on phones.
- The **?** button at the top right opens the separate **Ghid de utilizare**
  page. Users can expand one section or all sections. Contextual help opens
  the relevant section, and **Înapoi** returns to the previous screen.
- On first sign-in after invitation activation, show **Consultă ghidul** and
  **Mergi la resurse**. Subsequent sign-ins open **Resurse** or the notification
  referenced by a direct link.
- Group notifications by day. Each card shows an icon, title, time and available
  details. Keep alert settings in the header. **OK** marks a notice as read.
- Between **Resurse** and **Notificări**, residents see **Sesizările mele**.
  Admin and Administrator see **Sesizări**, which opens **Sesizări de întreținere**.
  The profile shortcut is **Contul meu**.
- Use friendly, direct Romanian with diacritics in the interface. Use short
  action labels such as **Alege un interval**, **Vezi echipamentele** and
  **Confirmă rezervarea**. Explain what happened and what the user can do next.

### Color tokens

The resident portal and access pages use a light theme with pale sage
navigation and dark text.

| Token | Value | Use |
| --- | --- | --- |
| `background` | `#F7F3E9` | Portal background |
| `surface` | `#FFFDF7` | Cards, panels and fields |
| `text` | `#17332B` | Primary text |
| `text-muted` | `#506359` | Secondary text and details |
| `border` | `#D9DED4` | Decorative dividers |
| `control-border` | `#72887A` | Field borders on `surface` |
| `primary` | `#426C59` | Primary actions and selections |
| `on-primary` | `#FFFFFF` | Text and icons on `primary` |
| `focus` | `#0D6755` | Focus outline on `surface` and `background` |
| `nav-bg` | `#E8EEE4` | Navigation background |
| `nav-text` | `#29453C` | Navigation text and icons |
| `nav-active` | `#D4E3D4` | Current destination |
| `on-nav-active` | `#164C40` | Text on the current destination |
| `nav-focus` | `#0D6755` | Navigation focus outline |
| `resource-wash-first` | `#DDEBE0` | Laundry room 1 card accent |
| `resource-wash-second` | `#E6EDF3` | Laundry room 2 card accent |
| `resource-dry` | `#F0E5CE` | Drying room card accent |
| `on-resource` | `#17332B` | Icons on room accents |
| `success-bg` / `success-text` | `#E1F1E6` / `#155538` | Availability and confirmation |
| `warning-bg` / `warning-text` | `#F9EBD4` / `#734308` | Handover, warnings and actions that need attention |
| `error-bg` / `error-text` | `#F8E7E5` / `#8B3034` | Errors and faults |
| `info-bg` / `info-text` | `#E6EDF3` / `#254A5F` | Information, loading and occupied or unavailable slots |

Use visible labels for important states. Target at least 4.5:1 contrast for
text and 3:1 for essential outlines. For a filled control, draw an offset
focus outline against the surrounding surface.

### Typography and spacing

| Token | Value | Use |
| --- | --- | --- |
| `font-sans` | Arial, Helvetica, sans-serif | Headings, navigation, forms, cards and messages throughout the app |
| `weight-regular` / `weight-medium` / `weight-strong` | 400 / 500 / 650 | Body text, labels, headings and actions |
| `type-meta` / `type-body` / `type-card` | 14 px / 16 px / 18 px | Details, body text and card titles |
| `type-section` / `type-page` / `type-welcome` | 22 px / 28–36 px / 36–48 px | Section, page and welcome headings, adjusted to the viewport |
| `leading-body` / `leading-heading` | 1.5 / 1.2 | Line height |
| `space-1` … `space-8` | 4, 8, 12, 16, 24, 32, 48, 64 px | Shared spacing scale |
| `radius-control` / `radius-card` / `radius-panel` | 8 / 14 / 20 px | Controls, cards and panels |
| `touch-target` / `focus-width` / `focus-offset` | 44 / 2 / 2 px | Minimum touch target and visible focus |
| `nav-width` / `desktop-start` / `content-max` | 232 / 1024 / 1280 px | Sidebar width, desktop breakpoint and maximum content width |
| `page-gutter` / `grid-gap` | 16 px on phones, 32 px on desktop / 16–24 px | Page margins and card spacing |
| `text-measure` | 68 ch | Reading width for long text |

On desktop, use two- or three-column grids based on content width. Give the
calendar a wide panel. Apply the reading-width limit to long text. Check 320 and
390 px on phones and 1280 and 1440 px on desktop, including Romanian diacritics,
long text and keyboard navigation.

### Welcome panel

Use the **Sage and cream** variant for the welcome panel and `surface` for the
adjacent form.

| Variant | Background / text |
| --- | --- |
| **Sage and cream** | `#DDEBE0` → `#F7F3E9` / `#17332B` |

### Welcome and sign-in background

The `/` and `/autentificare` routes share a dark green background (`#102E26`)
and a decorative illustration of a residence at dusk. Both pages use Arial,
Helvetica, sans-serif for all text, including headings. On phones, crop the
background toward the building.

### Reservation mockup

[DS-008 · Equipment calendar](mocks/ds-008-rezervare.html) is a draft. It opens
from the equipment selected in the inventory. The user picks a day, start
time and end time, then sees usage and handover separately when applicable.
The light-theme mockup includes empty, loading, error, success and long-text
states. Its data and actions are illustrative.
