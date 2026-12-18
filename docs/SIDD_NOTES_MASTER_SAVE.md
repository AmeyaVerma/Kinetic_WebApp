# Save button on every master (Dec 17)

His words: "add save option in the every master list. rn we cannot known if its saved or not."

- Boxes no longer save silently when you leave them. A bar at the bottom of each master screen shows
  "N unsaved changes", Save (greyed out when nothing changed) and Discard, then "Saved at 12:41" or why it failed.
- Changed boxes get an orange border until saved. Leaving the screen, reloading or closing the tab with unsaved
  changes asks first. Ctrl/Cmd+S saves.
- Screens: sea ports, air ports, ICDs, empty depots, vessels, containers, parties (/master/parties/:code), lines
  (extra fields, POL free days, free days), lifecycle steps (name, owner), invoice items (GST rate), currencies
  (active), CFS / empty yards / Kinetic agents groups (status, sanctions, review), company settings.
- Already had their own Save: banks, payment terms, incoterms, document fees, RKS agents detail, party credit limit,
  sanctions, finance card, commercial tab, CFS mail settings. Add / Activate / Delete / reorder buttons still act at once.
- Saves now catch an update that changed no row (no access) and say so. No SQL; stored data unchanged.
- Code: src/components/ui/SaveScope.tsx, src/components/ui/Staged.tsx.

PUSHED to main Dec 17 (commit "Masters: Save bar ...").
