# Accessibility Report (WCAG 2.2 AA)

## Summary of Changes

1. **Skip-to-Content Link (`src/App.tsx`)**
   - Added a visually hidden (`sr-only`) skip link at the top of the application shell that becomes visible on keyboard focus (`focus:not-sr-only`) and jumps directly to `#main-content`.
   - Added `id="main-content"` and `tabIndex={-1}` to the `<main>` landmark so keyboard and screen-reader users can bypass the sidebar navigation.

2. **Reduced Motion Support (`src/index.css`)**
   - Added a `@media (prefers-reduced-motion: reduce)` rule that minimizes CSS animation and transition durations (`0.01ms !important`) and resets `scroll-behavior: auto !important` for users sensitive to motion.

3. **Sidebar Navigation & Focus Indicators (`src/components/Sidebar.tsx`)**
   - Added `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2` (with dark mode offset) to all interactive buttons: mobile close button, navigation items, and theme toggle.
   - Added `aria-current="page"` to the active navigation item and explicit `aria-label` attributes on navigation and theme toggle buttons.
   - Marked decorative icons (`X`, nav icons, `Sun`, `Moon`) with `aria-hidden="true"`.
